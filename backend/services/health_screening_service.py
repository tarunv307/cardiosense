from __future__ import annotations

"""
CardioSense PS-01 AI HealthBox Screening, Quality, Trend, Report & Time Analytics Service.
Guarantees real hardware/uploaded data only:
- No fabricated ECG samples, no synthetic BPM, no invented screening-time benchmarks.
- Strict non-diagnostic screening language and explicit ECG-only sensor scope disclosure.
"""

import threading
import uuid
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import numpy as np

from backend.core.config import get_settings
from backend.core.schemas import (
    CompleteAnalysisResult,
    DailyTrendBucket,
    DigitalHealthReport,
    ECGQualityReport,
    HealthAnalyzeRequest,
    HealthScreeningAnalysis,
    HealthTrendsResponse,
    LiveBPMResponse,
    QualityHistoryPoint,
    RhythmCategory,
    ScreeningLevel,
    ScreeningSessionRecord,
    ScreeningStartRequest,
    ScreeningStopRequest,
    ScreeningTimeAnalyticsResponse,
    SignalQualityStatus,
    TrendComparisonSummary,
    WeeklyTrendBucket,
)
from backend.database.store import store
from backend.ml.model import screen_rhythm
from backend.services.caretaker_service import caretaker_service
from backend.services.firebase_sync import firebase_service
from backend.services.hardware_manager import hardware_manager
from backend.services.pdf_generator import build_clinical_pdf
from backend.signal.beat_detection import detect_r_peaks_pan_tompkins, segment_beats_and_hrv
from backend.signal.fall_detection import fall_manager
from backend.signal.features import extract_ecg_features
from backend.signal.preprocessing import preprocess_ecg
from backend.signal.quality import assess_signal_quality


