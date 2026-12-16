from __future__ import annotations

"""
Caretaker & SOS Notification REST API Routes (/api/v1/*).
Protected exclusively by verified Firebase Authentication & UID ownership checks.
"""

from typing import List

from fastapi import APIRouter, Depends, HTTPException

from backend.core.auth import AuthenticatedUser, get_current_user
from backend.core.schemas import (
    CaretakerCreateRequest,
    CaretakerListResponse,
    CaretakerRecord,
    CaretakerUpdateRequest,
    CaretakerVerifyRequest,
    SOSCancelRequest,
    SOSEscalateRequest,
    SOSEventRecord,
    SOSTriggerRequest,
)
from backend.services.caretaker_service import caretaker_service
from backend.signal.fall_detection import fall_manager

caretaker_router = APIRouter(prefix="/api/v1")


@caretaker_router.get("/caretakers", response_model=CaretakerListResponse)
def list_caretakers(user: AuthenticatedUser = Depends(get_current_user)):
    """Returns verified/unverified caretakers owned by the authenticated Firebase UID."""
    return caretaker_service.list_caretakers(user.uid, user_token=user.id_token)


@caretaker_router.post("/caretakers", response_model=CaretakerRecord)
def create_caretaker(
    payload: CaretakerCreateRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Adds a caretaker in UNVERIFIED state for the authenticated Firebase UID."""
    try:
        return caretaker_service.create_caretaker(user.uid, payload, user_token=user.id_token)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@caretaker_router.patch("/caretakers/{caretaker_id}", response_model=CaretakerRecord)
def update_caretaker(
    caretaker_id: str,
    payload: CaretakerUpdateRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Edits caretaker details, primary flag, or SOS recipient toggle (verified phones only)."""
    try:
        updated = caretaker_service.update_caretaker(
            user.uid,
            caretaker_id,
            payload,
            user_token=user.id_token,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if not updated:
        raise HTTPException(status_code=404, detail="Caretaker not found")
    return updated


@caretaker_router.delete("/caretakers/{caretaker_id}")
def delete_caretaker(
    caretaker_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Removes a caretaker belonging to the authenticated Firebase UID."""
    deleted = caretaker_service.delete_caretaker(user.uid, caretaker_id, user_token=user.id_token)
    if not deleted:
        raise HTTPException(status_code=404, detail="Caretaker not found")
    return {"status": "deleted", "caretaker_id": caretaker_id}


@caretaker_router.post("/caretakers/verify")
def verify_caretaker_phone(
    payload: CaretakerVerifyRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Sends or confirms a real OTP phone verification challenge for a caretaker."""
    try:
        rec, result = caretaker_service.verify_caretaker(
            user.uid,
            payload,
            user_token=user.id_token,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if not rec:
        raise HTTPException(status_code=404, detail="Caretaker not found")
    return {
        "caretaker": rec.model_dump(mode="json"),
        "sms_sent": result.get("sms_sent", False),
        "provider_configured": result.get("provider_configured", False),
        "message": result.get("message", ""),
    }


@caretaker_router.get("/sos/history", response_model=List[SOSEventRecord])
def list_sos_history(user: AuthenticatedUser = Depends(get_current_user)):
    """Returns UID-scoped SOS triggers and per-recipient delivery statuses."""
    return caretaker_service.list_sos_history(user.uid, user_token=user.id_token)


@caretaker_router.post("/sos/trigger", response_model=SOSEventRecord)
def trigger_sos(
    payload: SOSTriggerRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Triggers an SOS alert exclusively to verified, SOS-enabled caretakers."""
    return caretaker_service.trigger_sos(user.uid, payload, user_token=user.id_token)


@caretaker_router.post("/sos/cancel", response_model=SOSEventRecord)
def cancel_sos(
    payload: SOSCancelRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Cancels an active SOS or linked fall confirmation countdown."""
    if payload.fall_id:
        fall_manager.cancel_fall(payload.fall_id, owner_uid=user.uid, user_token=user.id_token)
    ev = caretaker_service.cancel_sos(user.uid, payload, user_token=user.id_token)
    if not ev:
        raise HTTPException(status_code=404, detail="SOS event not found")
    return ev


@caretaker_router.post("/sos/escalate", response_model=SOSEventRecord)
def escalate_sos(
    payload: SOSEscalateRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    """Escalates an active SOS alert across all verified SOS-enabled caretakers."""
    try:
        ev = caretaker_service.escalate_sos(user.uid, payload, user_token=user.id_token)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if not ev:
        raise HTTPException(status_code=404, detail="SOS event not found")
    return ev
