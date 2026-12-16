from __future__ import annotations

"""
Universal Ecosystem Service for CardioSense:
- Extensible Multi-Product Catalog & Firmware Release Registry
- Multi-Device Registration, Pairing/Unpairing & Ownership Verification
- BLE Wi-Fi Provisioning Audit & Connectivity Status Snapshot
- Role-Based Account Settings & User Audit Log
- Honest Contact / Support Submission Recording (no fabricated email delivery)
"""

import threading
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from backend.core.auth import AuthenticatedUser, UserRole
from backend.core.schemas import (
    AccountSettingsRecord,
    AccountSettingsUpdateRequest,
    AuditLogEntry,
    ContactInquiryRequest,
    DevicePairRequest,
    DeviceRegisterRequest,
    FirmwareReleaseInfo,
    ProductCatalogItem,
    RegisteredDeviceRecord,
    WifiProvisionRequest,
)
from backend.services.firebase_sync import firebase_service
from backend.services.hardware_manager import hardware_manager


BLE_SERVICE_UUID = "4fafc201-1fb5-459e-8fcc-c5c9c331914b"
BLE_TELEMETRY_CHAR_UUID = "beb5483e-36e1-4688-b7f5-ea07361b26a8"
BLE_WIFI_PROV_CHAR_UUID = "beb5483f-36e1-4688-b7f5-ea07361b26a8"


PRODUCT_CATALOG: List[ProductCatalogItem] = [
    ProductCatalogItem(
        product_id="prod_cardiosense_ecg_v1",
        slug="cardiosense-ecg",
        name="CardioSense AI Patch (ESP32-C3 + AD8232 + MPU6050)",
        tagline="Real-time single-lead ECG acquisition, BPM extraction, AI signal quality gating, and fall detection.",
        status="PRODUCTION_HARDWARE",
        category="Cardiovascular & Fall Screening",
        sensors=["AD8232 Single-Lead ECG (250 Hz)", "MPU6050 6-Axis IMU (50 Hz)"],
        connectivity=["Web Bluetooth BLE GATT", "Wi-Fi HTTPS Telemetry", "Firebase Realtime Database"],
        mcu="ESP32-C3 DevKit",
        latest_firmware_version="3.1.0",
        hardware_version="ESP32-C3-AD8232-MPU6050-r1",
        ble_service_uuid=BLE_SERVICE_UUID,
        summary=(
            "Hardware-connected cardiac screening unit streaming raw 250 Hz AD8232 samples over BLE or Wi-Fi "
            "with real Pan-Tompkins R-peak BPM calculation, automated signal-quality rejection, and MPU6050 "
            "15-second SOS fall confirmation workflow."
        ),
        safety_note=(
            "Screening and educational prototyping aid only. Does not perform clinical diagnosis or "
            "replace medical-grade isolated instrumentation."
        ),
    ),
    ProductCatalogItem(
        product_id="prod_cardiosense_gateway_hub",
        slug="cardiosense-home-hub",
        name="CardioSense Cloud Bridge Module",
        tagline="Always-on clinic & home telemetry relay architecture (Platform Roadmap).",
        status="IN_DEVELOPMENT",
        category="Connectivity Gateway",
        sensors=["Multi-device BLE Relay (Planned)"],
        connectivity=["Wi-Fi HTTPS", "BLE Central (Planned)"],
        mcu="ESP32-S3 (Planned)",
        latest_firmware_version="0.0.0-planned",
        hardware_version="CONCEPT-R0",
        ble_service_uuid=None,
        summary=(
            "Planned multi-sensor clinic bridge built on the same /api/v1/* authentication, device ownership, "
            "and Firebase Realtime Database schema."
        ),
        safety_note="Architecture placeholder only; hardware not yet released.",
    ),
]


FIRMWARE_RELEASES: List[FirmwareReleaseInfo] = [
    FirmwareReleaseInfo(
        product_id="prod_cardiosense_ecg_v1",
        version="3.1.0",
        released_at="2026-12-16",
        mcu="ESP32-C3",
        sampling_rate_hz=250,
        imu_rate_hz=50,
        ble_service_uuid=BLE_SERVICE_UUID,
        ble_telemetry_uuid=BLE_TELEMETRY_CHAR_UUID,
        ble_wifi_prov_uuid=BLE_WIFI_PROV_CHAR_UUID,
        features=[
            "250 Hz fixed-cadence FreeRTOS vTaskDelayUntil ECG acquisition",
            "On-device baseline wander high-pass filter & Pan-Tompkins R-peak BPM",
            "Non-blocking FreeRTOS Wi-Fi HTTPS upload queue with GlobalSign Root CA validation",
            "Web Bluetooth BLE telemetry + writable Wi-Fi provisioning characteristic",
            "MPU6050 50 Hz 6-axis motion and fall-trigger detection",
        ],
        safety_notice=(
            "Requires electrical isolation review before any human body-worn electrode attachment. "
            "Battery ADC measurement stays disabled unless calibrated divider hardware is wired."
        ),
    ),
]


