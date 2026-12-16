from __future__ import annotations

"""
Real-Time Hardware Telemetry Manager for ESP32-C3 + AD8232 + MPU6050.
Tracks BLE / Wi-Fi / Firebase Cloud Live streams, detects packet loss and
connection timeouts, computes real-time Pan-Tompkins BPM & Welch SQI from
actual incoming ECG samples, and integrates with MPU6050 fall detection.
"""

import threading
import time
from collections import deque
from datetime import datetime, timezone
from typing import Any, Deque, Dict, List, Optional

import numpy as np

from backend.core.config import get_settings
from backend.core.schemas import (
    DataSourceType,
    FallEvent,
    HardwareDeviceStatus,
    HardwareTelemetryPacket,
    MPU6050Sample,
    SignalQualityStatus,
)
from backend.services.firebase_sync import firebase_service
from backend.signal.beat_detection import detect_r_peaks_pan_tompkins, segment_beats_and_hrv
from backend.signal.fall_detection import fall_manager
from backend.signal.features import extract_ecg_features
from backend.signal.preprocessing import preprocess_ecg
from backend.signal.quality import assess_signal_quality
from backend.ml.model import screen_rhythm


class _DeviceSession:
    def __init__(self, device_id: str, sampling_rate_hz: float = 250.0, owner_uid: Optional[str] = None):
        self.device_id = device_id
        self.owner_uid: Optional[str] = owner_uid
        self.sampling_rate_hz = sampling_rate_hz
        self.effective_sample_rate_hz: Optional[float] = None
        self.transport: str = "DISCONNECTED"
        self.data_source: DataSourceType = DataSourceType.DISCONNECTED
        self.started_at: Optional[datetime] = None
        self.last_packet_at: Optional[datetime] = None
        self.last_seq: Optional[int] = None
        self.packets_received: int = 0
        self.missing_packets_count: int = 0
        self.lead_off: Optional[bool] = None
        self.battery_pct: Optional[float] = None
        self.rssi_dbm: Optional[int] = None

        # Up to 30 seconds of raw ECG at 250Hz = 7500 samples
        self.ecg_buffer: Deque[float] = deque(maxlen=7500)
        # Incremental queue of newly arrived samples for live SSE consumers
        self.stream_events: Deque[Dict[str, Any]] = deque(maxlen=200)
        self.stream_seq_counter: int = 0

        # Sliding window for effective sample rate calculation
        self.arrival_stats: Deque[tuple[float, int]] = deque(maxlen=40)

        # Latest computed physiological metrics (None when unavailable)
        self.latest_metrics: Dict[str, Any] = {}
        self.last_user_token: Optional[str] = None
        self.last_firebase_push_ts: float = 0.0
        self.last_analysis_ts: float = 0.0


