from __future__ import annotations

"""
Hardware Telemetry, WebSocket Ingestion, Fall Detection, Auth & Firebase Sync API Routes.
"""

import json
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

from backend.core.auth import (
    AuthenticatedUser,
    get_current_user,
    verify_hardware_ingest_auth,
)
from backend.core.config import get_settings
from backend.core.schemas import (
    CompleteAnalysisResult,
    FallEvent,
    FirebaseSyncStatus,
    HardwareDeviceStatus,
    HardwareTelemetryPacket,
)
from backend.database.store import store
from backend.services.firebase_sync import firebase_service
from backend.services.hardware_manager import hardware_manager
from backend.signal.fall_detection import fall_manager

hardware_router = APIRouter(prefix="/api")


class SaveSessionRequest(BaseModel):
    device_id: Optional[str] = None
    name: Optional[str] = None


class ClaimDeviceRequest(BaseModel):
    device_id: str


@hardware_router.get("/system/config")
def get_system_config():
    """Returns safe public runtime configuration flags for the frontend."""
    settings = get_settings()
    return {
        "enable_demo_mode": settings.enable_demo_mode,
        "auth_required": settings.auth_required,
        "default_device_id": settings.default_device_id,
        "default_sampling_rate_hz": settings.default_sampling_rate_hz,
        "fall_confirmation_timeout_seconds": settings.fall_confirmation_timeout_seconds,
        "firebase_configured": firebase_service.is_configured,
        "firebase_project_id": settings.firebase_project_id,
        "firebase_database_url": settings.firebase_database_url,
        "project_id_mismatch_warning": settings.project_id_mismatch_warning,
    }


@hardware_router.get("/auth/me")
def get_authenticated_profile(user: AuthenticatedUser = Depends(get_current_user)):
    """
    Verifies Firebase session, syncs user profile to users/{uid}/profile,
    and hydrates user's persisted Firebase sessions into memory.
    """
    if user.uid != "local-bench-user":
        firebase_service.save_user_profile(
            uid=user.uid,
            email=user.email,
            name=user.name,
            picture=user.picture,
            user_token=user.id_token,
        )
        hydrated = store.hydrate_from_firebase(user.uid, user_token=user.id_token)
    else:
        hydrated = 0

    return {
        "uid": user.uid,
        "email": user.email,
        "name": user.name,
        "picture": user.picture,
        "email_verified": user.email_verified,
        "hydrated_sessions": hydrated,
    }