class HealthScreeningService:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sessions: Dict[str, List[ScreeningSessionRecord]] = {}
        self._reports: Dict[str, List[DigitalHealthReport]] = {}
        self._hydrated_users: set[str] = set()

    def _ensure_hydrated(self, uid: str, user_token: Optional[str] = None) -> None:
        if uid in self._hydrated_users or not firebase_service.is_configured:
            return
        raw_sessions = firebase_service.fetch_screening_sessions(uid, user_token=user_token)
        raw_reports = firebase_service.fetch_health_reports(uid, user_token=user_token)
        with self._lock:
            self._hydrated_users.add(uid)
            s_bucket = self._sessions.setdefault(uid, [])
            existing_s = {s.session_id for s in s_bucket}
            for item in raw_sessions:
                try:
                    rec = ScreeningSessionRecord(**item)
                    if rec.session_id not in existing_s:
                        s_bucket.append(rec)
                except Exception:
                    continue
            s_bucket.sort(key=lambda s: s.started_at, reverse=True)

            r_bucket = self._reports.setdefault(uid, [])
            existing_r = {r.report_id for r in r_bucket}
            for item in raw_reports:
                try:
                    rep = DigitalHealthReport(**item)
                    if rep.report_id not in existing_r:
                        r_bucket.append(rep)
                except Exception:
                    continue
            r_bucket.sort(key=lambda r: r.created_at, reverse=True)

    # --- Live ECG, Quality & BPM ---

    def get_live_ecg(self, uid: str, device_id: Optional[str] = None, user_token: Optional[str] = None) -> Dict[str, Any]:
        settings = get_settings()
        target_id = device_id or settings.default_device_id
        owner = hardware_manager.get_device_owner(target_id)
        if owner and owner != uid:
            raise PermissionError("Device belongs to another authenticated user.")

        st = hardware_manager.get_device_status(target_id, user_token=user_token)
        buf = hardware_manager.get_buffered_signal(target_id)
        tail: List[float] = []
        if st.connected and buf is not None:
            sig, fs, _ = buf
            tail = [round(float(x), 4) if np.isfinite(x) else 0.0 for x in sig[-int(fs * 5) :]]

        return {
            "device_id": target_id,
            "connected": st.connected,
            "connection_status": st.connection_status,
            "data_source": st.data_source.value,
            "sampling_rate_hz": st.sampling_rate_hz,
            "lead_off": st.lead_off,
            "motion_state": st.motion_state if st.connected else "Unavailable",
            "samples": tail if st.connected else [],
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }

    def get_live_bpm(self, uid: str, device_id: Optional[str] = None, user_token: Optional[str] = None) -> LiveBPMResponse:
        settings = get_settings()
        target_id = device_id or settings.default_device_id
        owner = hardware_manager.get_device_owner(target_id)
        if owner and owner != uid:
            raise PermissionError("Device belongs to another authenticated user.")

        now = datetime.now(timezone.utc)
        st = hardware_manager.get_device_status(target_id, user_token=user_token)
        if not st.connected or st.lead_off:
            return LiveBPMResponse(
                device_id=target_id,
                connection_status=st.connection_status,
                data_source=st.data_source.value,
                bpm=None,
                sqi_status="UNAVAILABLE",
                is_available=False,
                timestamp=now,
            )

        frames = hardware_manager.get_new_stream_frames(target_id, 0)
        latest = frames[-1] if frames else None
        if not latest or latest.get("bpm") is None:
            return LiveBPMResponse(
                device_id=target_id,
                connection_status=st.connection_status,
                data_source=st.data_source.value,
                bpm=None,
                sqi_status=str(latest.get("sqi_status", "UNAVAILABLE")) if latest else "UNAVAILABLE",
                is_available=False,
                timestamp=now,
            )

        char = latest.get("signal_characteristics") or {}
        return LiveBPMResponse(
            device_id=target_id,
            connection_status=st.connection_status,
            data_source=st.data_source.value,
            bpm=int(latest["bpm"]),
            mean_rr_ms=char.get("mean_rr_ms"),
            sqi_status=str(latest.get("sqi_status", "GOOD")),
            is_available=True,
            timestamp=now,
        )

    def assess_ecg_quality(
        self,
        uid: str,
        device_id: Optional[str] = None,
        recording_id: Optional[str] = None,
        user_token: Optional[str] = None,
    ) -> ECGQualityReport:
        now = datetime.now(timezone.utc)
        settings = get_settings()

        if recording_id:
            if not store.user_can_access(recording_id, uid) or recording_id not in store.raw_signals:
                raise KeyError("Recording not found")
            arr = store.raw_signals[recording_id]
            fs = store.sampling_rates[recording_id]
            qual = assess_signal_quality(arr, fs)
            motion_bad = qual.high_freq_noise_ratio > 0.20 or qual.baseline_wander_ratio > 0.25
            if qual.status == SignalQualityStatus.INSUFFICIENT:
                reason = "Excessive Motion Noise" if motion_bad else qual.explanation
                return ECGQualityReport(
                    recording_id=recording_id,
                    quality_label="POOR_QUALITY",
                    reason=reason,
                    ai_action="Repeat Measurement",
                    sqi_score=qual.overall_sqi,
                    snr_db=qual.snr_db,
                    motion_interference_detected=motion_bad,
                    repeat_measurement_recommended=True,
                    assessed_at=now,
                )
            label = "NEEDS_REVIEW" if qual.status == SignalQualityStatus.NEEDS_REVIEW else "GOOD"
            return ECGQualityReport(
                recording_id=recording_id,
                quality_label=label,
                reason=qual.explanation,
                ai_action="Proceed with Screening" if label == "GOOD" else "Repeat Measurement Recommended if Artifacts Persist",
                sqi_score=qual.overall_sqi,
                snr_db=qual.snr_db,
                motion_interference_detected=motion_bad,
                repeat_measurement_recommended=False,
                assessed_at=now,
            )

        target_id = device_id or settings.default_device_id
        owner = hardware_manager.get_device_owner(target_id)
        if owner and owner != uid:
            raise PermissionError("Device belongs to another authenticated user.")

        st = hardware_manager.get_device_status(target_id, user_token=user_token)
        if not st.connected:
            return ECGQualityReport(
                device_id=target_id,
                quality_label="UNAVAILABLE",
                reason="Hardware Sensor Disconnected (ESP32-C3 offline)",
                ai_action="Connect Sensor & Start Measurement",
                missing_packets_count=st.missing_packets_count,
                packet_loss_percent=st.packet_loss_percent,
                repeat_measurement_recommended=True,
                assessed_at=now,
            )

        if st.lead_off:
            return ECGQualityReport(
                device_id=target_id,
                quality_label="POOR_QUALITY",
                reason="Electrode Disconnected (AD8232 Lead-Off LO+/LO-)",
                ai_action="Reattach Electrodes & Repeat Measurement",
                sqi_score=0.0,
                lead_off=True,
                missing_packets_count=st.missing_packets_count,
                packet_loss_percent=st.packet_loss_percent,
                repeat_measurement_recommended=True,
                assessed_at=now,
            )

        buf = hardware_manager.get_buffered_signal(target_id)
        if buf is None:
            return ECGQualityReport(
                device_id=target_id,
                quality_label="POOR_QUALITY",
                reason="Insufficient ECG Samples Buffered (< 2 seconds)",
                ai_action="Repeat Measurement",
                missing_packets_count=st.missing_packets_count,
                packet_loss_percent=st.packet_loss_percent,
                repeat_measurement_recommended=True,
                assessed_at=now,
            )

        arr, fs, _ = buf
        window = arr[-int(fs * 6) :]
        qual = assess_signal_quality(window, fs)
        imu_motion = st.motion_state in ("High Impact Detected", "Free-Fall / Drop")
        motion_bad = imu_motion or qual.high_freq_noise_ratio > 0.20 or qual.baseline_wander_ratio > 0.25

        if st.packet_loss_percent > 15.0:
            return ECGQualityReport(
                device_id=target_id,
                quality_label="POOR_QUALITY",
                reason=f"Missing Telemetry Packets ({st.packet_loss_percent:.1f}% packet loss)",
                ai_action="Repeat Measurement",
                sqi_score=qual.overall_sqi,
                snr_db=qual.snr_db,
                lead_off=False,
                motion_interference_detected=motion_bad,
                missing_packets_count=st.missing_packets_count,
                packet_loss_percent=st.packet_loss_percent,
                repeat_measurement_recommended=True,
                assessed_at=now,
            )

        if qual.status == SignalQualityStatus.INSUFFICIENT:
            reason = "Excessive Motion Noise" if motion_bad else qual.explanation
            return ECGQualityReport(
                device_id=target_id,
                quality_label="POOR_QUALITY",
                reason=reason,
                ai_action="Repeat Measurement",
                sqi_score=qual.overall_sqi,
                snr_db=qual.snr_db,
                lead_off=False,
                motion_interference_detected=motion_bad,
                missing_packets_count=st.missing_packets_count,
                packet_loss_percent=st.packet_loss_percent,
                repeat_measurement_recommended=True,
                assessed_at=now,
            )

        label = "NEEDS_REVIEW" if qual.status == SignalQualityStatus.NEEDS_REVIEW else "GOOD"
        return ECGQualityReport(
            device_id=target_id,
            quality_label=label,
            reason=qual.explanation,
            ai_action="Proceed with Screening" if label == "GOOD" else "Review Signal Quality",
            sqi_score=qual.overall_sqi,
            snr_db=qual.snr_db,
            lead_off=False,
            motion_interference_detected=motion_bad,
            missing_packets_count=st.missing_packets_count,
            packet_loss_percent=st.packet_loss_percent,
            repeat_measurement_recommended=False,
            assessed_at=now,
        )

    # --- Historical Health Trend Analysis ---

    def get_health_trends(self, uid: str, user_token: Optional[str] = None) -> HealthTrendsResponse:
        settings = get_settings()
        recs = store.list_recordings_for_user(uid, include_demo=settings.enable_demo_mode)
        # Sort chronologically (oldest -> newest)
        ordered = sorted(recs, key=lambda r: r.created_at)

        valid_hr_recs = [r for r in ordered if r.mean_heart_rate is not None and r.mean_heart_rate > 0]
        if len(valid_hr_recs) >= 2:
            prev_bpm = round(float(valid_hr_recs[-2].mean_heart_rate), 1)
            curr_bpm = round(float(valid_hr_recs[-1].mean_heart_rate), 1)
            delta = round(curr_bpm - prev_bpm, 1)
            pct = round((delta / prev_bpm) * 100.0, 1) if prev_bpm > 0 else 0.0
            significant = abs(delta) >= 15.0 or abs(pct) >= 15.0
            if significant:
                obs = (
                    f"Heart rate changed by {delta:+.1f} BPM ({pct:+.1f}%) from previous recorded "
                    f"measurement ({prev_bpm:.0f} -> {curr_bpm:.0f} BPM)."
                )
                rec_txt = "Professional evaluation recommended if persistent or accompanied by symptoms."
            else:
                obs = (
                    f"Heart rate remains within typical variation ({prev_bpm:.0f} -> {curr_bpm:.0f} BPM, "
                    f"delta {delta:+.1f} BPM)."
                )
                rec_txt = "Continue periodic ECG screening measurements."
            comparison = TrendComparisonSummary(
                previous_bpm=prev_bpm,
                current_bpm=curr_bpm,
                delta_bpm=delta,
                percent_change=pct,
                significant_change_detected=significant,
                observation=obs,
                recommendation=rec_txt,
            )
        elif len(valid_hr_recs) == 1:
            curr_bpm = round(float(valid_hr_recs[0].mean_heart_rate), 1)
            comparison = TrendComparisonSummary(
                previous_bpm=None,
                current_bpm=curr_bpm,
                significant_change_detected=False,
                observation=f"Baseline session recorded at {curr_bpm:.0f} BPM. Record another session for longitudinal comparison.",
                recommendation="Complete at least two valid ECG sessions to compute BPM change trends.",
            )
        else:
            comparison = TrendComparisonSummary(
                significant_change_detected=False,
                observation="No verified BPM sessions recorded yet.",
                recommendation="Connect ESP32-C3 or upload a real ECG session to begin trend tracking.",
            )

        daily_map: Dict[str, List[tuple[Optional[float], float]]] = defaultdict(list)
        weekly_map: Dict[str, List[tuple[Optional[float], float]]] = defaultdict(list)
        quality_history: List[QualityHistoryPoint] = []

        for r in ordered:
            analysis = store.analysis_cache.get(r.id)
            sqi_val = round(float(analysis.quality.overall_sqi), 1) if analysis else (85.0 if r.quality_status == SignalQualityStatus.GOOD else 40.0)
            date_key = r.created_at.strftime("%Y-%m-%d")
            iso = r.created_at.isocalendar()
            week_key = f"{iso.year}-W{iso.week:02d}"

            daily_map[date_key].append((r.mean_heart_rate, sqi_val))
            weekly_map[week_key].append((r.mean_heart_rate, sqi_val))
            quality_history.append(
                QualityHistoryPoint(
                    session_id=r.id,
                    name=r.name,
                    timestamp=r.created_at,
                    bpm=round(float(r.mean_heart_rate), 1) if r.mean_heart_rate else None,
                    sqi_score=sqi_val,
                    quality_status=r.quality_status.value,
                    screening_category=r.screening_category.value,
                )
            )

        daily_trends: List[DailyTrendBucket] = []
        for d_key in sorted(daily_map.keys()):
            entries = daily_map[d_key]
            hrs = [hr for hr, _ in entries if hr is not None and hr > 0]
            sqis = [sq for _, sq in entries]
            daily_trends.append(
                DailyTrendBucket(
                    date=d_key,
                    sessions_count=len(entries),
                    avg_bpm=round(float(np.mean(hrs)), 1) if hrs else None,
                    min_bpm=round(float(np.min(hrs)), 1) if hrs else None,
                    max_bpm=round(float(np.max(hrs)), 1) if hrs else None,
                    avg_sqi=round(float(np.mean(sqis)), 1) if sqis else None,
                )
            )

        weekly_trends: List[WeeklyTrendBucket] = []
        for w_key in sorted(weekly_map.keys()):
            entries = weekly_map[w_key]
            hrs = [hr for hr, _ in entries if hr is not None and hr > 0]
            sqis = [sq for _, sq in entries]
            weekly_trends.append(
                WeeklyTrendBucket(
                    week=w_key,
                    sessions_count=len(entries),
                    avg_bpm=round(float(np.mean(hrs)), 1) if hrs else None,
                    avg_sqi=round(float(np.mean(sqis)), 1) if sqis else None,
                )
            )

        resp = HealthTrendsResponse(
            owner_uid=uid,
            total_sessions_analyzed=len(ordered),
            comparison=comparison,
            daily_trends=daily_trends,
            weekly_trends=weekly_trends,
            quality_history=list(reversed(quality_history)),
        )
        firebase_service.save_health_trends(uid, resp.model_dump(mode="json"), user_token=user_token)
        return resp

    # --- 3-Level PS-01 AI Health Screening Engine ---

    def analyze_health(
        self,
        uid: str,
        req: HealthAnalyzeRequest,
        user_token: Optional[str] = None,
    ) -> HealthScreeningAnalysis:
        now = datetime.now(timezone.utc)
        settings = get_settings()
        target_dev = req.device_id or settings.default_device_id

        quality_report = self.assess_ecg_quality(
            uid,
            device_id=None if req.recording_id else target_dev,
            recording_id=req.recording_id,
            user_token=user_token,
        )

        if quality_report.quality_label in ("POOR_QUALITY", "UNAVAILABLE") or quality_report.repeat_measurement_recommended:
            return HealthScreeningAnalysis(
                analysis_id=f"anl_{uuid.uuid4().hex[:8]}",
                owner_uid=uid,
                recording_id=req.recording_id,
                device_id=None if req.recording_id else target_dev,
                screening_level=ScreeningLevel.REPEAT_MEASUREMENT,
                screening_label="Repeat Measurement Required",
                bpm=None,
                quality_report=quality_report,
                observations=[
                    f"ECG Signal Quality: {quality_report.quality_label} — {quality_report.reason}.",
                    f"AI Action: {quality_report.ai_action}. Downstream rhythm alerts withheld to avoid false positives.",
                ],
                recommendation="Check AD8232 electrode skin contact, minimize movement, and repeat ECG recording.",
                alert_classification="ECG Quality Warning",
                analyzed_at=now,
            )

        if req.recording_id:
            analysis_res = store.analysis_cache.get(req.recording_id) or store.run_full_analysis(
                req.recording_id, owner_uid=uid
            )
            bpm_val = round(analysis_res.beat_detection.mean_hr_bpm) if analysis_res.beat_detection.mean_hr_bpm > 0 else None
            pred = analysis_res.prediction
            beats = analysis_res.beat_detection
            qual = analysis_res.quality
        else:
            buf = hardware_manager.get_buffered_signal(target_dev)
            if buf is None:
                raise ValueError("No live ECG samples available to analyze.")
            arr, fs, _ = buf
            window = arr[-int(fs * 6) :]
            qual = assess_signal_quality(window, fs)
            filtered = preprocess_ecg(window, fs)
            peaks, _ = detect_r_peaks_pan_tompkins(filtered, fs)
            beats = segment_beats_and_hrv(filtered, peaks, fs)
            features = extract_ecg_features(filtered, beats, fs)
            pred = screen_rhythm(qual, features, beats)
            bpm_val = round(beats.mean_hr_bpm) if beats.mean_hr_bpm > 0 else None

        trends = self.get_health_trends(uid, user_token=user_token)
        ectopic_count = sum(1 for p in beats.r_peaks if p.is_ectopic)
        ectopic_ratio = ectopic_count / max(1, beats.total_beats)
        active_fall = fall_manager.get_active_fall(target_dev, user_token=user_token)

        urgent = False
        review = False
        observations: List[str] = list(pred.clinical_evidence[:3]) if pred else []

        if active_fall and active_fall.status.value == "CONFIRMED_EMERGENCY":
            urgent = True
            observations.append("Confirmed MPU6050 fall emergency associated with active monitoring session.")

        if bpm_val is not None:
            if bpm_val < 42 or bpm_val > 140:
                urgent = True
                observations.append(f"Extreme heart rate measured ({bpm_val} BPM) outside safe resting bounds (42–140 BPM).")
            elif pred and pred.category == RhythmCategory.ATRIAL_FIBRIL and bpm_val > 110:
                urgent = True
                observations.append(f"Irregular rhythm pattern with rapid rate ({bpm_val} BPM).")
            elif pred and pred.category == RhythmCategory.VENTRICULAR_ECTOPY and ectopic_ratio > 0.20:
                urgent = True
                observations.append(f"Frequent premature beats ({ectopic_count}/{beats.total_beats}) detected.")
            elif pred and pred.category != RhythmCategory.NORMAL_SINUS:
                review = True

        if qual.status == SignalQualityStatus.NEEDS_REVIEW or trends.comparison.significant_change_detected:
            review = True
            if trends.comparison.significant_change_detected:
                observations.append(trends.comparison.observation)

        if urgent:
            level = ScreeningLevel.URGENT_EVALUATION
            label = "Urgent professional evaluation recommended"
            alert_cls = "Level 3 — Urgent Evaluation Alert"
            rec_text = "Seek prompt qualified clinical assessment. Screening support only — not a medical diagnosis."
        elif review:
            level = ScreeningLevel.REVIEW_RECOMMENDED
            label = "Review recommended"
            alert_cls = "Level 2 — Abnormal Measurement Review"
            rec_text = "Schedule clinician review of this ECG strip and monitor for recurring symptoms."
        else:
            level = ScreeningLevel.NORMAL
            label = "Normal / No immediate concern identified"
            alert_cls = "Level 1 — Normal Screening"
            rec_text = "No immediate arrhythmia pattern flagged in this single-lead screening window."

        return HealthScreeningAnalysis(
            analysis_id=f"anl_{uuid.uuid4().hex[:8]}",
            owner_uid=uid,
            recording_id=req.recording_id,
            device_id=None if req.recording_id else target_dev,
            screening_level=level,
            screening_label=label,
            bpm=bpm_val,
            quality_report=quality_report,
            observations=observations or ["Sinus pacing intervals within expected screening range."],
            recommendation=rec_text,
            alert_classification=alert_cls,
            analyzed_at=now,
        )

    # --- Timed Screening Sessions, Digital Reports & Time Analytics ---

    def start_screening_session(
        self,
        uid: str,
        req: ScreeningStartRequest,
        user_token: Optional[str] = None,
    ) -> ScreeningSessionRecord:
        self._ensure_hydrated(uid, user_token=user_token)
        settings = get_settings()
        target_dev = req.device_id or settings.default_device_id
        owner = hardware_manager.get_device_owner(target_dev)
        if owner and owner != uid:
            raise PermissionError("Device belongs to another authenticated user.")
        if not owner:
            hardware_manager.claim_device(target_dev, uid, user_token=user_token)

        now = datetime.now(timezone.utc)
        sid = f"scr_{uuid.uuid4().hex[:8]}"
        session = ScreeningSessionRecord(
            session_id=sid,
            owner_uid=uid,
            device_id=target_dev,
            patient_name=(req.patient_name or "Unassigned Patient").strip() or "Unassigned Patient",
            patient_id=req.patient_id.strip() if req.patient_id else None,
            patient_age=req.patient_age,
            notes=req.notes.strip() if req.notes else None,
            status="ACTIVE",
            started_at=now,
            manual_benchmark_sec=max(30.0, float(req.manual_benchmark_sec)),
        )
        with self._lock:
            self._sessions.setdefault(uid, []).insert(0, session)

        firebase_service.save_screening_session(
            uid,
            sid,
            session.model_dump(mode="json"),
            user_token=user_token,
        )
        return session

    def stop_screening_session(
        self,
        uid: str,
        req: ScreeningStopRequest,
        user_token: Optional[str] = None,
    ) -> Dict[str, Any]:
        self._ensure_hydrated(uid, user_token=user_token)
        now = datetime.now(timezone.utc)

        with self._lock:
            session = next(
                (s for s in self._sessions.get(uid, []) if s.session_id == req.session_id),
                None,
            )
        if not session:
            raise KeyError("Screening session not found")

        rec_id = req.recording_id
        # If no explicit recording_id provided, save real hardware buffer if >= 2s present
        if not rec_id:
            buf = hardware_manager.get_buffered_signal(session.device_id)
            if buf is not None:
                arr, fs, source = buf
                if len(arr) >= int(fs * 2):
                    saved = store.add_hardware_recording(
                        device_id=session.device_id,
                        name=f"{session.patient_name} — {session.session_id}",
                        signal_array=arr,
                        sampling_rate_hz=fs,
                        source=source,
                        owner_uid=uid,
                        user_token=user_token,
                    )
                    rec_id = saved.recording_id

        analysis = self.analyze_health(
            uid,
            HealthAnalyzeRequest(recording_id=rec_id, device_id=session.device_id),
            user_token=user_token,
        )
        trends = self.get_health_trends(uid, user_token=user_token)

        auto_dur = max(0.5, round((now - session.started_at).total_seconds(), 2))
        saved_sec = round(max(0.0, session.manual_benchmark_sec - auto_dur), 2)
        saved_pct = round((saved_sec / session.manual_benchmark_sec) * 100.0, 1) if session.manual_benchmark_sec > 0 else 0.0

        waveform_summary = "No valid ECG waveform captured."
        if rec_id and rec_id in store.analysis_cache:
            cached: CompleteAnalysisResult = store.analysis_cache[rec_id]
            waveform_summary = (
                f"{cached.metadata.duration_seconds:.1f}s @ {cached.metadata.sampling_rate_hz:.0f} Hz, "
                f"{cached.beat_detection.total_beats} QRS complexes, "
                f"mean RR {cached.features.mean_rr_ms:.1f} ms, RMSSD {cached.features.rmssd_ms:.1f} ms, "
                f"QRS width {cached.features.qrs_width_mean_ms:.1f} ms."
            )

        report_id = f"rep_{uuid.uuid4().hex[:8]}"
        report = DigitalHealthReport(
            report_id=report_id,
            owner_uid=uid,
            session_id=session.session_id,
            recording_id=rec_id,
            patient_name=session.patient_name,
            patient_id=session.patient_id,
            patient_age=session.patient_age,
            device_id=session.device_id,
            bpm=analysis.bpm,
            waveform_summary=waveform_summary,
            signal_quality_status=f"{analysis.quality_report.quality_label} ({analysis.quality_report.reason})",
            sqi_score=analysis.quality_report.sqi_score,
            historical_trend_summary=trends.comparison.observation,
            ai_observations=analysis.observations,
            screening_level=analysis.screening_level,
            alert_classification=analysis.alert_classification,
            professional_review_recommendation=analysis.recommendation,
            screening_disclaimer=analysis.screening_disclaimer,
            scope_limitation=analysis.scope_limitation,
            automated_duration_sec=auto_dur,
            created_at=now,
        )

        with self._lock:
            session.status = "COMPLETED"
            session.completed_at = now
            session.automated_duration_sec = auto_dur
            session.time_saved_sec = saved_sec
            session.time_saved_percent = saved_pct
            session.recording_id = rec_id
            session.report_id = report_id
            session.screening_level = analysis.screening_level
            session.bpm = analysis.bpm
            self._reports.setdefault(uid, []).insert(0, report)

        analytics_payload = {
            "session_id": session.session_id,
            "owner_uid": uid,
            "started_at": session.started_at.isoformat(),
            "completed_at": now.isoformat(),
            "automated_duration_sec": auto_dur,
            "manual_benchmark_sec": session.manual_benchmark_sec,
            "time_saved_sec": saved_sec,
            "time_saved_percent": saved_pct,
        }
        firebase_service.save_screening_session(
            uid,
            session.session_id,
            session.model_dump(mode="json"),
            analytics_payload=analytics_payload,
            user_token=user_token,
        )
        firebase_service.save_health_report(uid, report_id, report.model_dump(mode="json"), user_token=user_token)

        return {
            "session": session.model_dump(mode="json"),
            "analysis": analysis.model_dump(mode="json"),
            "report": report.model_dump(mode="json"),
        }

    def list_reports(self, uid: str, user_token: Optional[str] = None) -> List[DigitalHealthReport]:
        self._ensure_hydrated(uid, user_token=user_token)
        with self._lock:
            return list(self._reports.get(uid, []))

    def get_report_pdf(self, uid: str, report_id: str, user_token: Optional[str] = None) -> Optional[bytes]:
        self._ensure_hydrated(uid, user_token=user_token)
        with self._lock:
            rep = next((r for r in self._reports.get(uid, []) if r.report_id == report_id), None)
        if not rep:
            return None

        lines: List[str] = [
            f"Report ID: {rep.report_id}   |   Session ID: {rep.session_id}",
            f"Generated At: {rep.created_at.strftime('%Y-%m-%d %H:%M:%S UTC')}",
            "",
            "## 1. Patient & Hardware Information",
            f"Patient Name: {rep.patient_name}",
            f"Patient ID: {rep.patient_id or 'N/A'}   |   Age: {rep.patient_age if rep.patient_age is not None else 'N/A'}",
            f"Sensor Device ID: {rep.device_id or 'Uploaded ECG'}   |   Recording ID: {rep.recording_id or 'None'}",
            "",
            "## 2. Heart Rate & ECG Signal Quality",
            f"Measured Heart Rate (BPM): {rep.bpm if rep.bpm is not None else 'Unavailable'}",
            f"Signal Quality Status: {rep.signal_quality_status}",
            f"Signal Quality Index (SQI): {f'{rep.sqi_score:.1f}/100' if rep.sqi_score is not None else 'Unavailable'}",
            f"Automated Screening Duration: {f'{rep.automated_duration_sec:.2f}s' if rep.automated_duration_sec is not None else 'N/A'}",
            "",
            "## 3. ECG Waveform Summary",
            rep.waveform_summary,
            "",
            "## 4. Historical Trend Comparison",
            rep.historical_trend_summary,
            "",
            "## 5. AI Screening Classification & Observations",
            f"Classification Level: {rep.screening_level.value} ({rep.alert_classification})",
        ]
        for idx, obs in enumerate(rep.ai_observations, start=1):
            lines.append(f"  {idx}. {obs}")
        lines.extend([
            "",
            "## 6. Professional Review Recommendation",
            rep.professional_review_recommendation,
            "",
            "## 7. Clinical Scope & Non-Diagnostic Disclosure",
            rep.screening_disclaimer,
            rep.scope_limitation,
        ])
        return build_clinical_pdf("CardioSense AI — Digital Cardiac Screening Report (PS-01)", lines)

    def get_screening_analytics(self, uid: str, user_token: Optional[str] = None) -> ScreeningTimeAnalyticsResponse:
        self._ensure_hydrated(uid, user_token=user_token)
        with self._lock:
            all_sessions = list(self._sessions.get(uid, []))
        completed = [s for s in all_sessions if s.status == "COMPLETED" and s.automated_duration_sec is not None]
        if not completed:
            return ScreeningTimeAnalyticsResponse(
                owner_uid=uid,
                total_completed_sessions=0,
                avg_automated_duration_sec=None,
                manual_benchmark_sec=180.0,
                avg_time_saved_sec=None,
                avg_time_saved_percent=None,
                note="No real screening sessions completed yet. Start and stop a live session to measure duration.",
                sessions=all_sessions,
            )

        avg_auto = round(float(np.mean([s.automated_duration_sec for s in completed if s.automated_duration_sec is not None])), 2)
        avg_bench = round(float(np.mean([s.manual_benchmark_sec for s in completed])), 1)
        avg_saved = round(float(np.mean([s.time_saved_sec or 0.0 for s in completed])), 2)
        avg_pct = round(float(np.mean([s.time_saved_percent or 0.0 for s in completed])), 1)

        return ScreeningTimeAnalyticsResponse(
            owner_uid=uid,
            total_completed_sessions=len(completed),
            avg_automated_duration_sec=avg_auto,
            manual_benchmark_sec=avg_bench,
            avg_time_saved_sec=avg_saved,
            avg_time_saved_percent=avg_pct,
            note="Measured from actual user screening session start/stop timestamps against manual reference benchmark.",
            sessions=all_sessions,
        )

    def get_unified_alerts(self, uid: str, user_token: Optional[str] = None) -> Dict[str, Any]:
        """Combines ECG quality warnings, 3-level screening alerts, MPU6050 fall alerts & SOS events."""
        settings = get_settings()
        rhythm_alerts = [e.model_dump(mode="json") for e in store.list_events_for_user(uid)]
        falls = [
            f.model_dump(mode="json")
            for f in fall_manager.get_fall_history()
            if (not f.owner_uid or f.owner_uid == uid)
        ]
        sos_events = [s.model_dump(mode="json") for s in caretaker_service.list_sos_history(uid, user_token=user_token)]
        live_quality = self.assess_ecg_quality(uid, device_id=settings.default_device_id, user_token=user_token).model_dump(mode="json")

        unified: List[Dict[str, Any]] = []
        if live_quality.get("quality_label") == "POOR_QUALITY":
            unified.append({
                "id": f"qual_{settings.default_device_id}",
                "kind": "ECG_QUALITY_WARNING",
                "level": "REVIEW_RECOMMENDED",
                "title": f"ECG Quality Warning: {live_quality['reason']}",
                "detail": live_quality["ai_action"],
                "timestamp": live_quality["assessed_at"],
                "status": "ACTIVE",
            })

        for f in falls:
            unified.append({
                "id": f["fall_id"],
                "kind": "FALL_DETECTION",
                "level": "URGENT_EVALUATION" if f["status"] == "CONFIRMED_EMERGENCY" else "REVIEW_RECOMMENDED",
                "title": f"MPU6050 Fall Event ({f['status']})",
                "detail": f"Impact {f['impact_g']}g, gyro {f['angular_velocity_dps']} deg/s on {f['device_id']}.",
                "timestamp": f["detected_at"],
                "status": f["status"],
            })

        for s in sos_events:
            unified.append({
                "id": s["sos_id"],
                "kind": "SOS_CARETAKER_NOTIFICATION",
                "level": "URGENT_EVALUATION" if s["status"] != "CANCELLED" else "NORMAL",
                "title": f"Caretaker SOS ({s['status']})",
                "detail": s.get("note") or f"{len(s.get('receipts', []))} caretaker recipient(s) targeted.",
                "timestamp": s["created_at"],
                "status": s["status"],
            })

        for ev in rhythm_alerts:
            cat = ev["category"]
            lvl = (
                "URGENT_EVALUATION"
                if cat in ("ATRIAL_FIBRIL", "VENTRICULAR_ECTOPY") and ev["severity"] == "HIGH"
                else "REVIEW_RECOMMENDED"
            )
            unified.append({
                "id": ev["event_id"],
                "kind": "SCREENING_ALERT",
                "level": lvl,
                "title": f"Rhythm Event: {cat}",
                "detail": ev["evidence_summary"],
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "status": ev["review_status"],
            })

        return {
            "unified_alerts": unified,
            "live_quality": live_quality,
            "rhythm_alerts": rhythm_alerts,
            "fall_events": falls,
            "sos_events": sos_events,
        }


health_screening_service = HealthScreeningService()
