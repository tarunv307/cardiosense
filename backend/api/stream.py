from __future__ import annotations

"""
Real-Time Continuous ECG Streaming Endpoint using Server-Sent Events (SSE).
Protected by Firebase Google Authentication and UID device ownership.
"""

import asyncio
import json
import time
from typing import Optional

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse

from backend.core.auth import AuthenticatedUser, get_stream_user
from backend.core.config import get_settings
from backend.data.sample_generator import generate_scenario_recordings
from backend.services.hardware_manager import hardware_manager
from backend.signal.beat_detection import detect_r_peaks_pan_tompkins, segment_beats_and_hrv
from backend.signal.features import extract_ecg_features
from backend.signal.preprocessing import preprocess_ecg
from backend.signal.quality import assess_signal_quality

stream_router = APIRouter(prefix="/api/stream")


async def hardware_ecg_event_generator(
    device_id: str,
    uid: str,
    user_token: Optional[str] = None,
):
    """
    Streams real incoming hardware packets from ESP32-C3 (Wi-Fi / BLE / Firebase) over SSE.
    When hardware is disconnected or missing packets occur, emits explicit Unavailable/Disconnected
    status frames instead of synthesizing fake heartbeats.
    """
    last_seq_id = hardware_manager.get_latest_seq_id(device_id)
    status = hardware_manager.get_device_status(device_id, user_token=user_token)

    yield f"event: handshake\ndata: {json.dumps({'status': status.connection_status, 'data_source': status.data_source.value, 'device_id': device_id, 'owner_uid': uid, 'sampling_rate': status.sampling_rate_hz, 'model_version': 'CardioSense-Net v2.4', 'is_simulated': False})}\n\n"

    last_firebase_poll = 0.0
    last_heartbeat = 0.0

    try:
        while True:
            now = time.monotonic()

            if (now - last_firebase_poll) >= 0.5:
                last_firebase_poll = now
                hardware_manager.poll_firebase_if_available(device_id, uid=uid, user_token=user_token)

            new_frames = hardware_manager.get_new_stream_frames(device_id, last_seq_id)
            if new_frames:
                for frame in new_frames:
                    last_seq_id = frame["seq_id"]
                    yield f"data: {json.dumps(frame)}\n\n"
                last_heartbeat = now
            elif (now - last_heartbeat) >= 0.5:
                last_heartbeat = now
                status = hardware_manager.get_device_status(device_id, user_token=user_token)
                heartbeat = {
                    "samples": [],
                    "device_id": device_id,
                    "sampling_rate": status.sampling_rate_hz,
                    "elapsed_seconds": 0.0,
                    "connection_status": status.connection_status,
                    "data_source": status.data_source.value,
                    "bpm": None,
                    "sqi_score": None,
                    "sqi_status": "UNAVAILABLE",
                    "lead_off": status.lead_off,
                    "battery_pct": status.battery_pct,
                    "rssi_dbm": status.rssi_dbm,
                    "packets_received": status.packets_received,
                    "missing_packets_count": status.missing_packets_count,
                    "effective_sample_rate_hz": status.effective_sample_rate_hz,
                    "accel_magnitude_g": status.accel_magnitude_g,
                    "gyro_magnitude_dps": status.gyro_magnitude_dps,
                    "motion_state": status.motion_state,
                    "active_fall_event": status.active_fall_event.model_dump(mode="json")
                    if status.active_fall_event
                    else None,
                    "screening_category": (
                        "Hardware disconnected — awaiting ESP32-C3 sensor stream"
                        if not status.connected
                        else "Connected — awaiting next telemetry packet"
                    ),
                    "screening_code": "DISCONNECTED" if not status.connected else "ACQUIRING",
                    "why_generated": (
                        "No live telemetry packets received from ESP32-C3 within timeout window. "
                        "Real-time metrics marked Unavailable."
                        if not status.connected
                        else "Awaiting incoming ECG samples."
                    ),
                    "signal_characteristics": {
                        "mean_rr_ms": None,
                        "rmssd_ms": None,
                        "qrs_duration_ms": None,
                        "p_wave_present": None,
                        "resting_rate_bpm": None,
                    },
                    "is_simulated": False,
                }
                yield f"data: {json.dumps(heartbeat)}\n\n"

            await asyncio.sleep(0.04)
    except asyncio.CancelledError:
        pass


