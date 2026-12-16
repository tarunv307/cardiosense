from __future__ import annotations

"""
Universal Ecosystem API Routes (/api/v1/*):
- Public Catalog & Support:
  /api/v1/products, /api/v1/products/{slug}, /api/v1/firmware/releases, /api/v1/support/contact
- Auth, Profile, RBAC & Audit:
  /api/v1/auth/session, /api/v1/users/me, /api/v1/users/audit-logs, /api/v1/users/admin/summary
- Multi-Device Registry & Connectivity:
  /api/v1/devices, /api/v1/devices/pair, /api/v1/devices/{device_id}/unpair, /api/v1/devices/{device_id}
  /api/v1/connectivity/status, /api/v1/connectivity/wifi-provision
- Unified Telemetry, Monitoring, Alerts, Notifications & Account Settings:
  /api/v1/monitoring/live, /api/v1/telemetry/ingest, /api/v1/alerts/unified,
  /api/v1/notifications, /api/v1/settings/account
"""

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from backend.api.hardware import ingest_hardware_telemetry
from backend.core.auth import (
    AuthenticatedUser,
    UserRole,
    get_current_user,
    require_roles,
    verify_hardware_ingest_auth,
)
from backend.core.schemas import (
    AccountSettingsRecord,
    AccountSettingsUpdateRequest,
    AuditLogEntry,
    ContactInquiryRequest,
    DevicePairRequest,
    DeviceRegisterRequest,
    FirmwareReleaseInfo,
    HardwareTelemetryPacket,
    ProductCatalogItem,
    RegisteredDeviceRecord,
    WifiProvisionRequest,
)
from backend.core.security import rate_limit_dependency
from backend.services.caretaker_service import caretaker_service
from backend.services.ecosystem_service import ecosystem_service
from backend.services.firebase_sync import firebase_service
from backend.services.hardware_manager import hardware_manager
from backend.services.health_screening_service import health_screening_service

ecosystem_v1_router = APIRouter(
    prefix="/api/v1",
    dependencies=[Depends(rate_limit_dependency)],
)


# --- Public Website Endpoints (No login required) ---


@ecosystem_v1_router.get("/products", response_model=List[ProductCatalogItem])
def list_public_products():
    return ecosystem_service.list_products()


@ecosystem_v1_router.get("/products/{slug}", response_model=ProductCatalogItem)
def get_public_product(slug: str):
    product = ecosystem_service.get_product_by_slug(slug)
    if product is None:
        raise HTTPException(status_code=404, detail=f"Product '{slug}' not found.")
    return product


@ecosystem_v1_router.get("/firmware/releases", response_model=List[FirmwareReleaseInfo])
def list_firmware_releases(product_id: Optional[str] = Query(None)):
    return ecosystem_service.list_firmware_releases(product_id=product_id)


