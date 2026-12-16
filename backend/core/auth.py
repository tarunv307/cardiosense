from __future__ import annotations

"""
Firebase Authentication & Request Authorization for CardioSense Backend.
Verifies Firebase ID Tokens (Google Sign-In) via firebase-admin / Google public certificates,
secures protected dashboard routes, and isolates records by Firebase UID.
"""

from enum import Enum
import json
import os
import threading
from typing import Optional

from fastapi import Depends, Header, HTTPException, Query, status
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token
from pydantic import BaseModel

from backend.core.config import extract_project_id_from_rtdb_url, get_settings

try:
    import firebase_admin
    from firebase_admin import auth as fb_admin_auth, credentials as fb_credentials
except ImportError:  # pragma: no cover
    firebase_admin = None
    fb_admin_auth = None
    fb_credentials = None


class UserRole(str, Enum):
    USER = "USER"
    CARETAKER = "CARETAKER"
    ADMIN = "ADMIN"


class AuthenticatedUser(BaseModel):
    uid: str
    email: Optional[str] = None
    name: Optional[str] = None
    picture: Optional[str] = None
    email_verified: bool = False
    role: UserRole = UserRole.USER
    id_token: Optional[str] = None


_admin_lock = threading.Lock()
_admin_initialized = False
_admin_has_creds = False
_google_request = google_requests.Request()


def _init_firebase_admin_if_configured() -> bool:
    global _admin_initialized, _admin_has_creds
    if _admin_initialized:
        return _admin_has_creds

    with _admin_lock:
        if _admin_initialized:
            return _admin_has_creds

        settings = get_settings()
        sa_raw = settings.firebase_service_account_json
        if firebase_admin is not None and sa_raw:
            try:
                if sa_raw.startswith("{"):
                    cred_dict = json.loads(sa_raw)
                    cred = fb_credentials.Certificate(cred_dict)
                elif os.path.isfile(sa_raw):
                    cred = fb_credentials.Certificate(sa_raw)
                else:
                    cred = None

                if cred is not None:
                    if not firebase_admin._apps:
                        firebase_admin.initialize_app(
                            cred,
                            {
                                "databaseURL": settings.firebase_database_url,
                                "projectId": settings.firebase_project_id,
                            },
                        )
                    _admin_has_creds = True
            except Exception:
                _admin_has_creds = False

        _admin_initialized = True
        return _admin_has_creds


def verify_firebase_id_token(raw_token: str) -> AuthenticatedUser:
    """
    Cryptographically verifies a Firebase Authentication ID token.
    Uses firebase-admin if service account is configured, otherwise verifies via
    Google's official Firebase X.509 public certificate endpoint (securetoken).
    """
    if not raw_token or not raw_token.strip():
        raise ValueError("Empty authentication token")

    token = raw_token.strip()
    settings = get_settings()

    if _init_firebase_admin_if_configured() and fb_admin_auth is not None:
        decoded = fb_admin_auth.verify_id_token(token, check_revoked=False)
    else:
        # Collect valid audience candidates (configured project ID + RTDB URL project slug)
        rtdb_project = extract_project_id_from_rtdb_url(settings.firebase_database_url)
        audiences = []
        if settings.firebase_project_id:
            audiences.append(settings.firebase_project_id)
        if rtdb_project and rtdb_project not in audiences:
            audiences.append(rtdb_project)

        if not audiences:
            raise ValueError("FIREBASE_PROJECT_ID is not configured on backend")

        last_err: Optional[Exception] = None
        decoded = None
        for aud in audiences:
            try:
                decoded = google_id_token.verify_firebase_token(
                    token,
                    _google_request,
                    audience=aud,
                )
                break
            except Exception as exc:
                last_err = exc
        if decoded is None:
            raise ValueError(f"Firebase token verification failed: {last_err}")

    uid = decoded.get("uid") or decoded.get("user_id") or decoded.get("sub")
    if not uid:
        raise ValueError("Verified token is missing Firebase UID")

    email_val = decoded.get("email")
    claim_role = str(decoded.get("role", "")).strip().upper()
    admin_emails = {
        e.strip().lower()
        for e in os.getenv("ADMIN_EMAILS", "").split(",")
        if e.strip()
    }
    if decoded.get("admin") is True or claim_role == "ADMIN" or (email_val and email_val.lower() in admin_emails):
        role = UserRole.ADMIN
    elif claim_role == "CARETAKER":
        role = UserRole.CARETAKER
    else:
        role = UserRole.USER

    return AuthenticatedUser(
        uid=str(uid),
        email=email_val,
        name=decoded.get("name"),
        picture=decoded.get("picture"),
        email_verified=bool(decoded.get("email_verified", False)),
        role=role,
        id_token=token,
    )


def _extract_bearer(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    parts = authorization.strip().split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return None


def get_current_user(authorization: Optional[str] = Header(None)) -> AuthenticatedUser:
    """FastAPI dependency protecting dashboard routes with Firebase Google Auth."""
    settings = get_settings()
    token = _extract_bearer(authorization)

    if not token:
        if not settings.auth_required:
            return AuthenticatedUser(uid="local-bench-user", name="Local Bench Mode")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Sign in with Google to access CardioSense telemetry.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        return verify_firebase_id_token(token)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid or expired authentication session: {exc}",
            headers={"WWW-Authenticate": "Bearer"},
        )


def require_roles(*allowed: UserRole):
    """Role-based access control (RBAC) dependency for User, Caretaker, and Admin routes."""
    def _checker(user: AuthenticatedUser = Depends(get_current_user)) -> AuthenticatedUser:
        if user.role not in allowed and user.role != UserRole.ADMIN:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Insufficient role permissions ({user.role.value}).",
            )
        return user
    return _checker


def get_stream_user(
    token: Optional[str] = Query(None),
    authorization: Optional[str] = Header(None),
) -> AuthenticatedUser:
    """FastAPI dependency for SSE streams (supports ?token= for EventSource or Bearer header)."""
    settings = get_settings()
    raw_token = _extract_bearer(authorization) or (token.strip() if token else None)

    if not raw_token:
        if not settings.auth_required:
            return AuthenticatedUser(uid="local-bench-user", name="Local Bench Mode")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required for live ECG stream.",
        )

    try:
        return verify_firebase_id_token(raw_token)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid stream authentication token: {exc}",
        )


def verify_hardware_ingest_auth(
    authorization: Optional[str] = Header(None),
    x_device_key: Optional[str] = Header(None),
) -> Optional[AuthenticatedUser]:
    """
    Validates hardware ingestion packets:
    - Accepts a verified Firebase user Bearer token (for browser Web Bluetooth relay).
    - Or accepts ESP32-C3 Wi-Fi requests matching HARDWARE_INGEST_KEY (when configured).
    """
    settings = get_settings()
    bearer = _extract_bearer(authorization)
    if bearer:
        try:
            return verify_firebase_id_token(bearer)
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"Invalid user token on hardware telemetry upload: {exc}",
            )

    if settings.hardware_ingest_key:
        if x_device_key != settings.hardware_ingest_key:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or missing X-Device-Key for hardware ingestion.",
            )

    return None