@hardware_router.post("/devices/claim")
def claim_device(
    payload: ClaimDeviceRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Associates a hardware ESP32-C3 device ID with the authenticated Firebase UID."""
    ok = hardware_manager.claim_device(payload.device_id, user.uid, user_token=user.id_token)
    if not ok:
        raise HTTPException(
            status_code=403,
            detail=f"Device '{payload.device_id}' is currently claimed by another user.",
        )
    return {"status": "claimed", "device_id": payload.device_id, "owner_uid": user.uid}


@hardware_router.post("/hardware/telemetry")
def ingest_hardware_telemetry(
    packet: HardwareTelemetryPacket,
    user: Optional[AuthenticatedUser] = Depends(verify_hardware_ingest_auth),
):
    """
    Receives real-time ECG (AD8232) and IMU (MPU6050) telemetry packets from
    ESP32-C3 over Wi-Fi HTTP POST or forwarded from Frontend Web Bluetooth (BLE).
    """
    settings = get_settings()
    existing_owner = hardware_manager.get_device_owner(packet.device_id)
    if user is not None:
        if existing_owner and existing_owner != user.uid:
            raise HTTPException(
                status_code=403,
                detail=f"Device '{packet.device_id}' belongs to another authenticated user.",
            )
        owner_uid = user.uid
    else:
        owner_uid = existing_owner
        if settings.auth_required and not settings.hardware_ingest_key and not owner_uid:
            raise HTTPException(
                status_code=401,
                detail="Hardware ingestion requires Firebase Bearer authentication, X-Device-Key, or prior authenticated device claim.",
            )

    user_token = user.id_token if user else None
    frame = hardware_manager.ingest_packet(packet, owner_uid=owner_uid, user_token=user_token)
    return {
        "status": "accepted",
        "device_id": packet.device_id,
        "seq_id": frame["seq_id"],
        "bpm": frame.get("bpm"),
        "sqi_score": frame.get("sqi_score"),
        "sqi_status": frame.get("sqi_status"),
        "connection_status": frame.get("connection_status"),
        "active_fall_event": frame.get("active_fall_event"),
    }


@hardware_router.websocket("/hardware/ws/{device_id}")
async def hardware_websocket(
    websocket: WebSocket,
    device_id: str,
    key: Optional[str] = Query(None),
):
    """Low-latency WebSocket endpoint for ESP32-C3 Wi-Fi continuous telemetry."""
    settings = get_settings()
    if settings.hardware_ingest_key and key != settings.hardware_ingest_key:
        await websocket.close(code=1008)
        return
    owner_uid = hardware_manager.get_device_owner(device_id)
    if settings.auth_required and not settings.hardware_ingest_key and not owner_uid:
        await websocket.close(code=1008)
        return

    await websocket.accept()
    try:
        while True:
            raw = await websocket.receive_text()
            data = json.loads(raw)
            data.setdefault("device_id", device_id)
            data.setdefault("transport", "WIFI")
            packet = HardwareTelemetryPacket(**data)
            owner_uid = hardware_manager.get_device_owner(packet.device_id)
            frame = hardware_manager.ingest_packet(packet, owner_uid=owner_uid)
            await websocket.send_json({
                "ack_seq": packet.seq,
                "bpm": frame.get("bpm"),
                "sqi_score": frame.get("sqi_score"),
                "active_fall_event": frame.get("active_fall_event"),
            })
    except WebSocketDisconnect:
        pass
    except Exception:
        await websocket.close(code=1003)


@hardware_router.get("/hardware/status", response_model=HardwareDeviceStatus)
def get_hardware_status(
    device_id: Optional[str] = Query(None),
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Returns real-time hardware connection, packet loss, IMU, and fall status for the user's device."""
    settings = get_settings()
    target_id = device_id or settings.default_device_id
    owner = hardware_manager.get_device_owner(target_id)
    if owner and owner != user.uid:
        raise HTTPException(status_code=403, detail="Device belongs to another authenticated user.")
    if not owner:
        hardware_manager.claim_device(target_id, user.uid, user_token=user.id_token)

    hardware_manager.poll_firebase_if_available(target_id, uid=user.uid, user_token=user.id_token)
    return hardware_manager.get_device_status(target_id, user_token=user.id_token)


@hardware_router.post("/hardware/session/save", response_model=CompleteAnalysisResult)
def save_hardware_session(
    payload: SaveSessionRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Persists the buffered real hardware ECG recording into History & Firebase users/{uid}/sessions."""
    settings = get_settings()
    device_id = payload.device_id or settings.default_device_id
    owner = hardware_manager.get_device_owner(device_id)
    if owner and owner != user.uid:
        raise HTTPException(status_code=403, detail="Device belongs to another authenticated user.")

    buffered = hardware_manager.get_buffered_signal(device_id)
    if buffered is None:
        raise HTTPException(
            status_code=400,
            detail="No hardware ECG samples buffered. Connect ESP32-C3 and stream at least 2 seconds of data.",
        )

    signal_arr, fs, source = buffered
    if len(signal_arr) < int(fs * 2):
        raise HTTPException(
            status_code=400,
            detail=f"Buffered ECG too short ({len(signal_arr)/fs:.1f}s). Need at least 2.0 seconds.",
        )

    ts_label = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    session_name = payload.name or f"ESP32-C3 Live Session ({ts_label})"
    return store.add_hardware_recording(
        device_id=device_id,
        name=session_name,
        signal_array=signal_arr,
        sampling_rate_hz=fs,
        source=source,
        owner_uid=user.uid,
        user_token=user.id_token,
    )


@hardware_router.post("/hardware/session/reset")
def reset_hardware_session(
    device_id: Optional[str] = Query(None),
    user: AuthenticatedUser = Depends(get_current_user),
):
    settings = get_settings()
    target_id = device_id or settings.default_device_id
    owner = hardware_manager.get_device_owner(target_id)
    if owner and owner != user.uid:
        raise HTTPException(status_code=403, detail="Device belongs to another authenticated user.")
    hardware_manager.reset_device_buffer(target_id)
    return {"status": "reset", "device_id": target_id}


# --- MPU6050 Fall Detection Endpoints ---

@hardware_router.get("/fall/history")
def get_fall_history(
    device_id: Optional[str] = Query(None),
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Returns MPU6050 fall events scoped to the authenticated Firebase user."""
    local_events = [
        e.model_dump(mode="json")
        for e in fall_manager.get_fall_history()
        if (not e.owner_uid or e.owner_uid == user.uid)
    ]
    if device_id:
        local_events = [e for e in local_events if e.get("device_id") == device_id]

    cloud_events = firebase_service.fetch_fall_events(user.uid, user_token=user.id_token)
    if device_id:
        cloud_events = [e for e in cloud_events if e.get("device_id") == device_id]

    seen_ids = {e.get("fall_id") for e in local_events}
    merged = list(local_events)
    for ce in cloud_events:
        if ce.get("fall_id") not in seen_ids:
            merged.append(ce)
    return merged


@hardware_router.post("/fall/{fall_id}/cancel", response_model=FallEvent)
def cancel_fall_alert(
    fall_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Cancels a pending fall detection confirmation countdown."""
    evt = fall_manager.cancel_fall(fall_id, owner_uid=user.uid, user_token=user.id_token)
    if not evt:
        raise HTTPException(status_code=404, detail="Fall event not found")
    return evt


@hardware_router.post("/fall/{fall_id}/confirm", response_model=FallEvent)
def confirm_fall_alert(
    fall_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Immediately confirms fall alert and dispatches emergency notification workflow."""
    evt = fall_manager.confirm_fall(fall_id, owner_uid=user.uid, user_token=user.id_token)
    if not evt:
        raise HTTPException(status_code=404, detail="Fall event not found")
    return evt


@hardware_router.post("/fall/dismiss")
def dismiss_fall_overlay(
    device_id: Optional[str] = Query(None),
    user: AuthenticatedUser = Depends(get_current_user),
):
    settings = get_settings()
    target_id = device_id or settings.default_device_id
    owner = hardware_manager.get_device_owner(target_id)
    if owner and owner != user.uid:
        raise HTTPException(status_code=403, detail="Device belongs to another authenticated user.")
    fall_manager.dismiss_resolved_fall(target_id)
    return {"status": "dismissed", "device_id": target_id}


# --- Firebase Sync & Cloud History Endpoints ---

@hardware_router.get("/firebase/status", response_model=FirebaseSyncStatus)
def get_firebase_status(user: AuthenticatedUser = Depends(get_current_user)):
    return firebase_service.get_status()


@hardware_router.post("/firebase/test", response_model=FirebaseSyncStatus)
def test_firebase_connection(user: AuthenticatedUser = Depends(get_current_user)):
    """Actively verifies Firebase RTDB connection with current credentials."""
    uid = None if user.uid == "local-bench-user" else user.uid
    return firebase_service.test_connection(uid=uid, user_token=user.id_token)


@hardware_router.post("/firebase/sync")
def sync_firebase_now(user: AuthenticatedUser = Depends(get_current_user)):
    """Flushes offline buffered writes and pulls persisted cloud sessions for the user."""
    flushed = firebase_service.flush_offline_queue(user_token=user.id_token)
    hydrated = store.hydrate_from_firebase(user.uid, user_token=user.id_token)
    return {
        "flushed_writes": flushed,
        "hydrated_sessions": hydrated,
        "firebase_status": firebase_service.get_status().model_dump(mode="json"),
    }


@hardware_router.get("/firebase/history")
def get_firebase_history(user: AuthenticatedUser = Depends(get_current_user)):
    """Returns timestamped ECG sessions, fall events & alerts directly from Firebase users/{uid}/*."""
    return {
        "status": firebase_service.get_status().model_dump(mode="json"),
        "sessions": firebase_service.fetch_historical_sessions(user.uid, user_token=user.id_token),
        "fall_events": firebase_service.fetch_fall_events(user.uid, user_token=user.id_token),
        "alerts": firebase_service.fetch_alerts(user.uid, user_token=user.id_token),
    }
