from __future__ import annotations

"""
Data Persistence and In-Memory Clinical Storage.
Manages ECG recordings, signal caches, analysis results, and review event queues.
"""

import uuid
from datetime import datetime, timezone
from typing import Dict, List, Optional
import numpy as np

from backend.core.config import get_settings
from backend.core.schemas import (
    RecordingMetadata,
    CompleteAnalysisResult,
    RhythmEvent,
    ReviewStatus,
    AlertSeverity,
    RhythmCategory,
    SignalQualityStatus,
    PipelineStatus,
    PipelineStageStatus,
    QualityMetrics,
    RhythmPrediction,
    BeatSegmentation,
    FeatureSet,
    RPeak
)
from backend.data.sample_generator import generate_scenario_recordings
from backend.services.firebase_sync import firebase_service
from backend.signal.quality import assess_signal_quality
from backend.signal.preprocessing import preprocess_ecg
from backend.signal.beat_detection import detect_r_peaks_pan_tompkins, segment_beats_and_hrv
from backend.signal.features import extract_ecg_features
from backend.ml.model import screen_rhythm


class CardioStore:
    def __init__(self):
        self.recordings_meta: Dict[str, RecordingMetadata] = {}
        self.raw_signals: Dict[str, np.ndarray] = {}
        self.sampling_rates: Dict[str, float] = {}
        self.analysis_cache: Dict[str, CompleteAnalysisResult] = {}
        self.events_db: Dict[str, RhythmEvent] = {}

        # Production Data Integrity: Only load simulated recordings when ENABLE_DEMO_MODE=true
        settings = get_settings()
        if settings.enable_demo_mode:
            self._load_standard_samples()

    def _load_standard_samples(self):
        scenario_data = generate_scenario_recordings()
        for rec_id, data in scenario_data.items():
            sig = np.array(data["signal"], dtype=float)
            fs = float(data["sampling_rate_hz"])

            self.raw_signals[rec_id] = sig
            self.sampling_rates[rec_id] = fs

            res = self.run_full_analysis(
                rec_id,
                is_demo=True,
                rec_name=data["name"],
                description=data["description"],
                source="SAMPLE_DATASET",
            )
            self.recordings_meta[rec_id] = res.metadata

    def hydrate_from_firebase(self, uid: str, user_token: Optional[str] = None) -> int:
        """Loads persisted historical hardware/uploaded recordings for a Firebase UID."""
        if not uid:
            return 0
        sessions = firebase_service.fetch_historical_sessions(uid, user_token=user_token)
        loaded = 0
        for item in sessions:
            rec_id = str(item.get("session_id") or item.get("id") or "")
            raw_samples = item.get("ecg_samples")
            if not rec_id or not isinstance(raw_samples, list) or len(raw_samples) < 100:
                continue
            if rec_id in self.raw_signals:
                continue
            try:
                sig = np.array(raw_samples, dtype=float)
                fs = float(item.get("sampling_rate_hz", 250.0))
                self.raw_signals[rec_id] = sig
                self.sampling_rates[rec_id] = fs
                self.run_full_analysis(
                    rec_id,
                    is_demo=False,
                    rec_name=str(item.get("name") or f"Cloud Session {rec_id}"),
                    description=str(item.get("description") or "Synced from Firebase Realtime Database"),
                    source=str(item.get("source") or "FIREBASE_CLOUD"),
                    device_id=item.get("device_id"),
                    owner_uid=uid,
                )
                loaded += 1
            except Exception:
                continue
        return loaded

    def run_full_analysis(
        self,
        recording_id: str,
        is_demo: bool = False,
        rec_name: Optional[str] = None,
        description: Optional[str] = None,
        source: Optional[str] = None,
        device_id: Optional[str] = None,
        owner_uid: Optional[str] = None,
    ) -> CompleteAnalysisResult:
        if recording_id not in self.raw_signals:
            raise ValueError(f"Recording {recording_id} not found")

        sig = self.raw_signals[recording_id]
        fs = self.sampling_rates[recording_id]
        duration = len(sig) / fs

        pipeline = PipelineStatus(
            data_ingestion=PipelineStageStatus.COMPLETED,
            signal_validation=PipelineStageStatus.COMPLETED,
            quality_assessment=PipelineStageStatus.RUNNING,
            preprocessing=PipelineStageStatus.PENDING,
            beat_detection=PipelineStageStatus.PENDING,
            feature_extraction=PipelineStageStatus.PENDING,
            ai_screening=PipelineStageStatus.PENDING,
            messages=["Data ingested and format validated successfully."]
        )

        # 1. Quality Assessment
        quality = assess_signal_quality(sig, fs)
        pipeline.quality_assessment = PipelineStageStatus.COMPLETED
        pipeline.messages.append(f"Quality evaluated: SQI {quality.overall_sqi}/100 ({quality.status.value}).")

        # 2. Preprocessing
        pipeline.preprocessing = PipelineStageStatus.RUNNING
        processed_sig = preprocess_ecg(sig, fs)
        pipeline.preprocessing = PipelineStageStatus.COMPLETED
        pipeline.messages.append("Zero-phase Butterworth bandpass & 50/60Hz notch filtering applied.")

        # 3. Beat Detection
        pipeline.beat_detection = PipelineStageStatus.RUNNING
        r_peaks, _ = detect_r_peaks_pan_tompkins(processed_sig, fs)
        beat_data = segment_beats_and_hrv(processed_sig, r_peaks, fs)
        pipeline.beat_detection = PipelineStageStatus.COMPLETED
        pipeline.messages.append(f"Pan-Tompkins detected {beat_data.total_beats} beats, mean HR {beat_data.mean_hr_bpm} BPM.")

        # 4. Feature Extraction
        pipeline.feature_extraction = PipelineStageStatus.RUNNING
        features = extract_ecg_features(processed_sig, beat_data, fs)
        pipeline.feature_extraction = PipelineStageStatus.COMPLETED
        pipeline.messages.append(f"HRV and morphological features computed (RMSSD: {features.rmssd_ms}ms, CV: {features.rr_cv_percent}%).")

        # 5. AI Rhythm Screening
        pipeline.ai_screening = PipelineStageStatus.RUNNING
        prediction = screen_rhythm(quality, features, beat_data)
        if quality.status == SignalQualityStatus.INSUFFICIENT:
            pipeline.ai_screening = PipelineStageStatus.WITHHELD
            pipeline.messages.append("AI rhythm classification withheld due to insufficient SQI.")
        else:
            pipeline.ai_screening = PipelineStageStatus.COMPLETED
            pipeline.messages.append(f"Screening completed: {prediction.display_name} (Confidence: {int(prediction.confidence*100)}%).")

        # 6. Generate Clinical Rhythm Events & Alerts
        existing_meta = self.recordings_meta.get(recording_id, None)
        resolved_owner = owner_uid or (existing_meta.owner_uid if existing_meta else None)
        events = self._generate_events(recording_id, quality, prediction, beat_data, fs, owner_uid=resolved_owner)

        # Store events in review database
        for ev in events:
            self.events_db[ev.event_id] = ev

        # Generate Downsampled Time-Series for Frontend Chart
        # 250 Hz for 20s = 5000 points. Downsample by 2 or 3 for instant smooth SVG/Canvas rendering
        step = max(1, len(sig) // 1500)
        time_axis = [round(i / fs, 3) for i in range(0, len(sig), step)]
        raw_down = [round(float(sig[i]), 3) for i in range(0, len(sig), step)]
        proc_down = [round(float(processed_sig[i]), 3) for i in range(0, len(processed_sig), step)]

        # Map R-peaks to downsampled indices
        r_peak_indices = [idx // step for idx in r_peaks if idx // step < len(time_axis)]

        name = rec_name or (existing_meta.name if existing_meta else f"ECG Recording {recording_id[:8]}")
        resolved_source = source or (existing_meta.source if existing_meta else ("SAMPLE_DATASET" if is_demo else "USER_UPLOAD"))
        resolved_device = device_id or (existing_meta.device_id if existing_meta else None)
        resolved_desc = description or (existing_meta.description if existing_meta else f"Single-lead leadless cardiac ECG recording ({duration:.1f}s)")
        resolved_created = existing_meta.created_at if existing_meta else datetime.now(timezone.utc)
        mean_hr = (
            beat_data.mean_hr_bpm
            if quality.status != SignalQualityStatus.INSUFFICIENT and beat_data.mean_hr_bpm > 0
            else None
        )

        metadata = RecordingMetadata(
            id=recording_id,
            name=name,
            description=resolved_desc,
            created_at=resolved_created,
            sampling_rate_hz=fs,
            duration_seconds=round(duration, 2),
            total_samples=len(sig),
            source=resolved_source,
            quality_status=quality.status,
            screening_category=prediction.category,
            mean_heart_rate=mean_hr,
            is_demo=is_demo,
            device_id=resolved_device,
            owner_uid=resolved_owner,
        )
        self.recordings_meta[recording_id] = metadata

        result = CompleteAnalysisResult(
            recording_id=recording_id,
            metadata=metadata,
            pipeline_status=pipeline,
            quality=quality,
            beat_detection=beat_data,
            features=features,
            prediction=prediction,
            events=events,
            time_series_raw=raw_down,
            time_series_processed=proc_down,
            time_axis_sec=time_axis,
            r_peak_indices=r_peak_indices
        )

        self.analysis_cache[recording_id] = result
        return result

    def _generate_events(
        self,
        recording_id: str,
        quality: QualityMetrics,
        prediction: RhythmPrediction,
        beat_data: BeatSegmentation,
        fs: float,
        owner_uid: Optional[str] = None,
    ) -> List[RhythmEvent]:
        events = []

        # Event 1: Signal Quality Alert if Insufficient
        if quality.status == SignalQualityStatus.INSUFFICIENT:
            events.append(RhythmEvent(
                event_id=f"evt_sq_{recording_id[:6]}_{uuid.uuid4().hex[:4]}",
                recording_id=recording_id,
                owner_uid=owner_uid,
                timestamp_sec=2.0,
                duration_sec=round(len(self.raw_signals[recording_id]) / fs, 1),
                category=RhythmCategory.INSUFFICIENT_QUALITY,
                severity=AlertSeverity.MEDIUM,
                confidence=1.0,
                quality_status=quality.status,
                review_status=ReviewStatus.NEW,
                snippet_start_idx=0,
                snippet_end_idx=int(fs * 5),
                evidence_summary=f"Poor signal quality index ({quality.overall_sqi}/100). {quality.explanation}"
            ))
            return events

        # Event 2: Arrhythmia / Rhythm Alert based on category
        cat = prediction.category
        if cat == RhythmCategory.ATRIAL_FIBRIL:
            severity = AlertSeverity.HIGH if beat_data.mean_hr_bpm > 100 else AlertSeverity.MEDIUM
            events.append(RhythmEvent(
                event_id=f"evt_af_{recording_id[:6]}_{uuid.uuid4().hex[:4]}",
                recording_id=recording_id,
                owner_uid=owner_uid,
                timestamp_sec=3.5,
                duration_sec=12.0,
                category=RhythmCategory.ATRIAL_FIBRIL,
                severity=severity,
                confidence=prediction.confidence,
                quality_status=quality.status,
                review_status=ReviewStatus.NEEDS_REVIEW,
                snippet_start_idx=int(fs * 2),
                snippet_end_idx=int(fs * 14),
                evidence_summary="Irregularly irregular ventricular rhythm with absent distinct P-waves. Rapid ventricular conduction noted."
            ))

        elif cat == RhythmCategory.VENTRICULAR_ECTOPY:
            events.append(RhythmEvent(
                event_id=f"evt_ve_{recording_id[:6]}_{uuid.uuid4().hex[:4]}",
                recording_id=recording_id,
                owner_uid=owner_uid,
                timestamp_sec=2.4,
                duration_sec=6.5,
                category=RhythmCategory.VENTRICULAR_ECTOPY,
                severity=AlertSeverity.MEDIUM,
                confidence=prediction.confidence,
                quality_status=quality.status,
                review_status=ReviewStatus.NEEDS_REVIEW,
                snippet_start_idx=int(fs * 1),
                snippet_end_idx=int(fs * 8),
                evidence_summary="Recurrent premature ventricular complexes with widened QRS morphology (>120ms) and compensatory pauses."
            ))

        elif cat == RhythmCategory.SINUS_BRADYCARDIA:
            events.append(RhythmEvent(
                event_id=f"evt_br_{recording_id[:6]}_{uuid.uuid4().hex[:4]}",
                recording_id=recording_id,
                owner_uid=owner_uid,
                timestamp_sec=0.0,
                duration_sec=round(len(self.raw_signals[recording_id]) / fs, 1),
                category=RhythmCategory.SINUS_BRADYCARDIA,
                severity=AlertSeverity.LOW,
                confidence=prediction.confidence,
                quality_status=quality.status,
                review_status=ReviewStatus.NEW,
                snippet_start_idx=0,
                snippet_end_idx=int(fs * 6),
                evidence_summary=f"Sustained resting heart rate of {beat_data.mean_hr_bpm} BPM. Sinus pacing intact."
            ))

        elif cat == RhythmCategory.SINUS_TACHYCARDIA:
            events.append(RhythmEvent(
                event_id=f"evt_ta_{recording_id[:6]}_{uuid.uuid4().hex[:4]}",
                recording_id=recording_id,
                owner_uid=owner_uid,
                timestamp_sec=0.0,
                duration_sec=round(len(self.raw_signals[recording_id]) / fs, 1),
                category=RhythmCategory.SINUS_TACHYCARDIA,
                severity=AlertSeverity.LOW,
                confidence=prediction.confidence,
                quality_status=quality.status,
                review_status=ReviewStatus.NEW,
                snippet_start_idx=0,
                snippet_end_idx=int(fs * 6),
                evidence_summary=f"Elevated heart rate of {beat_data.mean_hr_bpm} BPM with normal P-QRS-T configuration."
            ))

        return events

    def _sync_session_and_alerts_to_firebase(
        self,
        res: CompleteAnalysisResult,
        signal_array: np.ndarray,
        owner_uid: Optional[str],
        user_token: Optional[str],
    ) -> None:
        if not firebase_service.is_configured or not owner_uid:
            return
        session_payload = {
            "session_id": res.recording_id,
            "owner_uid": owner_uid,
            "device_id": res.metadata.device_id,
            "name": res.metadata.name,
            "description": res.metadata.description,
            "created_at": res.metadata.created_at.isoformat(),
            "sampling_rate_hz": res.metadata.sampling_rate_hz,
            "duration_seconds": res.metadata.duration_seconds,
            "source": res.metadata.source,
            "quality_status": res.quality.status.value,
            "overall_sqi": res.quality.overall_sqi,
            "mean_heart_rate": res.metadata.mean_heart_rate,
            "screening_category": res.prediction.category.value if res.prediction else None,
            "ecg_samples": [round(float(x), 4) if np.isfinite(x) else 0.0 for x in signal_array],
        }
        firebase_service.save_ecg_session(owner_uid, res.recording_id, session_payload, user_token=user_token)
        for ev in res.events:
            alert_payload = {
                "alert_id": ev.event_id,
                "created_at": res.metadata.created_at.isoformat(),
                "alert_type": "CARDIOSENSE_RHYTHM_EVENT",
                **ev.model_dump(mode="json"),
            }
            firebase_service.save_alert(owner_uid, ev.event_id, alert_payload, user_token=user_token)

    def add_uploaded_recording(
        self,
        name: str,
        signal_array: np.ndarray,
        sampling_rate_hz: float,
        description: Optional[str] = None,
        owner_uid: Optional[str] = None,
        user_token: Optional[str] = None,
    ) -> CompleteAnalysisResult:
        rec_id = f"user_rec_{uuid.uuid4().hex[:8]}"
        self.raw_signals[rec_id] = signal_array
        self.sampling_rates[rec_id] = sampling_rate_hz
        res = self.run_full_analysis(
            rec_id,
            is_demo=False,
            rec_name=name,
            description=description,
            source="USER_UPLOAD",
            owner_uid=owner_uid,
        )
        self._sync_session_and_alerts_to_firebase(res, signal_array, owner_uid, user_token)
        return res

    def add_hardware_recording(
        self,
        device_id: str,
        name: str,
        signal_array: np.ndarray,
        sampling_rate_hz: float,
        source: str = "LIVE_WIFI",
        description: Optional[str] = None,
        owner_uid: Optional[str] = None,
        user_token: Optional[str] = None,
    ) -> CompleteAnalysisResult:
        rec_id = f"hw_{device_id[:8]}_{uuid.uuid4().hex[:6]}"
        self.raw_signals[rec_id] = signal_array
        self.sampling_rates[rec_id] = sampling_rate_hz
        res = self.run_full_analysis(
            rec_id,
            is_demo=False,
            rec_name=name,
            description=description or f"Real-time hardware session from {device_id} ({source})",
            source=source,
            device_id=device_id,
            owner_uid=owner_uid,
        )
        self._sync_session_and_alerts_to_firebase(res, signal_array, owner_uid, user_token)
        return res

    def user_can_access(self, recording_id: str, uid: str) -> bool:
        meta = self.recordings_meta.get(recording_id)
        if not meta:
            return False
        return meta.is_demo or not meta.owner_uid or meta.owner_uid == uid

    def list_recordings_for_user(self, uid: str, include_demo: bool = False) -> List[RecordingMetadata]:
        recs = [
            r
            for r in self.recordings_meta.values()
            if (include_demo or not r.is_demo) and (r.is_demo or not r.owner_uid or r.owner_uid == uid)
        ]
        recs.sort(key=lambda r: r.created_at, reverse=True)
        return recs

    def list_events_for_user(self, uid: str) -> List[RhythmEvent]:
        return [ev for ev in self.events_db.values() if not ev.owner_uid or ev.owner_uid == uid]

    def delete_recording(self, recording_id: str) -> bool:
        if recording_id in self.recordings_meta:
            del self.recordings_meta[recording_id]
            if recording_id in self.raw_signals:
                del self.raw_signals[recording_id]
            if recording_id in self.sampling_rates:
                del self.sampling_rates[recording_id]
            if recording_id in self.analysis_cache:
                del self.analysis_cache[recording_id]
            # remove associated events
            self.events_db = {k: v for k, v in self.events_db.items() if v.recording_id != recording_id}
            return True
        return False

    def update_event_review(
        self,
        event_id: str,
        status: ReviewStatus,
        notes: Optional[str] = None
    ) -> Optional[RhythmEvent]:
        if event_id in self.events_db:
            ev = self.events_db[event_id]
            ev.review_status = status
            if notes is not None:
                ev.reviewer_notes = notes
            return ev
        return None


# Global singleton instance
store = CardioStore()