async def demo_ecg_event_generator(scenario_key: str = "rec_normal_01"):
    """Strictly gated simulation generator — ONLY reachable when ENABLE_DEMO_MODE=true."""
    scenarios = generate_scenario_recordings()
    rec = scenarios.get(scenario_key, scenarios["rec_normal_01"])
    full_signal = np.array(rec["signal"], dtype=float)
    fs = float(rec["sampling_rate_hz"])
    total_samples = len(full_signal)

    yield f"event: handshake\ndata: {json.dumps({'status': 'CONNECTED', 'data_source': 'DEMO_SIMULATED', 'sampling_rate': fs, 'scenario': rec['name'], 'model_version': 'CardioSense-Net v2.4', 'is_simulated': True})}\n\n"

    packet_size = 10
    tick_delay = 0.040
    sample_cursor = 0
    start_time = time.time()
    rolling_buffer = []

    try:
        while True:
            end_cursor = sample_cursor + packet_size
            if end_cursor <= total_samples:
                chunk = full_signal[sample_cursor:end_cursor].tolist()
            else:
                remainder = total_samples - sample_cursor
                chunk = full_signal[sample_cursor:total_samples].tolist() + full_signal[0 : packet_size - remainder].tolist()

            sample_cursor = (sample_cursor + packet_size) % total_samples
            rolling_buffer.extend(chunk)
            if len(rolling_buffer) > int(fs * 6):
                rolling_buffer = rolling_buffer[-int(fs * 6):]

            elapsed = round(time.time() - start_time, 1)
            window_duration = min(4.0, elapsed)
            window_start = max(0.0, round(elapsed - window_duration, 1))

            bpm = None
            sqi_score = None
            sqi_status = "UNAVAILABLE"
            rmssd_val = None
            mean_rr_val = None
            qrs_duration_ms = None
            p_wave_detected = None
            event_flag = None
            screening_category = "Acquiring initial ECG window..."
            screening_code = "ACQUIRING"
            why_generated = "Buffering signal samples for Welch SQI & Pan-Tompkins analysis."

            recent_arr = np.array(rolling_buffer, dtype=float)
            if len(recent_arr) >= int(fs * 2):
                qual = assess_signal_quality(recent_arr, fs)
                sqi_score = qual.overall_sqi
                sqi_status = qual.status.value

                if qual.status.value == "INSUFFICIENT":
                    screening_category = "Insufficient signal quality — screening withheld"
                    screening_code = "INSUFFICIENT"
                    why_generated = qual.explanation
                else:
                    filtered = preprocess_ecg(recent_arr, fs)
                    peaks, _ = detect_r_peaks_pan_tompkins(filtered, fs)
                    if len(peaks) >= 2:
                        beats = segment_beats_and_hrv(filtered, peaks, fs)
                        features = extract_ecg_features(filtered, beats, fs)
                        bpm = round(beats.mean_hr_bpm) if beats.mean_hr_bpm > 0 else None
                        rmssd_val = round(features.rmssd_ms, 1)
                        mean_rr_val = round(features.mean_rr_ms, 1)
                        qrs_duration_ms = round(features.qrs_width_mean_ms, 1)
                        p_wave_detected = scenario_key != "rec_afib_02"
                        if beats.r_peaks and beats.r_peaks[-1].is_ectopic:
                            event_flag = {
                                "type": "ECTOPIC_BEAT",
                                "message": "Possible premature beat detected (Simulated Demo)",
                                "timestamp_sec": elapsed,
                                "rr_interval_ms": beats.r_peaks[-1].rr_interval_ms,
                            }
                        if scenario_key in ("rec_afib_02", "rec_pvc_05") or event_flag is not None:
                            screening_category = "Possible irregular rhythm pattern observed (Demo)"
                            screening_code = "POSSIBLE_IRREGULAR"
                            why_generated = f"RMSSD {rmssd_val} ms, mean RR {mean_rr_val} ms."
                        else:
                            screening_category = "Normal-like sinus rhythm pattern observed (Demo)"
                            screening_code = "NORMAL"
                            why_generated = f"Regular intervals (mean RR {mean_rr_val} ms, {bpm} BPM)."

            payload = {
                "samples": [round(v, 3) for v in chunk],
                "sampling_rate": fs,
                "elapsed_seconds": elapsed,
                "analysed_window": {
                    "start_sec": window_start,
                    "end_sec": elapsed,
                    "duration_sec": window_duration,
                },
                "processing_pipeline": "3rd-Order Butterworth (0.5-40Hz) -> Pan-Tompkins QRS -> CardioSense-Net v2.4",
                "model_version": "CardioSense-Net v2.4 (Calibrated Ensemble)",
                "algorithm_used": "Pan-Tompkins QRS Wavelet + Welch SQI",
                "bpm": bpm if sqi_status != "INSUFFICIENT" else None,
                "sqi_score": sqi_score,
                "sqi_status": sqi_status,
                "connection_status": "CONNECTED" if sqi_status != "INSUFFICIENT" else "LEAD_CHECK_NEEDED",
                "data_source": "DEMO_SIMULATED",
                "screening_category": screening_category,
                "screening_code": screening_code,
                "why_generated": why_generated,
                "signal_characteristics": {
                    "mean_rr_ms": mean_rr_val,
                    "rmssd_ms": rmssd_val,
                    "qrs_duration_ms": qrs_duration_ms,
                    "p_wave_present": p_wave_detected,
                    "resting_rate_bpm": bpm if sqi_status != "INSUFFICIENT" else None,
                },
                "event_flag": event_flag,
                "is_simulated": True,
                "mode": "demo",
            }
            yield f"data: {json.dumps(payload)}\n\n"
            await asyncio.sleep(tick_delay)
    except asyncio.CancelledError:
        pass


