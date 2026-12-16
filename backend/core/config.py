from __future__ import annotations

"""
Centralized environment configuration for CardioSense backend.
Ensures simulated/demo data is disabled by default in production and
validates Firebase Project ID against the Realtime Database URL.
"""

import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

_ENV_LOADED = False


def _load_dotenv_if_present() -> None:
    """Loads root .env for local development without overriding host/Render env vars."""
    global _ENV_LOADED
    if _ENV_LOADED:
        return
    _ENV_LOADED = True
    env_path = Path(__file__).resolve().parent.parent.parent / ".env"
    if not env_path.is_file():
        return
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip()
            if len(val) >= 2 and ((val[0] == val[-1] == '"') or (val[0] == val[-1] == "'")):
                val = val[1:-1]
            if key and key not in os.environ:
                os.environ[key] = val
    except OSError:
        pass


_load_dotenv_if_present()


def _parse_bool(value: Optional[str], default: bool = False) -> bool:
    if value is None:
        return default
    return value.strip().lower() in ("1", "true", "yes", "on")


def extract_project_id_from_rtdb_url(url: str) -> Optional[str]:
    """Extracts the Firebase project slug from https://<project>-default-rtdb.firebaseio.com."""
    if not url:
        return None
    m = re.match(r"^https?://([a-z0-9-]+?)(?:-default-rtdb)?\.(?:firebaseio\.com|firebasedatabase\.app)", url.strip(), re.I)
    return m.group(1) if m else None


@dataclass(frozen=True)
class Settings:
    enable_demo_mode: bool
    default_device_id: str
    hardware_timeout_seconds: float
    default_sampling_rate_hz: float
    fall_confirmation_timeout_seconds: int
    firebase_project_id: str
    firebase_database_url: str
    firebase_auth_token: str
    firebase_service_account_json: str
    hardware_ingest_key: str
    auth_required: bool
    emergency_webhook_url: str
    emergency_contact_label: str
    twilio_account_sid: str = ""
    twilio_auth_token: str = ""
    twilio_from_number: str = ""
    caregiver_otp_webhook_url: str = ""
    project_id_mismatch_warning: Optional[str] = None

    @property
    def sms_otp_configured(self) -> bool:
        has_twilio = bool(self.twilio_account_sid and self.twilio_auth_token and self.twilio_from_number)
        return has_twilio or bool(self.caregiver_otp_webhook_url)

    @property
    def sos_gateway_configured(self) -> bool:
        has_twilio = bool(self.twilio_account_sid and self.twilio_auth_token and self.twilio_from_number)
        return has_twilio or bool(self.emergency_webhook_url)


def get_settings() -> Settings:
    db_url = os.getenv(
        "FIREBASE_DATABASE_URL",
        "https://cardiosense-67c9a-default-rtdb.firebaseio.com",
    ).strip().rstrip("/")

    inferred_project_id = extract_project_id_from_rtdb_url(db_url) or ""
    configured_project_id = os.getenv("FIREBASE_PROJECT_ID", "").strip()
    effective_project_id = configured_project_id or inferred_project_id

    mismatch_warning: Optional[str] = None
    if configured_project_id and inferred_project_id and configured_project_id != inferred_project_id:
        mismatch_warning = (
            f"FIREBASE_PROJECT_ID ('{configured_project_id}') does not match the project slug in "
            f"FIREBASE_DATABASE_URL ('{inferred_project_id}'). Note that 'project-993370318202' may be a "
            f"GCP project number alias while '{inferred_project_id}' is the Firebase Project ID."
        )

    service_account = os.getenv("FIREBASE_SERVICE_ACCOUNT_JSON", "").strip()
    auth_token = os.getenv("FIREBASE_AUTH_TOKEN", "").strip()
    auth_req_env = os.getenv("AUTH_REQUIRED")
    auth_required = _parse_bool(auth_req_env, default=bool(effective_project_id))

    return Settings(
        enable_demo_mode=_parse_bool(os.getenv("ENABLE_DEMO_MODE"), default=False),
        default_device_id=os.getenv("DEFAULT_DEVICE_ID", "esp32c3-patch-01").strip() or "esp32c3-patch-01",
        hardware_timeout_seconds=float(os.getenv("HARDWARE_TIMEOUT_SECONDS", "4.0")),
        default_sampling_rate_hz=float(os.getenv("DEFAULT_SAMPLING_RATE_HZ", "250.0")),
        fall_confirmation_timeout_seconds=int(os.getenv("FALL_CONFIRMATION_TIMEOUT_SECONDS", "15")),
        firebase_project_id=effective_project_id,
        firebase_database_url=db_url,
        firebase_auth_token=auth_token,
        firebase_service_account_json=service_account,
        hardware_ingest_key=os.getenv("HARDWARE_INGEST_KEY", "").strip(),
        auth_required=auth_required,
        emergency_webhook_url=os.getenv("EMERGENCY_WEBHOOK_URL", "").strip(),
        emergency_contact_label=os.getenv("EMERGENCY_CONTACT_LABEL", "Primary Caregiver / Emergency Contact").strip(),
        twilio_account_sid=os.getenv("TWILIO_ACCOUNT_SID", "").strip(),
        twilio_auth_token=os.getenv("TWILIO_AUTH_TOKEN", "").strip(),
        twilio_from_number=os.getenv("TWILIO_FROM_NUMBER", "").strip(),
        caregiver_otp_webhook_url=os.getenv("CAREGIVER_OTP_WEBHOOK_URL", "").strip(),
        project_id_mismatch_warning=mismatch_warning,
    )