class EcosystemService:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._devices_by_uid: Dict[str, Dict[str, RegisteredDeviceRecord]] = {}
        self._settings_by_uid: Dict[str, AccountSettingsRecord] = {}
        self._audit_by_uid: Dict[str, List[AuditLogEntry]] = {}
        self._inquiries: List[Dict[str, Any]] = []

    def list_products(self) -> List[ProductCatalogItem]:
        return list(PRODUCT_CATALOG)

    def get_product_by_slug(self, slug: str) -> Optional[ProductCatalogItem]:
        for item in PRODUCT_CATALOG:
            if item.slug == slug or item.product_id == slug:
                return item
        return None

    def list_firmware_releases(self, product_id: Optional[str] = None) -> List[FirmwareReleaseInfo]:
        if not product_id:
            return list(FIRMWARE_RELEASES)
        return [fw for fw in FIRMWARE_RELEASES if fw.product_id == product_id]

    def record_audit_log(
        self,
        uid: str,
        action: str,
        resource: str,
        detail: str,
        user_token: Optional[str] = None,
    ) -> AuditLogEntry:
        now_dt = datetime.now(timezone.utc)
        entry = AuditLogEntry(
            audit_id=f"aud_{uuid.uuid4().hex[:12]}",
            uid=uid,
            action=action,
            resource=resource,
            detail=detail,
            timestamp=now_dt,
        )
        with self._lock:
            bucket = self._audit_by_uid.setdefault(uid, [])
            bucket.insert(0, entry)
            if len(bucket) > 200:
                del bucket[200:]
        if uid != "local-bench-user":
            firebase_service.save_audit_log(
                uid=uid,
                audit_id=entry.audit_id,
                payload=entry.model_dump(mode="json"),
                user_token=user_token,
            )
        return entry

    def list_audit_logs(self, uid: str, user_token: Optional[str] = None, limit: int = 50) -> List[AuditLogEntry]:
        if uid != "local-bench-user":
            remote = firebase_service.fetch_audit_logs(uid, user_token=user_token)
            if remote:
                parsed: List[AuditLogEntry] = []
                for raw in remote[:limit]:
                    try:
                        parsed.append(AuditLogEntry(**raw))
                    except Exception:
                        continue
                if parsed:
                    with self._lock:
                        self._audit_by_uid[uid] = parsed
                    return parsed
        with self._lock:
            return list(self._audit_by_uid.get(uid, []))[:limit]

    def _hydrate_devices(self, uid: str, user_token: Optional[str] = None) -> None:
        if uid == "local-bench-user":
            return
        remote = firebase_service.fetch_registered_devices(uid, user_token=user_token)
        if not remote:
            return
        now_dt = datetime.now(timezone.utc)
        with self._lock:
            bucket = self._devices_by_uid.setdefault(uid, {})
            for raw in remote:
                dev_id = str(raw.get("device_id") or "").strip()
                if not dev_id:
                    continue
                if dev_id not in bucket:
                    bucket[dev_id] = RegisteredDeviceRecord(
                        device_id=dev_id,
                        product_id=str(raw.get("product_id") or "prod_cardiosense_ecg_v1"),
                        owner_uid=uid,
                        nickname=str(raw.get("nickname") or f"CardioSense ({dev_id})"),
                        hardware_version=str(raw.get("hardware_version") or "ESP32-C3-AD8232-MPU6050-r1"),
                        firmware_version=str(raw.get("firmware_version") or "3.1.0"),
                        ble_status=str(raw.get("ble_status") or "DISCONNECTED"),
                        wifi_status=str(raw.get("wifi_status") or "DISCONNECTED"),
                        cloud_status=str(raw.get("cloud_status") or "UNSYNCED"),
                        pairing_status=str(raw.get("pairing_status") or "PAIRED"),
                        wifi_ssid=raw.get("wifi_ssid"),
                        last_sync_at=raw.get("last_sync_at"),
                        created_at=raw.get("created_at") or now_dt,
                        updated_at=raw.get("updated_at") or now_dt,
                    )

    def _refresh_live_connectivity(self, rec: RegisteredDeviceRecord) -> RegisteredDeviceRecord:
        live = hardware_manager.get_device_status(rec.device_id)
        updated = rec.model_copy()
        if live.connected:
            if live.transport == "BLE":
                updated.ble_status = "CONNECTED"
            elif live.transport == "WIFI":
                updated.wifi_status = "CONNECTED"
            updated.cloud_status = "SYNCED" if live.firebase_synced else updated.cloud_status
            updated.last_sync_at = live.last_packet_at or updated.last_sync_at
        else:
            if updated.ble_status == "CONNECTED":
                updated.ble_status = "DISCONNECTED"
            if updated.wifi_status == "CONNECTED":
                updated.wifi_status = "DISCONNECTED"
        return updated

    def list_devices(self, user: AuthenticatedUser) -> List[RegisteredDeviceRecord]:
        self._hydrate_devices(user.uid, user_token=user.id_token)
        with self._lock:
            items = list(self._devices_by_uid.get(user.uid, {}).values())
        return [self._refresh_live_connectivity(item) for item in items]

    def register_device(self, user: AuthenticatedUser, req: DeviceRegisterRequest) -> RegisteredDeviceRecord:
        device_id = req.device_id.strip()
        if not device_id or len(device_id) > 64:
            raise ValueError("Device ID must be between 1 and 64 characters.")

        existing_owner = hardware_manager.get_device_owner(device_id)
        if existing_owner and existing_owner != user.uid:
            raise PermissionError("Device ID is already owned by another authenticated account.")

        if not hardware_manager.claim_device(device_id, user.uid, user_token=user.id_token):
            raise PermissionError("Unable to claim device ownership.")

        now_dt = datetime.now(timezone.utc)
        with self._lock:
            bucket = self._devices_by_uid.setdefault(user.uid, {})
            prev = bucket.get(device_id)
            rec = RegisteredDeviceRecord(
                device_id=device_id,
                product_id=req.product_id.strip() or "prod_cardiosense_ecg_v1",
                owner_uid=user.uid,
                nickname=(req.nickname or "").strip() or (prev.nickname if prev else f"CardioSense ({device_id})"),
                hardware_version=req.hardware_version.strip() or "ESP32-C3-AD8232-MPU6050-r1",
                firmware_version=req.firmware_version.strip() or "3.1.0",
                ble_status=prev.ble_status if prev else "DISCONNECTED",
                wifi_status=prev.wifi_status if prev else "DISCONNECTED",
                cloud_status="SYNCED" if firebase_service.is_configured else "LOCAL_ONLY",
                pairing_status=prev.pairing_status if prev else "PAIRED",
                wifi_ssid=prev.wifi_ssid if prev else None,
                last_sync_at=now_dt,
                created_at=prev.created_at if prev else now_dt,
                updated_at=now_dt,
            )
            bucket[device_id] = rec

        if user.uid != "local-bench-user":
            firebase_service.save_registered_device(
                uid=user.uid,
                device_id=device_id,
                payload=rec.model_dump(mode="json"),
                user_token=user.id_token,
            )

        self.record_audit_log(
            uid=user.uid,
            action="DEVICE_REGISTERED",
            resource=f"device:{device_id}",
            detail=f"Registered product {rec.product_id} (fw {rec.firmware_version})",
            user_token=user.id_token,
        )
        return self._refresh_live_connectivity(rec)

    def pair_device(self, user: AuthenticatedUser, req: DevicePairRequest) -> RegisteredDeviceRecord:
        device_id = req.device_id.strip()
        existing_owner = hardware_manager.get_device_owner(device_id)
        if existing_owner and existing_owner != user.uid:
            raise PermissionError("Cannot pair a device owned by another user.")

        now_dt = datetime.now(timezone.utc)
        transport = req.transport.strip().upper()
        with self._lock:
            bucket = self._devices_by_uid.setdefault(user.uid, {})
            rec = bucket.get(device_id)
            if rec is None:
                rec = RegisteredDeviceRecord(
                    device_id=device_id,
                    product_id="prod_cardiosense_ecg_v1",
                    owner_uid=user.uid,
                    nickname=f"CardioSense ({device_id})",
                    hardware_version="ESP32-C3-AD8232-MPU6050-r1",
                    firmware_version="3.1.0",
                    created_at=now_dt,
                    updated_at=now_dt,
                )
            hardware_manager.claim_device(device_id, user.uid, user_token=user.id_token)
            updated = rec.model_copy(
                update={
                    "pairing_status": "PAIRED",
                    "ble_status": "CONNECTED" if transport == "BLE" else rec.ble_status,
                    "wifi_status": "CONNECTED" if transport == "WIFI" else rec.wifi_status,
                    "cloud_status": "SYNCED" if firebase_service.is_configured else "LOCAL_ONLY",
                    "last_sync_at": now_dt,
                    "updated_at": now_dt,
                }
            )
            bucket[device_id] = updated

        if user.uid != "local-bench-user":
            firebase_service.save_registered_device(
                uid=user.uid,
                device_id=device_id,
                payload=updated.model_dump(mode="json"),
                user_token=user.id_token,
            )

        self.record_audit_log(
            uid=user.uid,
            action="DEVICE_PAIRED",
            resource=f"device:{device_id}",
            detail=f"Paired via {transport}",
            user_token=user.id_token,
        )
        return self._refresh_live_connectivity(updated)

    def unpair_device(self, user: AuthenticatedUser, device_id: str) -> RegisteredDeviceRecord:
        device_id = device_id.strip()
        now_dt = datetime.now(timezone.utc)
        with self._lock:
            bucket = self._devices_by_uid.setdefault(user.uid, {})
            rec = bucket.get(device_id)
            if rec is None:
                raise KeyError(f"Device '{device_id}' is not registered to this account.")
            updated = rec.model_copy(
                update={
                    "pairing_status": "UNPAIRED",
                    "ble_status": "DISCONNECTED",
                    "updated_at": now_dt,
                }
            )
            bucket[device_id] = updated

        if user.uid != "local-bench-user":
            firebase_service.save_registered_device(
                uid=user.uid,
                device_id=device_id,
                payload=updated.model_dump(mode="json"),
                user_token=user.id_token,
            )

        self.record_audit_log(
            uid=user.uid,
            action="DEVICE_UNPAIRED",
            resource=f"device:{device_id}",
            detail="Unpaired BLE session cleanly",
            user_token=user.id_token,
        )
        return updated

    def remove_device(self, user: AuthenticatedUser, device_id: str) -> Dict[str, Any]:
        device_id = device_id.strip()
        with self._lock:
            bucket = self._devices_by_uid.get(user.uid, {})
            if device_id not in bucket:
                raise KeyError(f"Device '{device_id}' is not registered to this account.")
            del bucket[device_id]

        if user.uid != "local-bench-user":
            firebase_service.delete_registered_device(user.uid, device_id, user_token=user.id_token)

        self.record_audit_log(
            uid=user.uid,
            action="DEVICE_REMOVED",
            resource=f"device:{device_id}",
            detail="Removed registered device from account",
            user_token=user.id_token,
        )
        return {"deleted": True, "device_id": device_id}

    def record_wifi_provisioning(self, user: AuthenticatedUser, req: WifiProvisionRequest) -> RegisteredDeviceRecord:
        device_id = req.device_id.strip()
        ssid = req.ssid.strip()
        if not ssid or len(ssid) > 64:
            raise ValueError("Wi-Fi SSID must be between 1 and 64 characters.")

        existing_owner = hardware_manager.get_device_owner(device_id)
        if existing_owner and existing_owner != user.uid:
            raise PermissionError("Device belongs to another user.")

        now_dt = datetime.now(timezone.utc)
        with self._lock:
            bucket = self._devices_by_uid.setdefault(user.uid, {})
            rec = bucket.get(device_id)
            if rec is None:
                rec = RegisteredDeviceRecord(
                    device_id=device_id,
                    product_id="prod_cardiosense_ecg_v1",
                    owner_uid=user.uid,
                    nickname=f"CardioSense ({device_id})",
                    hardware_version="ESP32-C3-AD8232-MPU6050-r1",
                    firmware_version="3.1.0",
                    created_at=now_dt,
                    updated_at=now_dt,
                )
            updated = rec.model_copy(
                update={
                    "wifi_ssid": ssid,
                    "wifi_status": "PROVISIONED" if req.provisioned else "FAILED",
                    "pairing_status": "PAIRED",
                    "updated_at": now_dt,
                }
            )
            bucket[device_id] = updated

        if user.uid != "local-bench-user":
            firebase_service.save_registered_device(
                uid=user.uid,
                device_id=device_id,
                payload=updated.model_dump(mode="json"),
                user_token=user.id_token,
            )

        self.record_audit_log(
            uid=user.uid,
            action="WIFI_PROVISIONED",
            resource=f"device:{device_id}",
            detail=f"Provisioned Wi-Fi SSID '{ssid}' via {req.channel}",
            user_token=user.id_token,
        )
        return self._refresh_live_connectivity(updated)

    def get_account_settings(self, user: AuthenticatedUser) -> AccountSettingsRecord:
        if user.uid != "local-bench-user":
            remote = firebase_service.fetch_account_settings(user.uid, user_token=user.id_token)
            if remote:
                try:
                    rec = AccountSettingsRecord(**remote)
                    rec.role = user.role.value
                    with self._lock:
                        self._settings_by_uid[user.uid] = rec
                    return rec
                except Exception:
                    pass

        with self._lock:
            cached = self._settings_by_uid.get(user.uid)
            if cached is not None:
                cached.role = user.role.value
                return cached
            now_dt = datetime.now(timezone.utc)
            created = AccountSettingsRecord(
                uid=user.uid,
                display_name=user.name,
                email=user.email,
                role=user.role.value,
                updated_at=now_dt,
            )
            self._settings_by_uid[user.uid] = created
            return created

    def update_account_settings(
        self,
        user: AuthenticatedUser,
        req: AccountSettingsUpdateRequest,
    ) -> AccountSettingsRecord:
        current = self.get_account_settings(user)
        now_dt = datetime.now(timezone.utc)
        theme = req.theme if req.theme in ("light", "dark") else current.theme
        updated = current.model_copy(
            update={
                "display_name": req.display_name if req.display_name is not None else current.display_name,
                "email": user.email or current.email,
                "role": user.role.value,
                "theme": theme,
                "default_device_id": req.default_device_id or current.default_device_id,
                "notify_fall_alerts": (
                    req.notify_fall_alerts if req.notify_fall_alerts is not None else current.notify_fall_alerts
                ),
                "notify_quality_warnings": (
                    req.notify_quality_warnings
                    if req.notify_quality_warnings is not None
                    else current.notify_quality_warnings
                ),
                "notify_rhythm_alerts": (
                    req.notify_rhythm_alerts if req.notify_rhythm_alerts is not None else current.notify_rhythm_alerts
                ),
                "emergency_contact_note": (
                    req.emergency_contact_note
                    if req.emergency_contact_note is not None
                    else current.emergency_contact_note
                ),
                "updated_at": now_dt,
            }
        )
        with self._lock:
            self._settings_by_uid[user.uid] = updated

        if user.uid != "local-bench-user":
            firebase_service.save_account_settings(
                uid=user.uid,
                payload=updated.model_dump(mode="json"),
                user_token=user.id_token,
            )

        self.record_audit_log(
            uid=user.uid,
            action="ACCOUNT_SETTINGS_UPDATED",
            resource=f"users/{user.uid}/settings",
            detail=f"Updated theme={updated.theme}, default_device={updated.default_device_id}",
            user_token=user.id_token,
        )
        return updated

    def submit_contact_inquiry(self, req: ContactInquiryRequest) -> Dict[str, Any]:
        if not req.name.strip() or not req.email.strip() or not req.message.strip():
            raise ValueError("Name, email, and message are required.")
        record = {
            "inquiry_id": f"inq_{uuid.uuid4().hex[:10]}",
            "name": req.name.strip()[:120],
            "email": req.email.strip()[:160],
            "subject": req.subject.strip()[:200] or "General Inquiry",
            "message": req.message.strip()[:2000],
            "received_at": datetime.now(timezone.utc).isoformat(),
            "delivery_channel": "SERVER_MEMORY_LOG",
        }
        with self._lock:
            self._inquiries.insert(0, record)
            if len(self._inquiries) > 100:
                del self._inquiries[100:]
        return {
            "accepted": True,
            "inquiry_id": record["inquiry_id"],
            "received_at": record["received_at"],
            "note": (
                "Inquiry recorded on server session log. External SMTP email relay is not configured on this server; "
                "use the repository issue tracker for persistent team follow-up."
            ),
        }

    def get_admin_summary(self, admin_user: AuthenticatedUser) -> Dict[str, Any]:
        with self._lock:
            total_registered = sum(len(v) for v in self._devices_by_uid.values())
            total_users = len(set(self._devices_by_uid.keys()) | set(self._settings_by_uid.keys()))
            total_inquiries = len(self._inquiries)
        return {
            "role": UserRole.ADMIN.value,
            "admin_uid": admin_user.uid,
            "registered_accounts_in_memory": total_users,
            "registered_devices_in_memory": total_registered,
            "support_inquiries_in_memory": total_inquiries,
            "firebase_configured": firebase_service.is_configured,
        }


ecosystem_service = EcosystemService()