@stream_router.get("/live-ecg")
async def stream_live_ecg(
    mode: str = Query("live", description="Stream mode: 'live' (real ESP32-C3 hardware) or 'demo' (if enabled)"),
    device_id: Optional[str] = Query(None, description="Hardware device ID (defaults to DEFAULT_DEVICE_ID)"),
    scenario: str = Query("rec_normal_01", description="Demo scenario key when ENABLE_DEMO_MODE=true"),
    user: AuthenticatedUser = Depends(get_stream_user),
):
    """
    Streams real-time ESP32-C3 ECG telemetry over Server-Sent Events (SSE).
    Requires verified Firebase authentication when AUTH_REQUIRED=true.
    """
    settings = get_settings()
    if mode == "demo":
        if not settings.enable_demo_mode:
            raise HTTPException(
                status_code=403,
                detail="Simulated demo streaming is disabled in production (ENABLE_DEMO_MODE=false). Connect real hardware.",
            )
        generator = demo_ecg_event_generator(scenario_key=scenario)
    else:
        target_device = device_id or settings.default_device_id
        owner = hardware_manager.get_device_owner(target_device)
        if owner and owner != user.uid:
            raise HTTPException(status_code=403, detail="Device belongs to another authenticated user.")
        if not owner:
            hardware_manager.claim_device(target_device, user.uid, user_token=user.id_token)
        generator = hardware_ecg_event_generator(
            device_id=target_device,
            uid=user.uid,
            user_token=user.id_token,
        )

    return StreamingResponse(
        generator,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