@ecosystem_v1_router.post("/support/contact")
def submit_public_contact(payload: ContactInquiryRequest):
    try:
        return ecosystem_service.submit_contact_inquiry(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# --- Authenticated Session, Profile, RBAC & Audit Logs ---


@ecosystem_v1_router.get("/auth/session")
def get_auth_session(user: AuthenticatedUser = Depends(get_current_user)):
    settings = ecosystem_service.get_account_settings(user)
    return {
        "authenticated": True,
        "uid": user.uid,
        "email": user.email,
        "name": user.name,
        "picture": user.picture,
        "role": user.role.value,
        "email_verified": user.email_verified,
        "settings": settings,
    }


@ecosystem_v1_router.get("/users/me")
def get_user_profile(user: AuthenticatedUser = Depends(get_current_user)):
    return {
        "uid": user.uid,
        "email": user.email,
        "name": user.name,
        "picture": user.picture,
        "role": user.role.value,
        "email_verified": user.email_verified,
    }


@ecosystem_v1_router.get("/users/audit-logs", response_model=List[AuditLogEntry])
def list_user_audit_logs(
    limit: int = Query(50, ge=1, le=200),
    user: AuthenticatedUser = Depends(get_current_user),
):
    return ecosystem_service.list_audit_logs(user.uid, user_token=user.id_token, limit=limit)


@ecosystem_v1_router.get("/users/admin/summary")
def get_admin_platform_summary(
    admin_user: AuthenticatedUser = Depends(require_roles(UserRole.ADMIN)),
):
    return ecosystem_service.get_admin_summary(admin_user)


# --- Universal Device Management & Connectivity ---


@ecosystem_v1_router.get("/devices", response_model=List[RegisteredDeviceRecord])
def list_registered_devices(user: AuthenticatedUser = Depends(get_current_user)):
    return ecosystem_service.list_devices(user)


@ecosystem_v1_router.post("/devices", response_model=RegisteredDeviceRecord)
def register_device(
    payload: DeviceRegisterRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    try:
        return ecosystem_service.register_device(user, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


@ecosystem_v1_router.post("/devices/pair", response_model=RegisteredDeviceRecord)
def pair_device(
    payload: DevicePairRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    try:
        return ecosystem_service.pair_device(user, payload)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


@ecosystem_v1_router.post("/devices/{device_id}/unpair", response_model=RegisteredDeviceRecord)
def unpair_device(
    device_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
):
    try:
        return ecosystem_service.unpair_device(user, device_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@ecosystem_v1_router.delete("/devices/{device_id}")
def delete_device(
    device_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
):
    try:
        return ecosystem_service.remove_device(user, device_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@ecosystem_v1_router.get("/connectivity/status")
def get_connectivity_status(
    device_id: Optional[str] = Query(None),
    user: AuthenticatedUser = Depends(get_current_user),
):
    settings = ecosystem_service.get_account_settings(user)
    target_device = device_id or settings.default_device_id
    owner = hardware_manager.get_device_owner(target_device)
    if owner and owner != user.uid:
        raise HTTPException(status_code=403, detail="Device belongs to another user.")
    dev_status = hardware_manager.get_device_status(target_device)
    fb_status = firebase_service.get_status()
    return {
        "device_id": target_device,
        "device_status": dev_status,
        "firebase_status": fb_status,
        "registered_devices_count": len(ecosystem_service.list_devices(user)),
    }


@ecosystem_v1_router.post("/connectivity/wifi-provision", response_model=RegisteredDeviceRecord)
def provision_device_wifi(
    payload: WifiProvisionRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    try:
        return ecosystem_service.record_wifi_provisioning(user, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


# --- Unified Telemetry, Live Monitoring, Alerts, Notifications & Account Settings ---


@ecosystem_v1_router.get("/monitoring/live")
def get_live_monitoring_snapshot(
    device_id: Optional[str] = Query(None),
    user: AuthenticatedUser = Depends(get_current_user),
):
    settings = ecosystem_service.get_account_settings(user)
    target_device = device_id or settings.default_device_id
    owner = hardware_manager.get_device_owner(target_device)
    if owner and owner != user.uid:
        raise HTTPException(status_code=403, detail="Device belongs to another user.")
    return {
        "device_id": target_device,
        "bpm": health_screening_service.get_live_bpm(user.uid, device_id=target_device, user_token=user.id_token),
        "quality": health_screening_service.assess_ecg_quality(user.uid, device_id=target_device, user_token=user.id_token),
        "device_status": hardware_manager.get_device_status(target_device),
    }


@ecosystem_v1_router.post("/telemetry/ingest")
def unified_telemetry_ingest(
    packet: HardwareTelemetryPacket,
    user: Optional[AuthenticatedUser] = Depends(verify_hardware_ingest_auth),
):
    return ingest_hardware_telemetry(packet, user)


@ecosystem_v1_router.get("/alerts/unified")
def get_unified_alerts(
    device_id: Optional[str] = Query(None),
    user: AuthenticatedUser = Depends(get_current_user),
):
    return {
        "health_alerts": health_screening_service.list_alerts(
            uid=user.uid,
            device_id=device_id,
            user_token=user.id_token,
        ),
        "sos_events": caretaker_service.list_sos_events(user.uid, user_token=user.id_token),
    }


@ecosystem_v1_router.get("/notifications")
def list_notifications(
    user: AuthenticatedUser = Depends(get_current_user),
):
    sos_events = caretaker_service.list_sos_events(user.uid, user_token=user.id_token)
    health_alerts = health_screening_service.list_alerts(uid=user.uid, user_token=user.id_token)
    return {
        "uid": user.uid,
        "unread_count": len(health_alerts),
        "sos_notifications": sos_events[:25],
        "health_alerts": health_alerts[:25],
    }


@ecosystem_v1_router.get("/settings/account", response_model=AccountSettingsRecord)
def get_account_settings(user: AuthenticatedUser = Depends(get_current_user)):
    return ecosystem_service.get_account_settings(user)


@ecosystem_v1_router.put("/settings/account", response_model=AccountSettingsRecord)
def update_account_settings(
    payload: AccountSettingsUpdateRequest,
    user: AuthenticatedUser = Depends(get_current_user),
):
    return ecosystem_service.update_account_settings(user, payload)