class HardwareTelemetryManager:
    def __init__(self):
        self._lock = threading.Lock()
        self._sessions: Dict[str, _DeviceSession] = {}
        self._device_owners: Dict[str, str] = {}

    def _get_or_create_session(self, device_id: str, sampling_rate_hz: float = 250.0) -> _DeviceSession:
        if device_id not in self._sessions:
            self._sessions[device_id] = _DeviceSession(
                device_id,
                sampling_rate_hz,
                owner_uid=self._device_owners.get(device_id),
            )
        return self._sessions[device_id]

    def claim_device(self, device_id: str, uid: str, user_token: Optional[str] = None) -> bool:
        """Associates a hardware device ID with an authenticated Firebase UID."""
        with self._lock:
            existing_owner = self._device_owners.get(device_id)
            if existing_owner and existing_owner != uid:
                return False
            self._device_owners[device_id] = uid
            if device_id in self._sessions:
                self._sessions[device_id].owner_uid = uid
                if user_token:
                    self._sessions[device_id].last_user_token = user_token
            else:
                sess = self._get_or_create_session(device_id)
                sess.owner_uid = uid
                sess.last_user_token = user_token
        firebase_service.register_user_device(uid, device_id, user_token=user_token)
        return True

    def get_device_owner(self, device_id: str) -> Optional[str]:
        with self._lock:
            return self._device_owners.get(device_id)

    def ingest_packet(
        self,
        packet: HardwareTelemetryPacket,
        owner_uid: Optional[str] = None,
        user_token: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Ingests a real hardware telemetry packet from ESP32-C3 (Wi-Fi or BLE relay).
        Detects missing sequence numbers, updates rolling ECG buffer, processes MPU6050
        motion samples, computes real BPM & SQI, and syncs live telemetry to Firebase.
        """
        now_dt = datetime.now(timezone.utc)
        now_mono = time.monotonic()

        with self._lock:
            sess = self._get_or_create_session(packet.device_id, packet.sampling_rate_hz)
            if owner_uid:
                self._device_owners.setdefault(packet.device_id, owner_uid)
                if not sess.owner_uid:
                    sess.owner_uid = owner_uid
            if user_token:
                sess.last_user_token = user_token
            resolved_uid = owner_uid or sess.owner_uid or self._device_owners.get(packet.device_id)
            effective_token = user_token or sess.last_user_token
            if sess.started_at is None:
                sess.started_at = now_dt
            sess.last_packet_at = now_dt
            sess.sampling_rate_hz = packet.sampling_rate_hz
            sess.transport = packet.transport.upper()
            if sess.transport == "BLE":
                sess.data_source = DataSourceType.LIVE_BLE
            elif sess.transport == "FIREBASE":
                sess.data_source = DataSourceType.FIREBASE_CLOUD
            else:
                sess.data_source = DataSourceType.LIVE_WIFI

            sess.lead_off = packet.lead_off
            if packet.battery_pct is not None:
                sess.battery_pct = packet.battery_pct
            if packet.rssi_dbm is not None:
                sess.rssi_dbm = packet.rssi_dbm

            # Sequence gap / missing packet tracking
            gap = 0
            if packet.seq is not None:
                if sess.last_seq is not None and packet.seq > sess.last_seq + 1:
                    gap = packet.seq - sess.last_seq - 1
                    sess.missing_packets_count += gap
                    # Insert NaNs proportional to lost packets (capped at 2s) so SQI reflects loss
                    nan_count = min(int(packet.sampling_rate_hz * 2), gap * max(1, len(packet.ecg_samples)))
                    for _ in range(nan_count):
                        sess.ecg_buffer.append(float("nan"))
                sess.last_seq = packet.seq
            sess.packets_received += 1

            # Append incoming ECG samples
            if packet.ecg_samples:
                for val in packet.ecg_samples:
                    sess.ecg_buffer.append(float(val))

                sess.arrival_stats.append((now_mono, len(packet.ecg_samples)))
                if len(sess.arrival_stats) >= 2:
                    dt_span = sess.arrival_stats[-1][0] - sess.arrival_stats[0][0]
                    if dt_span > 0.2:
                        total_pts = sum(c for _, c in list(sess.arrival_stats)[1:])
                        sess.effective_sample_rate_hz = round(total_pts / dt_span, 1)

            elapsed_sec = round((now_dt - sess.started_at).total_seconds(), 1) if sess.started_at else 0.0

        # Process MPU6050 fall detection outside lock
        active_fall = fall_manager.process_samples(
            packet.device_id,
            packet.mpu6050,
            now=now_dt,
            owner_uid=resolved_uid,
            user_token=effective_token,
        )
        motion_info = fall_manager.get_motion_telemetry(packet.device_id)

        # Compute real-time ECG metrics on buffered signal (throttled to ~4Hz or first time >=2s)
        metrics = self._compute_live_metrics(packet.device_id, now_mono, elapsed_sec, active_fall, motion_info)

        with self._lock:
            sess = self._sessions[packet.device_id]
            sess.latest_metrics = metrics
            sess.stream_seq_counter += 1
            frame = {
                "seq_id": sess.stream_seq_counter,
                "samples": [round(float(v), 4) for v in packet.ecg_samples],
                "sampling_rate": packet.sampling_rate_hz,
                "elapsed_seconds": elapsed_sec,
                **metrics,
            }
            sess.stream_events.append(frame)

            should_push_firebase = (now_mono - sess.last_firebase_push_ts) >= 1.0
            if should_push_firebase:
                sess.last_firebase_push_ts = now_mono

        if should_push_firebase and firebase_service.is_configured and resolved_uid:
            ecg_payload = {
                "transport": sess.transport,
                "data_source": sess.data_source.value,
                "sampling_rate_hz": packet.sampling_rate_hz,
                "lead_off": packet.lead_off,
                "ecg_tail": [round(float(v), 4) for v in packet.ecg_samples[-50:]],
            }
            vitals_payload = {
                "bpm": metrics.get("bpm"),
                "sqi_score": metrics.get("sqi_score"),
                "sqi_status": metrics.get("sqi_status"),
                "screening_category": metrics.get("screening_category"),
                "screening_code": metrics.get("screening_code"),
                "battery_pct": packet.battery_pct,
                "rssi_dbm": packet.rssi_dbm,
            }
            motion_payload = {
                "accel_magnitude_g": motion_info.get("accel_magnitude_g"),
                "gyro_magnitude_dps": motion_info.get("gyro_magnitude_dps"),
                "motion_state": motion_info.get("motion_state"),
            }
            firebase_service.push_live_telemetry(
                resolved_uid,
                packet.device_id,
                ecg_payload,
                vitals_payload,
                motion_payload,
                user_token=effective_token,
            )
            firebase_service.push_health_snapshot(
                resolved_uid,
                ecg_payload=ecg_payload,
                bpm_payload={
                    "device_id": packet.device_id,
                    "bpm": metrics.get("bpm"),
                    "sqi_status": metrics.get("sqi_status"),
                    "lead_off": packet.lead_off,
                },
                motion_payload={"device_id": packet.device_id, **motion_payload},
                user_token=effective_token,
            )

        return frame

    def _compute_live_metrics(
        self,
        device_id: str,
        now_mono: float,
        elapsed_sec: float,
        active_fall: Optional[FallEvent],
        motion_info: Dict[str, Any],
    ) -> Dict[str, Any]:
        with self._lock:
            sess = self._sessions[device_id]
            fs = sess.sampling_rate_hz
            lead_off = bool(sess.lead_off)
            # Recompute full DSP at most every 0.25s to keep 250Hz ingestion lightweight
            if sess.latest_metrics and (now_mono - sess.last_analysis_ts) < 0.25 and not lead_off:
                cached = dict(sess.latest_metrics)
                cached["active_fall_event"] = active_fall.model_dump(mode="json") if active_fall else None
                cached["accel_magnitude_g"] = motion_info.get("accel_magnitude_g")
                cached["gyro_magnitude_dps"] = motion_info.get("gyro_magnitude_dps")
                cached["motion_state"] = motion_info.get("motion_state")
                return cached

            sess.last_analysis_ts = now_mono
            window_samples = int(fs * 6)
            buf = list(sess.ecg_buffer)[-window_samples:]
            data_source = sess.data_source.value
            packets_received = sess.packets_received
            missing_packets = sess.missing_packets_count
            effective_fs = sess.effective_sample_rate_hz
            battery_pct = sess.battery_pct
            rssi_dbm = sess.rssi_dbm

        # Default strictly unavailable values (never fake 72 BPM or 96 SQI)
        result: Dict[str, Any] = {
            "device_id": device_id,
            "data_source": data_source,
            "connection_status": "CONNECTED",
            "bpm": None,
            "sqi_score": None,
            "sqi_status": "UNAVAILABLE",
            "lead_off": lead_off,
            "battery_pct": battery_pct,
            "rssi_dbm": rssi_dbm,
            "packets_received": packets_received,
            "missing_packets_count": missing_packets,
            "effective_sample_rate_hz": effective_fs,
            "screening_category": "Acquiring ECG baseline — awaiting >= 2s of signal",
            "screening_code": "ACQUIRING",
            "why_generated": "Collecting real-time samples from ESP32-C3 AD8232 sensor before running Pan-Tompkins QRS analysis.",
            "processing_pipeline": "AD8232 -> Butterworth (0.5-40Hz) -> Pan-Tompkins QRS -> CardioSense-Net v2.4",
            "model_version": "CardioSense-Net v2.4 (Calibrated Ensemble)",
            "algorithm_used": "Pan-Tompkins QRS Wavelet + Welch Spectral SQI",
            "analysed_window": {
                "start_sec": max(0.0, round(elapsed_sec - min(6.0, len(buf) / fs), 1)),
                "end_sec": elapsed_sec,
                "duration_sec": round(len(buf) / fs, 1),
            },
            "signal_characteristics": {
                "mean_rr_ms": None,
                "rmssd_ms": None,
                "qrs_duration_ms": None,
                "p_wave_present": None,
                "resting_rate_bpm": None,
            },
            "event_flag": None,
            "is_simulated": False,
            "accel_magnitude_g": motion_info.get("accel_magnitude_g"),
            "gyro_magnitude_dps": motion_info.get("gyro_magnitude_dps"),
            "motion_state": motion_info.get("motion_state"),
            "active_fall_event": active_fall.model_dump(mode="json") if active_fall else None,
        }

        if lead_off:
            result["connection_status"] = "LEAD_OFF"
            result["sqi_score"] = 0.0
            result["sqi_status"] = "INSUFFICIENT"
            result["screening_code"] = "INSUFFICIENT"
            result["screening_category"] = "AD8232 Electrode Lead-Off Detected — Check Chest Contact"
            result["why_generated"] = (
                "Hardware LO+/LO- comparator reported detached or loose ECG electrode. "
                "Heart rate and rhythm screening withheld to prevent false readings."
            )
            return result

        if len(buf) < int(fs * 2):
            return result

        arr = np.array(buf, dtype=float)
        qual = assess_signal_quality(arr, fs)
        result["sqi_score"] = qual.overall_sqi
        result["sqi_status"] = qual.status.value

        if qual.status == SignalQualityStatus.INSUFFICIENT or not qual.is_reliable_for_ai:
            result["connection_status"] = "CONNECTED"
            result["screening_code"] = "INSUFFICIENT"
            result["screening_category"] = "Insufficient signal quality — screening withheld"
            result["why_generated"] = qual.explanation
            return result

        filtered = preprocess_ecg(arr, fs)
        peaks, _ = detect_r_peaks_pan_tompkins(filtered, fs)
        if len(peaks) < 2:
            result["screening_code"] = "ACQUIRING"
            result["screening_category"] = "Insufficient QRS complexes detected in current window"
            result["why_generated"] = (
                f"Only {len(peaks)} R-peak(s) detected in {len(buf)/fs:.1f}s window. "
                "Check electrode placement or wait for additional beats."
            )
            return result

        beats = segment_beats_and_hrv(filtered, peaks, fs)
        features = extract_ecg_features(filtered, beats, fs)
        prediction = screen_rhythm(qual, features, beats)

        bpm_val = round(beats.mean_hr_bpm) if beats.mean_hr_bpm > 0 else None
        result["bpm"] = bpm_val
        result["signal_characteristics"] = {
            "mean_rr_ms": round(features.mean_rr_ms, 1) if features.mean_rr_ms > 0 else None,
            "rmssd_ms": round(features.rmssd_ms, 1),
            "qrs_duration_ms": round(features.qrs_width_mean_ms, 1),
            "p_wave_present": prediction.category.value != "ATRIAL_FIBRIL",
            "resting_rate_bpm": bpm_val,
        }

        if prediction.category.value == "NORMAL_SINUS_RHYTHM":
            result["screening_code"] = "NORMAL"
            result["screening_category"] = "Normal-like sinus rhythm pattern observed (Screening Only)"
        else:
            result["screening_code"] = "POSSIBLE_IRREGULAR"
            result["screening_category"] = f"{prediction.display_name} — clinical review recommended"

        result["why_generated"] = " ".join(prediction.clinical_evidence[:2]) if prediction.clinical_evidence else qual.explanation

        if beats.r_peaks and beats.r_peaks[-1].is_ectopic:
            result["event_flag"] = {
                "type": "ECTOPIC_BEAT",
                "message": "Possible premature beat (irregular RR interval) detected in live hardware stream",
                "timestamp_sec": elapsed_sec,
                "rr_interval_ms": beats.r_peaks[-1].rr_interval_ms,
            }

        return result

    def poll_firebase_if_available(
        self,
        device_id: str,
        uid: Optional[str] = None,
        user_token: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        """
        Reads users/{uid}/live node from Firebase RTDB when fresh (supports direct ESP32->Firebase mode).
        """
        target_uid = uid or self.get_device_owner(device_id)
        if not firebase_service.is_configured or not target_uid:
            return None
        live = firebase_service.fetch_live_telemetry(target_uid, user_token=user_token)
        if not live or not isinstance(live, dict):
            return None

        ecg_node = live.get("ecg") if isinstance(live.get("ecg"), dict) else live
        vitals_node = live.get("vitals") if isinstance(live.get("vitals"), dict) else live

        updated_val = ecg_node.get("updated_at") or live.get("updated_at")
        if updated_val is not None:
            try:
                if isinstance(updated_val, (int, float)):
                    updated_dt = datetime.fromtimestamp(float(updated_val) / 1000.0, tz=timezone.utc)
                else:
                    updated_dt = datetime.fromisoformat(str(updated_val).replace("Z", "+00:00"))
                age = (datetime.now(timezone.utc) - updated_dt).total_seconds()
                if age > get_settings().hardware_timeout_seconds * 2:
                    return None
            except Exception:
                return None

        # Only feed direct Firebase samples if they didn't originate from this backend recently
        with self._lock:
            sess = self._sessions.get(device_id)
            if sess and sess.last_packet_at:
                local_age = (datetime.now(timezone.utc) - sess.last_packet_at).total_seconds()
                if local_age <= get_settings().hardware_timeout_seconds:
                    return None

        ecg_tail = ecg_node.get("ecg_tail") or ecg_node.get("ecg_samples") or []
        if isinstance(ecg_tail, list) and ecg_tail:
            packet = HardwareTelemetryPacket(
                device_id=device_id,
                transport="FIREBASE",
                seq=ecg_node.get("seq"),
                sampling_rate_hz=float(ecg_node.get("sampling_rate_hz", 250.0)),
                ecg_samples=[float(x) for x in ecg_tail],
                lead_off=bool(ecg_node.get("lead_off", False)),
                battery_pct=vitals_node.get("battery_pct"),
                rssi_dbm=vitals_node.get("rssi_dbm"),
            )
            return self.ingest_packet(packet, owner_uid=target_uid, user_token=user_token)
        return None

    def get_device_status(
        self,
        device_id: Optional[str] = None,
        user_token: Optional[str] = None,
    ) -> HardwareDeviceStatus:
        settings = get_settings()
        target_id = device_id or settings.default_device_id
        now_dt = datetime.now(timezone.utc)

        active_fall = fall_manager.get_active_fall(target_id, now=now_dt, user_token=user_token)
        motion_info = fall_manager.get_motion_telemetry(target_id)

        with self._lock:
            sess = self._sessions.get(target_id)
            owner_uid = self._device_owners.get(target_id)
            if not sess or sess.last_packet_at is None:
                return HardwareDeviceStatus(
                    device_id=target_id,
                    owner_uid=owner_uid,
                    connected=False,
                    connection_status="DISCONNECTED",
                    data_source=DataSourceType.DISCONNECTED,
                    motion_state=str(motion_info.get("motion_state", "Unavailable")),
                    accel_magnitude_g=motion_info.get("accel_magnitude_g"),  # type: ignore[arg-type]
                    gyro_magnitude_dps=motion_info.get("gyro_magnitude_dps"),  # type: ignore[arg-type]
                    active_fall_event=active_fall,
                )

            age = (now_dt - sess.last_packet_at).total_seconds()
            is_alive = age <= settings.hardware_timeout_seconds
            total_expected = sess.packets_received + sess.missing_packets_count
            loss_pct = round((sess.missing_packets_count / total_expected) * 100.0, 2) if total_expected > 0 else 0.0

            if not is_alive:
                conn_status = "DISCONNECTED"
                source = DataSourceType.DISCONNECTED
            elif sess.lead_off:
                conn_status = "LEAD_OFF"
                source = sess.data_source
            else:
                conn_status = "CONNECTED"
                source = sess.data_source

            return HardwareDeviceStatus(
                device_id=target_id,
                owner_uid=sess.owner_uid or owner_uid,
                connected=is_alive,
                connection_status=conn_status,
                data_source=source,
                transport=sess.transport if is_alive else None,
                sampling_rate_hz=sess.sampling_rate_hz if is_alive else None,
                effective_sample_rate_hz=sess.effective_sample_rate_hz if is_alive else None,
                last_packet_at=sess.last_packet_at,
                packets_received=sess.packets_received,
                missing_packets_count=sess.missing_packets_count,
                packet_loss_percent=loss_pct,
                lead_off=sess.lead_off if is_alive else None,
                battery_pct=sess.battery_pct if is_alive else None,
                rssi_dbm=sess.rssi_dbm if is_alive else None,
                accel_magnitude_g=motion_info.get("accel_magnitude_g") if is_alive else None,  # type: ignore[arg-type]
                gyro_magnitude_dps=motion_info.get("gyro_magnitude_dps") if is_alive else None,  # type: ignore[arg-type]
                motion_state=str(motion_info.get("motion_state", "Unavailable")) if is_alive else "Unavailable",
                active_fall_event=active_fall,
            )

    def get_buffered_signal(self, device_id: str) -> Optional[tuple[np.ndarray, float, str]]:
        with self._lock:
            sess = self._sessions.get(device_id)
            if not sess or len(sess.ecg_buffer) == 0:
                return None
            return np.array(list(sess.ecg_buffer), dtype=float), sess.sampling_rate_hz, sess.data_source.value

    def get_new_stream_frames(self, device_id: str, after_seq_id: int) -> List[Dict[str, Any]]:
        with self._lock:
            sess = self._sessions.get(device_id)
            if not sess:
                return []
            return [f for f in sess.stream_events if f["seq_id"] > after_seq_id]

    def get_latest_seq_id(self, device_id: str) -> int:
        with self._lock:
            sess = self._sessions.get(device_id)
            return sess.stream_seq_counter if sess else 0

    def reset_device_buffer(self, device_id: str) -> None:
        with self._lock:
            sess = self._sessions.get(device_id)
            if sess:
                sess.ecg_buffer.clear()
                sess.stream_events.clear()
                sess.latest_metrics = {}
                sess.started_at = datetime.now(timezone.utc)


hardware_manager = HardwareTelemetryManager()
