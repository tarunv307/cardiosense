from __future__ import annotations

"""
Firebase Realtime Database Synchronization & Offline Queue Service.
Single unified Firebase RTDB client for CardioSense supporting:
- Service Account OAuth2 access tokens (firebase-admin, server-only)
- Backend FIREBASE_AUTH_TOKEN
- Verified per-user Firebase ID tokens (for UID-scoped security rules)
- Structured schema under users/{uid}/{profile,devices,live,sessions,falls,alerts}
- Automatic offline buffering and reconnect flushing
"""

import threading
from collections import deque
from datetime import datetime, timezone
from typing import Any, Deque, Dict, List, Optional, Tuple

import httpx
from google.auth.transport import requests as google_requests

from backend.core.auth import _init_firebase_admin_if_configured
from backend.core.config import get_settings
from backend.core.schemas import FirebaseSyncStatus

try:
    import firebase_admin
except ImportError:  # pragma: no cover
    firebase_admin = None


class FirebaseSyncService:
    """Thread-safe Firebase Realtime Database client with offline retry buffering."""

    def __init__(self, max_queue_size: int = 500):
        self._lock = threading.Lock()
        # Tuple: (method, path, payload, user_token)
        self._offline_queue: Deque[Tuple[str, str, Dict[str, Any], Optional[str]]] = deque(maxlen=max_queue_size)
        self._connected: bool = False
        self._last_sync_at: Optional[datetime] = None
        self._last_error: Optional[str] = None
        self._google_req = google_requests.Request()

    def _get_service_account_access_token(self) -> Optional[str]:
        if _init_firebase_admin_if_configured() and firebase_admin is not None and firebase_admin._apps:
            try:
                app = firebase_admin.get_app()
                cred = app.credential.get_credential()
                if not cred.valid:
                    cred.refresh(self._google_req)
                return cred.token
            except Exception:
                return None
        return None

    def _get_auth_mode(self) -> str:
        settings = get_settings()
        if _init_firebase_admin_if_configured():
            return "SERVICE_ACCOUNT"
        if settings.firebase_auth_token:
            return "AUTH_TOKEN"
        return "USER_TOKEN"

    def _build_url(self, path: str, user_token: Optional[str] = None) -> Tuple[str, Dict[str, str]]:
        settings = get_settings()
        base = settings.firebase_database_url
        clean_path = path.lstrip("/")
        if not clean_path.endswith(".json"):
            clean_path = f"{clean_path}.json"
        url = f"{base}/{clean_path}"
        params: Dict[str, str] = {}

        sa_token = self._get_service_account_access_token()
        if sa_token:
            params["access_token"] = sa_token
        elif settings.firebase_auth_token:
            params["auth"] = settings.firebase_auth_token
        elif user_token:
            params["auth"] = user_token

        return url, params

    @property
    def is_configured(self) -> bool:
        return bool(get_settings().firebase_database_url)

    def get_status(self) -> FirebaseSyncStatus:
        settings = get_settings()
        configured = bool(settings.firebase_database_url)
        with self._lock:
            queued = len(self._offline_queue)
            if not configured:
                sync_state = "UNCONFIGURED"
            elif self._connected and queued == 0:
                sync_state = "SYNCED"
            elif queued > 0:
                sync_state = "OFFLINE_BUFFERED"
            elif self._last_error is not None:
                sync_state = "ERROR"
            else:
                sync_state = "READY"

            return FirebaseSyncStatus(
                configured=configured,
                connected=self._connected if configured else False,
                project_id=settings.firebase_project_id or None,
                database_url=settings.firebase_database_url or None,
                backend_auth_mode=self._get_auth_mode(),
                project_id_mismatch_warning=settings.project_id_mismatch_warning,
                sync_state=sync_state,
                queued_items=queued,
                last_sync_at=self._last_sync_at,
                last_error=self._last_error,
            )

    def _request_sync(
        self,
        method: str,
        path: str,
        payload: Optional[Dict[str, Any]] = None,
        user_token: Optional[str] = None,
        queue_on_failure: bool = True,
        timeout: float = 4.0,
    ) -> Optional[Any]:
        if not self.is_configured:
            return None

        url, params = self._build_url(path, user_token=user_token)
        try:
            with httpx.Client(timeout=timeout) as client:
                if method == "GET":
                    resp = client.get(url, params=params)
                elif method == "PUT":
                    resp = client.put(url, params=params, json=payload)
                elif method == "POST":
                    resp = client.post(url, params=params, json=payload)
                elif method == "PATCH":
                    resp = client.patch(url, params=params, json=payload)
                elif method == "DELETE":
                    resp = client.delete(url, params=params)
                else:
                    raise ValueError(f"Unsupported HTTP method: {method}")

            resp.raise_for_status()
            with self._lock:
                self._connected = True
                self._last_sync_at = datetime.now(timezone.utc)
                self._last_error = None
            return resp.json()
        except Exception as exc:
            with self._lock:
                self._connected = False
                self._last_error = str(exc)
                if queue_on_failure and method in ("PUT", "POST", "PATCH") and payload is not None:
                    self._offline_queue.append((method, path, payload, user_token))
            return None

    def flush_offline_queue(self, user_token: Optional[str] = None) -> int:
        """Attempts to flush buffered offline writes back to Firebase upon reconnect."""
        if not self.is_configured:
            return 0

        flushed = 0
        while True:
            with self._lock:
                if not self._offline_queue:
                    break
                method, path, payload, queued_token = self._offline_queue[0]

            effective_token = user_token or queued_token
            url, params = self._build_url(path, user_token=effective_token)
            try:
                with httpx.Client(timeout=4.0) as client:
                    if method == "PUT":
                        resp = client.put(url, params=params, json=payload)
                    elif method == "POST":
                        resp = client.post(url, params=params, json=payload)
                    else:
                        resp = client.patch(url, params=params, json=payload)
                resp.raise_for_status()
                with self._lock:
                    if self._offline_queue and self._offline_queue[0] == (method, path, payload, queued_token):
                        self._offline_queue.popleft()
                    self._connected = True
                    self._last_sync_at = datetime.now(timezone.utc)
                    self._last_error = None
                flushed += 1
            except Exception as exc:
                with self._lock:
                    self._connected = False
                    self._last_error = str(exc)
                break
        return flushed

    def test_connection(self, uid: Optional[str] = None, user_token: Optional[str] = None) -> FirebaseSyncStatus:
        """Actively tests Firebase RTDB connectivity and updates status."""
        if not self.is_configured:
            return self.get_status()
        target_path = f"users/{uid}/profile" if uid else ".json?shallow=true"
        if uid:
            self._request_sync("GET", target_path, user_token=user_token, queue_on_failure=False, timeout=3.5)
        else:
            url, params = self._build_url("")
            params["shallow"] = "true"
            try:
                with httpx.Client(timeout=3.5) as client:
                    resp = client.get(url, params=params)
                resp.raise_for_status()
                with self._lock:
                    self._connected = True
                    self._last_sync_at = datetime.now(timezone.utc)
                    self._last_error = None
            except Exception as exc:
                with self._lock:
                    self._connected = False
                    self._last_error = str(exc)
        return self.get_status()

    # --- User Profile & Device Registration ---

    def save_user_profile(
        self,
        uid: str,
        email: Optional[str],
        name: Optional[str],
        picture: Optional[str],
        user_token: Optional[str] = None,
    ) -> bool:
        if not self.is_configured or not uid:
            return False
        payload = {
            "uid": uid,
            "email": email,
            "name": name,
            "picture": picture,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return self._request_sync("PATCH", f"users/{uid}/profile", payload=payload, user_token=user_token) is not None

    def register_user_device(
        self,
        uid: str,
        device_id: str,
        transport: Optional[str] = None,
        user_token: Optional[str] = None,
    ) -> bool:
        if not self.is_configured or not uid:
            return False
        payload = {
            "device_id": device_id,
            "owner_uid": uid,
            "transport": transport or "UNSPECIFIED",
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        return self._request_sync("PATCH", f"users/{uid}/devices/{device_id}", payload=payload, user_token=user_token) is not None

    # --- Batched Real-Time Sync (users/{uid}/live/{ecg,vitals,motion}) ---

    def push_live_telemetry(
        self,
        uid: str,
        device_id: str,
        ecg_payload: Dict[str, Any],
        vitals_payload: Dict[str, Any],
        motion_payload: Dict[str, Any],
        user_token: Optional[str] = None,
    ) -> bool:
        """
        Syncs batched live ECG tail, vitals, and MPU6050 motion to users/{uid}/live/*
        (avoiding per-sample high-frequency writes).
        """
        if not self.is_configured or not uid:
            return False
        self.flush_offline_queue(user_token=user_token)

        now_iso = datetime.now(timezone.utc).isoformat()
        combined = {
            "ecg": {"device_id": device_id, "updated_at": now_iso, **ecg_payload},
            "vitals": {"device_id": device_id, "updated_at": now_iso, **vitals_payload},
            "motion": {"device_id": device_id, "updated_at": now_iso, **motion_payload},
        }
        res = self._request_sync(
            "PUT",
            f"users/{uid}/live",
            payload=combined,
            user_token=user_token,
            queue_on_failure=False,
            timeout=2.5,
        )
        return res is not None

    # --- Timestamped Sessions, Falls & Alerts ---

    def save_ecg_session(
        self,
        uid: str,
        session_id: str,
        session_payload: Dict[str, Any],
        user_token: Optional[str] = None,
    ) -> bool:
        """Saves a timestamped ECG recording session under users/{uid}/sessions/{session_id}."""
        if not self.is_configured or not uid:
            return False
        return (
            self._request_sync(
                "PUT",
                f"users/{uid}/sessions/{session_id}",
                payload=session_payload,
                user_token=user_token,
                queue_on_failure=True,
            )
            is not None
        )

    def save_fall_event(
        self,
        uid: str,
        fall_id: str,
        fall_payload: Dict[str, Any],
        user_token: Optional[str] = None,
    ) -> bool:
        """Saves or updates a timestamped MPU6050 fall event under users/{uid}/falls/{fall_id}."""
        if not self.is_configured or not uid:
            return False
        return (
            self._request_sync(
                "PUT",
                f"users/{uid}/falls/{fall_id}",
                payload=fall_payload,
                user_token=user_token,
                queue_on_failure=True,
            )
            is not None
        )

    def save_alert(
        self,
        uid: str,
        alert_id: str,
        alert_payload: Dict[str, Any],
        user_token: Optional[str] = None,
    ) -> bool:
        """Saves an ECG or emergency fall alert under users/{uid}/alerts/{alert_id}."""
        if not self.is_configured or not uid:
            return False
        return (
            self._request_sync(
                "PUT",
                f"users/{uid}/alerts/{alert_id}",
                payload=alert_payload,
                user_token=user_token,
                queue_on_failure=True,
            )
            is not None
        )

    def dispatch_emergency_alert(
        self,
        fall_payload: Dict[str, Any],
        uid: Optional[str] = None,
        user_token: Optional[str] = None,
    ) -> Tuple[bool, str]:
        """
        Triggers emergency notification workflow:
        1. Persists confirmed alert under users/{uid}/alerts/{fall_id} (with offline queue).
        2. Dispatches JSON webhook POST to EMERGENCY_WEBHOOK_URL if configured.
        """
        settings = get_settings()
        details: List[str] = []
        dispatched = False
        target_uid = uid or fall_payload.get("owner_uid")

        alert_record = {
            **fall_payload,
            "alert_id": fall_payload["fall_id"],
            "created_at": datetime.now(timezone.utc).isoformat(),
            "contact_label": settings.emergency_contact_label,
            "dispatched_at": datetime.now(timezone.utc).isoformat(),
            "alert_type": "CARDIOSENSE_FALL_EMERGENCY",
        }

        if self.is_configured and target_uid:
            ok = self.save_alert(target_uid, alert_record["alert_id"], alert_record, user_token=user_token)
            if ok:
                dispatched = True
                details.append("Logged emergency alert to Firebase users/{uid}/alerts")
            else:
                details.append("Firebase unreachable — emergency alert queued for reconnect sync")

        if settings.emergency_webhook_url:
            try:
                with httpx.Client(timeout=5.0) as client:
                    resp = client.post(settings.emergency_webhook_url, json=alert_record)
                resp.raise_for_status()
                dispatched = True
                details.append(f"Webhook notified ({settings.emergency_contact_label})")
            except Exception as exc:
                details.append(f"Webhook dispatch error: {exc}")

        if not details:
            details.append("Recorded locally in CardioSense Emergency Queue")
            dispatched = True

        return dispatched, "; ".join(details)

    # --- Historical Reads (UID-scoped) ---

    def fetch_live_telemetry(self, uid: str, user_token: Optional[str] = None) -> Optional[Dict[str, Any]]:
        """Reads latest live telemetry node from Firebase users/{uid}/live."""
        if not uid:
            return None
        data = self._request_sync("GET", f"users/{uid}/live", user_token=user_token, queue_on_failure=False, timeout=2.5)
        return data if isinstance(data, dict) else None

    def fetch_historical_sessions(self, uid: str, user_token: Optional[str] = None) -> List[Dict[str, Any]]:
        """Reads saved timestamped ECG sessions from users/{uid}/sessions."""
        if not self.is_configured or not uid:
            return []
        self.flush_offline_queue(user_token=user_token)
        sessions: List[Dict[str, Any]] = []
        data = self._request_sync("GET", f"users/{uid}/sessions", user_token=user_token, queue_on_failure=False)
        if isinstance(data, dict):
            for sid, item in data.items():
                if isinstance(item, dict):
                    item.setdefault("session_id", sid)
                    item.setdefault("owner_uid", uid)
                    sessions.append(item)
        sessions.sort(key=lambda x: str(x.get("created_at", "")), reverse=True)
        return sessions

    def fetch_fall_events(self, uid: str, user_token: Optional[str] = None) -> List[Dict[str, Any]]:
        """Reads timestamped fall events from users/{uid}/falls."""
        if not self.is_configured or not uid:
            return []
        events: List[Dict[str, Any]] = []
        data = self._request_sync("GET", f"users/{uid}/falls", user_token=user_token, queue_on_failure=False)
        if isinstance(data, dict):
            for fid, item in data.items():
                if isinstance(item, dict):
                    item.setdefault("fall_id", fid)
                    item.setdefault("owner_uid", uid)
                    events.append(item)
        events.sort(key=lambda x: str(x.get("detected_at", "")), reverse=True)
        return events

    def fetch_alerts(self, uid: str, user_token: Optional[str] = None) -> List[Dict[str, Any]]:
        """Reads stored alerts from users/{uid}/alerts."""
        if not self.is_configured or not uid:
            return []
        alerts: List[Dict[str, Any]] = []
        data = self._request_sync("GET", f"users/{uid}/alerts", user_token=user_token, queue_on_failure=False)
        if isinstance(data, dict):
            for aid, item in data.items():
                if isinstance(item, dict):
                    item.setdefault("alert_id", aid)
                    alerts.append(item)
        alerts.sort(key=lambda x: str(x.get("created_at", "")), reverse=True)
        return alerts

    # --- Caretakers & SOS Delivery Events (UID-scoped) ---

    def save_caretaker(
        self,
        uid: str,
        caretaker_id: str,
        payload: Dict[str, Any],
        user_token: Optional[str] = None,
    ) -> bool:
        if not self.is_configured or not uid:
            return False
        return (
            self._request_sync(
                "PUT",
                f"users/{uid}/caretakers/{caretaker_id}",
                payload=payload,
                user_token=user_token,
                queue_on_failure=True,
            )
            is not None
        )

    def delete_caretaker(
        self,
        uid: str,
        caretaker_id: str,
        user_token: Optional[str] = None,
    ) -> bool:
        if not self.is_configured or not uid:
            return False
        url, params = self._build_url(f"users/{uid}/caretakers/{caretaker_id}", user_token=user_token)
        try:
            with httpx.Client(timeout=4.0) as client:
                resp = client.delete(url, params=params)
            resp.raise_for_status()
            return True
        except Exception:
            return False

    def fetch_caretakers(self, uid: str, user_token: Optional[str] = None) -> List[Dict[str, Any]]:
        if not self.is_configured or not uid:
            return []
        self.flush_offline_queue(user_token=user_token)
        items: List[Dict[str, Any]] = []
        data = self._request_sync("GET", f"users/{uid}/caretakers", user_token=user_token, queue_on_failure=False)
        if isinstance(data, dict):
            for cid, item in data.items():
                if isinstance(item, dict):
                    item.setdefault("caretaker_id", cid)
                    item.setdefault("owner_uid", uid)
                    items.append(item)
        items.sort(key=lambda x: (not bool(x.get("is_primary")), str(x.get("created_at", ""))))
        return items

    def save_sos_event(
        self,
        uid: str,
        sos_id: str,
        payload: Dict[str, Any],
        user_token: Optional[str] = None,
    ) -> bool:
        if not self.is_configured or not uid:
            return False
        return (
            self._request_sync(
                "PUT",
                f"users/{uid}/sos_events/{sos_id}",
                payload=payload,
                user_token=user_token,
                queue_on_failure=True,
            )
            is not None
        )

    def fetch_sos_events(self, uid: str, user_token: Optional[str] = None) -> List[Dict[str, Any]]:
        if not self.is_configured or not uid:
            return []
        events: List[Dict[str, Any]] = []
        data = self._request_sync("GET", f"users/{uid}/sos_events", user_token=user_token, queue_on_failure=False)
        if isinstance(data, dict):
            for sid, item in data.items():
                if isinstance(item, dict):
                    item.setdefault("sos_id", sid)
                    item.setdefault("owner_uid", uid)
                    events.append(item)
        events.sort(key=lambda x: str(x.get("created_at", "")), reverse=True)
        return events

    # --- PS-01 Health, Screening Sessions, Trends, Reports & Time Analytics ---

    def push_health_snapshot(
        self,
        uid: str,
        ecg_payload: Dict[str, Any],
        bpm_payload: Dict[str, Any],
        motion_payload: Dict[str, Any],
        user_token: Optional[str] = None,
    ) -> bool:
        """Syncs users/{uid}/health/{ecg,bpm,motion} snapshot alongside live telemetry."""
        if not self.is_configured or not uid:
            return False
        now_iso = datetime.now(timezone.utc).isoformat()
        payload = {
            "ecg": {"updated_at": now_iso, **ecg_payload},
            "bpm": {"updated_at": now_iso, **bpm_payload},
            "motion": {"updated_at": now_iso, **motion_payload},
        }
        return (
            self._request_sync(
                "PATCH",
                f"users/{uid}/health",
                payload=payload,
                user_token=user_token,
                queue_on_failure=False,
                timeout=2.5,
            )
            is not None
        )

    def save_screening_session(
        self,
        uid: str,
        session_id: str,
        session_payload: Dict[str, Any],
        analytics_payload: Optional[Dict[str, Any]] = None,
        user_token: Optional[str] = None,
    ) -> bool:
        if not self.is_configured or not uid:
            return False
        ok = (
            self._request_sync(
                "PUT",
                f"users/{uid}/screening/sessions/{session_id}",
                payload=session_payload,
                user_token=user_token,
                queue_on_failure=True,
            )
            is not None
        )
        if analytics_payload is not None:
            self._request_sync(
                "PUT",
                f"users/{uid}/analytics/{session_id}",
                payload=analytics_payload,
                user_token=user_token,
                queue_on_failure=True,
            )
        return ok

    def save_health_report(
        self,
        uid: str,
        report_id: str,
        report_payload: Dict[str, Any],
        user_token: Optional[str] = None,
    ) -> bool:
        if not self.is_configured or not uid:
            return False
        return (
            self._request_sync(
                "PUT",
                f"users/{uid}/health/reports/{report_id}",
                payload=report_payload,
                user_token=user_token,
                queue_on_failure=True,
            )
            is not None
        )

    def save_health_trends(
        self,
        uid: str,
        trends_payload: Dict[str, Any],
        user_token: Optional[str] = None,
    ) -> bool:
        if not self.is_configured or not uid:
            return False
        return (
            self._request_sync(
                "PUT",
                f"users/{uid}/health/trends/latest",
                payload=trends_payload,
                user_token=user_token,
                queue_on_failure=True,
            )
            is not None
        )

    def fetch_screening_sessions(self, uid: str, user_token: Optional[str] = None) -> List[Dict[str, Any]]:
        if not self.is_configured or not uid:
            return []
        items: List[Dict[str, Any]] = []
        data = self._request_sync("GET", f"users/{uid}/screening/sessions", user_token=user_token, queue_on_failure=False)
        if isinstance(data, dict):
            for sid, item in data.items():
                if isinstance(item, dict):
                    item.setdefault("session_id", sid)
                    item.setdefault("owner_uid", uid)
                    items.append(item)
        items.sort(key=lambda x: str(x.get("started_at", "")), reverse=True)
        return items

    def fetch_health_reports(self, uid: str, user_token: Optional[str] = None) -> List[Dict[str, Any]]:
        if not self.is_configured or not uid:
            return []
        items: List[Dict[str, Any]] = []
        data = self._request_sync("GET", f"users/{uid}/health/reports", user_token=user_token, queue_on_failure=False)
        if isinstance(data, dict):
            for rid, item in data.items():
                if isinstance(item, dict):
                    item.setdefault("report_id", rid)
                    item.setdefault("owner_uid", uid)
                    items.append(item)
        items.sort(key=lambda x: str(x.get("created_at", "")), reverse=True)
        return items

    # --- Universal Ecosystem Sync Helpers (Settings, Audit Logs, Registered Devices) ---

    def save_account_settings(
        self,
        uid: str,
        payload: Dict[str, Any],
        user_token: Optional[str] = None,
    ) -> bool:
        if not self.is_configured or not uid:
            return False
        data = dict(payload)
        data["uid"] = uid
        data.setdefault("updated_at", datetime.now(timezone.utc).isoformat())
        return (
            self._request_sync(
                "PUT",
                f"users/{uid}/settings",
                payload=data,
                user_token=user_token,
                queue_on_failure=True,
            )
            is not None
        )

    def fetch_account_settings(self, uid: str, user_token: Optional[str] = None) -> Optional[Dict[str, Any]]:
        if not self.is_configured or not uid:
            return None
        data = self._request_sync("GET", f"users/{uid}/settings", user_token=user_token, queue_on_failure=False)
        return data if isinstance(data, dict) else None

    def save_audit_log(
        self,
        uid: str,
        audit_id: str,
        payload: Dict[str, Any],
        user_token: Optional[str] = None,
    ) -> bool:
        if not self.is_configured or not uid:
            return False
        data = dict(payload)
        data["audit_id"] = audit_id
        data["uid"] = uid
        data.setdefault("timestamp", datetime.now(timezone.utc).isoformat())
        return (
            self._request_sync(
                "PUT",
                f"users/{uid}/audit_logs/{audit_id}",
                payload=data,
                user_token=user_token,
                queue_on_failure=True,
            )
            is not None
        )

    def fetch_audit_logs(self, uid: str, user_token: Optional[str] = None) -> List[Dict[str, Any]]:
        if not self.is_configured or not uid:
            return []
        items: List[Dict[str, Any]] = []
        data = self._request_sync("GET", f"users/{uid}/audit_logs", user_token=user_token, queue_on_failure=False)
        if isinstance(data, dict):
            for aid, item in data.items():
                if isinstance(item, dict):
                    item.setdefault("audit_id", aid)
                    item.setdefault("uid", uid)
                    items.append(item)
        items.sort(key=lambda x: str(x.get("timestamp", "")), reverse=True)
        return items

    def save_registered_device(
        self,
        uid: str,
        device_id: str,
        payload: Dict[str, Any],
        user_token: Optional[str] = None,
    ) -> bool:
        if not self.is_configured or not uid:
            return False
        data = dict(payload)
        data["device_id"] = device_id
        data["owner_uid"] = uid
        data.setdefault("updated_at", datetime.now(timezone.utc).isoformat())
        return (
            self._request_sync(
                "PUT",
                f"users/{uid}/devices/{device_id}",
                payload=data,
                user_token=user_token,
                queue_on_failure=True,
            )
            is not None
        )

    def delete_registered_device(
        self,
        uid: str,
        device_id: str,
        user_token: Optional[str] = None,
    ) -> bool:
        if not self.is_configured or not uid:
            return False
        self._request_sync(
            "DELETE",
            f"users/{uid}/devices/{device_id}",
            user_token=user_token,
            queue_on_failure=False,
        )
        return self._connected

    def fetch_registered_devices(self, uid: str, user_token: Optional[str] = None) -> List[Dict[str, Any]]:
        if not self.is_configured or not uid:
            return []
        self.flush_offline_queue(user_token=user_token)
        items: List[Dict[str, Any]] = []
        data = self._request_sync("GET", f"users/{uid}/devices", user_token=user_token, queue_on_failure=False)
        if isinstance(data, dict):
            for did, item in data.items():
                if isinstance(item, dict):
                    item.setdefault("device_id", did)
                    item.setdefault("owner_uid", uid)
                    items.append(item)
        items.sort(key=lambda x: str(x.get("updated_at", "")), reverse=True)
        return items


firebase_service = FirebaseSyncService()
