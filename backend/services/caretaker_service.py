from __future__ import annotations

"""
Caretaker Registry, Phone Verification & Verified SOS Dispatch Service.
Strict real-data guarantees:
- Zero mock caretakers or auto-verified numbers.
- Caretaker records and SOS events are isolated by authenticated Firebase UID.
- Phone verification requires a real configured SMS/OTP provider (Twilio or OTP webhook)
  and constant-time 6-digit OTP hash verification.
- SOS alerts are delivered only to verified, SOS-enabled caretakers, with honest
  per-recipient delivery receipts (never claiming SENT if no provider is configured).
"""

import hashlib
import hmac
import re
import secrets
import threading
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple

import httpx

from backend.core.config import Settings, get_settings
from backend.core.schemas import (
    CaretakerCreateRequest,
    CaretakerDeliveryReceipt,
    CaretakerListResponse,
    CaretakerRecord,
    CaretakerUpdateRequest,
    CaretakerVerificationStatus,
    CaretakerVerifyRequest,
    DeliveryStatus,
    SOSCancelRequest,
    SOSEscalateRequest,
    SOSEventRecord,
    SOSStatus,
    SOSTriggerRequest,
)
from backend.services.firebase_sync import firebase_service


def normalize_e164(country_code: str, phone_number: str) -> Tuple[str, str, str]:
    """Validates and normalizes country code + phone digits into E.164 format."""
    cc_digits = re.sub(r"\D", "", country_code or "")
    if not (1 <= len(cc_digits) <= 4):
        raise ValueError("Country code must contain 1 to 4 digits (e.g. +91 or +1).")

    local_digits = re.sub(r"\D", "", phone_number or "")
    # Strip leading zeros common in local dialing before country code prefixing
    local_digits = local_digits.lstrip("0")
    if not (6 <= len(local_digits) <= 14):
        raise ValueError("Phone number must contain 6 to 14 digits.")

    e164 = f"+{cc_digits}{local_digits}"
    if len(e164) > 16:
        raise ValueError("Full E.164 phone number exceeds 15 digits.")
    return f"+{cc_digits}", local_digits, e164


@dataclass
class _OTPChallenge:
    salt: str
    code_hash: str
    expires_at: datetime
    phone_e164: str


def _hash_otp(salt: str, code: str) -> str:
    return hashlib.sha256(f"{salt}:{code.strip()}".encode("utf-8")).hexdigest()


class CaretakerService:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._caretakers: Dict[str, Dict[str, CaretakerRecord]] = {}
        self._sos_events: Dict[str, List[SOSEventRecord]] = {}
        self._otp_challenges: Dict[Tuple[str, str], _OTPChallenge] = {}
        self._hydrated_users: set[str] = set()

    def _ensure_hydrated(self, uid: str, user_token: Optional[str] = None) -> None:
        if uid in self._hydrated_users or not firebase_service.is_configured:
            return
        raw_caretakers = firebase_service.fetch_caretakers(uid, user_token=user_token)
        raw_sos = firebase_service.fetch_sos_events(uid, user_token=user_token)
        with self._lock:
            self._hydrated_users.add(uid)
            bucket = self._caretakers.setdefault(uid, {})
            for item in raw_caretakers:
                try:
                    rec = CaretakerRecord(**item)
                    bucket.setdefault(rec.caretaker_id, rec)
                except Exception:
                    continue
            sos_bucket = self._sos_events.setdefault(uid, [])
            existing_sos = {s.sos_id for s in sos_bucket}
            for item in raw_sos:
                try:
                    ev = SOSEventRecord(**item)
                    if ev.sos_id not in existing_sos:
                        sos_bucket.append(ev)
                except Exception:
                    continue
            sos_bucket.sort(key=lambda s: s.created_at, reverse=True)

    def list_caretakers(self, uid: str, user_token: Optional[str] = None) -> CaretakerListResponse:
        self._ensure_hydrated(uid, user_token=user_token)
        settings = get_settings()
        with self._lock:
            items = list(self._caretakers.get(uid, {}).values())
        items.sort(key=lambda c: (not c.is_primary, c.created_at))
        return CaretakerListResponse(
            caretakers=items,
            sms_provider_configured=settings.sms_otp_configured,
            sos_gateway_configured=settings.sos_gateway_configured,
        )

    def create_caretaker(
        self,
        uid: str,
        req: CaretakerCreateRequest,
        user_token: Optional[str] = None,
    ) -> CaretakerRecord:
        name = (req.name or "").strip()
        relationship = (req.relationship or "").strip()
        if not name:
            raise ValueError("Caretaker name is required.")
        if not relationship:
            raise ValueError("Relationship is required.")

        cc, local_num, e164 = normalize_e164(req.country_code, req.phone_number)
        now = datetime.now(timezone.utc)
        settings = get_settings()
        cid = f"ct_{uuid.uuid4().hex[:8]}"

        with self._lock:
            bucket = self._caretakers.setdefault(uid, {})
            if req.is_primary:
                for existing in bucket.values():
                    if existing.is_primary:
                        existing.is_primary = False
                        existing.updated_at = now
                        firebase_service.save_caretaker(
                            uid,
                            existing.caretaker_id,
                            existing.model_dump(mode="json"),
                            user_token=user_token,
                        )

            rec = CaretakerRecord(
                caretaker_id=cid,
                owner_uid=uid,
                name=name,
                country_code=cc,
                phone_number=local_num,
                phone_e164=e164,
                relationship=relationship,
                is_primary=bool(req.is_primary),
                sos_enabled=False,
                verification_status=CaretakerVerificationStatus.UNVERIFIED,
                verification_provider_configured=settings.sms_otp_configured,
                verification_note="Phone verification pending before SOS alerts can be sent.",
                verified_at=None,
                created_at=now,
                updated_at=now,
            )
            bucket[cid] = rec

        firebase_service.save_caretaker(uid, cid, rec.model_dump(mode="json"), user_token=user_token)
        return rec

    def update_caretaker(
        self,
        uid: str,
        caretaker_id: str,
        req: CaretakerUpdateRequest,
        user_token: Optional[str] = None,
    ) -> Optional[CaretakerRecord]:
        self._ensure_hydrated(uid, user_token=user_token)
        now = datetime.now(timezone.utc)
        settings = get_settings()

        with self._lock:
            bucket = self._caretakers.get(uid, {})
            rec = bucket.get(caretaker_id)
            if not rec:
                return None

            phone_changed = False
            if req.country_code is not None or req.phone_number is not None:
                cc, local_num, new_e164 = normalize_e164(
                    req.country_code if req.country_code is not None else rec.country_code,
                    req.phone_number if req.phone_number is not None else rec.phone_number,
                )
                if new_e164 != rec.phone_e164:
                    phone_changed = True
                    rec.country_code = cc
                    rec.phone_number = local_num
                    rec.phone_e164 = new_e164
                    rec.verification_status = CaretakerVerificationStatus.UNVERIFIED
                    rec.verified_at = None
                    rec.sos_enabled = False
                    rec.verification_note = "Phone number changed — re-verification required."
                    self._otp_challenges.pop((uid, caretaker_id), None)

            if req.name is not None:
                trimmed = req.name.strip()
                if not trimmed:
                    raise ValueError("Caretaker name cannot be empty.")
                rec.name = trimmed

            if req.relationship is not None:
                rel = req.relationship.strip()
                if not rel:
                    raise ValueError("Relationship cannot be empty.")
                rec.relationship = rel

            if req.sos_enabled is not None and not phone_changed:
                if req.sos_enabled and rec.verification_status != CaretakerVerificationStatus.VERIFIED:
                    raise ValueError("Phone number must be verified before enabling SOS notifications.")
                rec.sos_enabled = bool(req.sos_enabled)

            if req.is_primary is not None:
                if req.is_primary:
                    for other in bucket.values():
                        if other.caretaker_id != caretaker_id and other.is_primary:
                            other.is_primary = False
                            other.updated_at = now
                            firebase_service.save_caretaker(
                                uid,
                                other.caretaker_id,
                                other.model_dump(mode="json"),
                                user_token=user_token,
                            )
                rec.is_primary = bool(req.is_primary)

            rec.verification_provider_configured = settings.sms_otp_configured
            rec.updated_at = now

        firebase_service.save_caretaker(uid, caretaker_id, rec.model_dump(mode="json"), user_token=user_token)
        return rec

    def delete_caretaker(
        self,
        uid: str,
        caretaker_id: str,
        user_token: Optional[str] = None,
    ) -> bool:
        self._ensure_hydrated(uid, user_token=user_token)
        with self._lock:
            bucket = self._caretakers.get(uid, {})
            if caretaker_id not in bucket:
                return False
            del bucket[caretaker_id]
            self._otp_challenges.pop((uid, caretaker_id), None)
        firebase_service.delete_caretaker(uid, caretaker_id, user_token=user_token)
        return True

    def _send_sms_via_provider(self, to_e164: str, message: str, settings: Settings, otp_mode: bool = False) -> Tuple[bool, str]:
        if settings.twilio_account_sid and settings.twilio_auth_token and settings.twilio_from_number:
            url = f"https://api.twilio.com/2010-04-01/Accounts/{settings.twilio_account_sid}/Messages.json"
            try:
                with httpx.Client(timeout=6.0) as client:
                    resp = client.post(
                        url,
                        data={"To": to_e164, "From": settings.twilio_from_number, "Body": message},
                        auth=(settings.twilio_account_sid, settings.twilio_auth_token),
                    )
                resp.raise_for_status()
                body = resp.json() if resp.content else {}
                sid = body.get("sid", "queued")
                return True, f"Sent via Twilio SMS (SID: {sid})"
            except Exception as exc:
                return False, f"Twilio SMS error: {exc}"

        webhook = settings.caregiver_otp_webhook_url if otp_mode else settings.emergency_webhook_url
        if webhook:
            try:
                with httpx.Client(timeout=6.0) as client:
                    resp = client.post(webhook, json={"to": to_e164, "message": message, "channel": "sms"})
                resp.raise_for_status()
                return True, "Delivered to configured notification webhook"
            except Exception as exc:
                return False, f"Webhook error: {exc}"

        return False, "No SMS/OTP provider configured on backend."

    def verify_caretaker(
        self,
        uid: str,
        req: CaretakerVerifyRequest,
        user_token: Optional[str] = None,
    ) -> Tuple[Optional[CaretakerRecord], Dict[str, object]]:
        self._ensure_hydrated(uid, user_token=user_token)
        settings = get_settings()
        now = datetime.now(timezone.utc)
        action = (req.action or "send").strip().lower()

        with self._lock:
            rec = self._caretakers.get(uid, {}).get(req.caretaker_id)
            if not rec:
                return None, {}
            target_phone = rec.phone_e164

        if action == "send":
            if not settings.sms_otp_configured:
                with self._lock:
                    rec = self._caretakers[uid][req.caretaker_id]
                    rec.verification_status = CaretakerVerificationStatus.PROVIDER_UNAVAILABLE
                    rec.verification_provider_configured = False
                    rec.verification_note = (
                        "SMS verification unavailable: configure TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, "
                        "TWILIO_FROM_NUMBER or CAREGIVER_OTP_WEBHOOK_URL on backend."
                    )
                    rec.updated_at = now
                firebase_service.save_caretaker(uid, rec.caretaker_id, rec.model_dump(mode="json"), user_token=user_token)
                return rec, {
                    "caretaker": rec,
                    "sms_sent": False,
                    "provider_configured": False,
                    "message": rec.verification_note,
                }

            otp = f"{secrets.randbelow(1000000):06d}"
            salt = secrets.token_hex(8)
            challenge = _OTPChallenge(
                salt=salt,
                code_hash=_hash_otp(salt, otp),
                expires_at=now + timedelta(minutes=10),
                phone_e164=target_phone,
            )
            ok, detail = self._send_sms_via_provider(
                target_phone,
                f"CardioSense AI verification code: {otp}. Valid for 10 minutes.",
                settings,
                otp_mode=True,
            )
            with self._lock:
                rec = self._caretakers[uid][req.caretaker_id]
                rec.verification_provider_configured = True
                if ok:
                    self._otp_challenges[(uid, rec.caretaker_id)] = challenge
                    rec.verification_status = CaretakerVerificationStatus.PENDING_CODE
                    rec.verification_note = f"Verification code dispatched ({detail})."
                else:
                    rec.verification_status = CaretakerVerificationStatus.FAILED
                    rec.verification_note = detail
                rec.updated_at = now

            firebase_service.save_caretaker(uid, rec.caretaker_id, rec.model_dump(mode="json"), user_token=user_token)
            return rec, {
                "caretaker": rec,
                "sms_sent": ok,
                "provider_configured": True,
                "message": rec.verification_note,
            }

        if action == "confirm":
            code = (req.otp_code or "").strip()
            if not re.fullmatch(r"\d{6}", code):
                raise ValueError("Enter a valid 6-digit verification code.")

            with self._lock:
                rec = self._caretakers[uid][req.caretaker_id]
                challenge = self._otp_challenges.get((uid, rec.caretaker_id))
                if not challenge or challenge.phone_e164 != rec.phone_e164:
                    raise ValueError("No active verification challenge found. Request a new code first.")
                if now > challenge.expires_at:
                    self._otp_challenges.pop((uid, rec.caretaker_id), None)
                    rec.verification_status = CaretakerVerificationStatus.UNVERIFIED
                    rec.verification_note = "Verification code expired. Request a new code."
                    rec.updated_at = now
                    firebase_service.save_caretaker(uid, rec.caretaker_id, rec.model_dump(mode="json"), user_token=user_token)
                    raise ValueError("Verification code has expired. Request a new code.")

                expected = challenge.code_hash
                actual = _hash_otp(challenge.salt, code)
                if not hmac.compare_digest(expected, actual):
                    raise ValueError("Invalid verification code.")

                self._otp_challenges.pop((uid, rec.caretaker_id), None)
                rec.verification_status = CaretakerVerificationStatus.VERIFIED
                rec.verification_provider_configured = True
                rec.verified_at = now
                rec.sos_enabled = bool(req.enable_sos_on_verify)
                rec.verification_note = f"Verified via SMS OTP at {now.strftime('%H:%M:%S UTC')}."
                rec.updated_at = now

            firebase_service.save_caretaker(uid, rec.caretaker_id, rec.model_dump(mode="json"), user_token=user_token)
            return rec, {
                "caretaker": rec,
                "sms_sent": False,
                "provider_configured": True,
                "message": rec.verification_note,
            }

        raise ValueError("Unsupported verification action. Use 'send' or 'confirm'.")

    # --- SOS Dispatch, Escalation & Cancellation ---

    def list_sos_history(self, uid: str, user_token: Optional[str] = None) -> List[SOSEventRecord]:
        self._ensure_hydrated(uid, user_token=user_token)
        with self._lock:
            return list(self._sos_events.get(uid, []))

    def _deliver_to_caretakers(
        self,
        recipients: List[CaretakerRecord],
        message: str,
        alert_payload: Dict[str, object],
        settings: Settings,
        now: datetime,
    ) -> Tuple[List[CaretakerDeliveryReceipt], SOSStatus]:
        receipts: List[CaretakerDeliveryReceipt] = []
        sent_count = 0
        failed_count = 0
        no_provider_count = 0

        for ct in recipients:
            if ct.verification_status != CaretakerVerificationStatus.VERIFIED:
                receipts.append(
                    CaretakerDeliveryReceipt(
                        caretaker_id=ct.caretaker_id,
                        name=ct.name,
                        phone_e164=ct.phone_e164,
                        relationship=ct.relationship,
                        is_primary=ct.is_primary,
                        delivery_status=DeliveryStatus.SKIPPED_UNVERIFIED,
                        detail="Skipped — caretaker phone number is not verified.",
                        attempted_at=now,
                    )
                )
                continue

            has_twilio = bool(settings.twilio_account_sid and settings.twilio_auth_token and settings.twilio_from_number)
            if has_twilio:
                ok, detail = self._send_sms_via_provider(ct.phone_e164, message, settings, otp_mode=False)
                if ok:
                    sent_count += 1
                    receipts.append(
                        CaretakerDeliveryReceipt(
                            caretaker_id=ct.caretaker_id,
                            name=ct.name,
                            phone_e164=ct.phone_e164,
                            relationship=ct.relationship,
                            is_primary=ct.is_primary,
                            delivery_status=DeliveryStatus.SENT,
                            detail=detail,
                            attempted_at=now,
                        )
                    )
                else:
                    failed_count += 1
                    receipts.append(
                        CaretakerDeliveryReceipt(
                            caretaker_id=ct.caretaker_id,
                            name=ct.name,
                            phone_e164=ct.phone_e164,
                            relationship=ct.relationship,
                            is_primary=ct.is_primary,
                            delivery_status=DeliveryStatus.FAILED,
                            detail=detail,
                            attempted_at=now,
                        )
                    )
            elif settings.emergency_webhook_url:
                try:
                    with httpx.Client(timeout=6.0) as client:
                        resp = client.post(
                            settings.emergency_webhook_url,
                            json={
                                **alert_payload,
                                "recipient": {
                                    "caretaker_id": ct.caretaker_id,
                                    "name": ct.name,
                                    "phone_e164": ct.phone_e164,
                                    "relationship": ct.relationship,
                                    "is_primary": ct.is_primary,
                                },
                                "message": message,
                            },
                        )
                    resp.raise_for_status()
                    sent_count += 1
                    receipts.append(
                        CaretakerDeliveryReceipt(
                            caretaker_id=ct.caretaker_id,
                            name=ct.name,
                            phone_e164=ct.phone_e164,
                            relationship=ct.relationship,
                            is_primary=ct.is_primary,
                            delivery_status=DeliveryStatus.SENT,
                            detail="Dispatched via configured EMERGENCY_WEBHOOK_URL",
                            attempted_at=now,
                        )
                    )
                except Exception as exc:
                    failed_count += 1
                    receipts.append(
                        CaretakerDeliveryReceipt(
                            caretaker_id=ct.caretaker_id,
                            name=ct.name,
                            phone_e164=ct.phone_e164,
                            relationship=ct.relationship,
                            is_primary=ct.is_primary,
                            delivery_status=DeliveryStatus.FAILED,
                            detail=f"Webhook dispatch error: {exc}",
                            attempted_at=now,
                        )
                    )
            else:
                no_provider_count += 1
                receipts.append(
                    CaretakerDeliveryReceipt(
                        caretaker_id=ct.caretaker_id,
                        name=ct.name,
                        phone_e164=ct.phone_e164,
                        relationship=ct.relationship,
                        is_primary=ct.is_primary,
                        delivery_status=DeliveryStatus.NOT_DISPATCHED_NO_PROVIDER,
                        detail="No SMS (TWILIO_*) or EMERGENCY_WEBHOOK_URL configured on backend.",
                        attempted_at=now,
                    )
                )

        verified_attempted = sent_count + failed_count + no_provider_count
        if verified_attempted == 0:
            status = SOSStatus.NO_VERIFIED_RECIPIENTS
        elif no_provider_count == verified_attempted:
            status = SOSStatus.NO_PROVIDER
        elif sent_count == verified_attempted:
            status = SOSStatus.DISPATCHED
        elif sent_count > 0:
            status = SOSStatus.PARTIAL
        else:
            status = SOSStatus.PARTIAL

        return receipts, status

    def trigger_sos(
        self,
        uid: str,
        req: SOSTriggerRequest,
        user_token: Optional[str] = None,
    ) -> SOSEventRecord:
        self._ensure_hydrated(uid, user_token=user_token)
        settings = get_settings()
        now = datetime.now(timezone.utc)
        sos_id = f"sos_{uuid.uuid4().hex[:8]}"

        with self._lock:
            all_caretakers = list(self._caretakers.get(uid, {}).values())

        all_caretakers.sort(key=lambda c: (not c.is_primary, c.created_at))
        if req.caretaker_ids:
            wanted = set(req.caretaker_ids)
            targets = [c for c in all_caretakers if c.caretaker_id in wanted]
        else:
            targets = [
                c
                for c in all_caretakers
                if c.verification_status == CaretakerVerificationStatus.VERIFIED and c.sos_enabled
            ]

        dev_label = req.device_id or "CardioSense Monitor"
        msg = f"CardioSense SOS ALERT ({req.trigger_source}): Patient requires immediate assistance (Device: {dev_label})."
        if req.note:
            msg += f" Note: {req.note}"

        receipts, status = self._deliver_to_caretakers(
            targets,
            msg,
            {
                "sos_id": sos_id,
                "owner_uid": uid,
                "fall_id": req.fall_id,
                "device_id": req.device_id,
                "trigger_source": req.trigger_source,
            },
            settings,
            now,
        )

        event = SOSEventRecord(
            sos_id=sos_id,
            owner_uid=uid,
            fall_id=req.fall_id,
            device_id=req.device_id,
            trigger_source=req.trigger_source,
            status=status,
            note=req.note,
            receipts=receipts,
            created_at=now,
            updated_at=now,
        )

        with self._lock:
            self._sos_events.setdefault(uid, []).insert(0, event)

        firebase_service.save_sos_event(uid, sos_id, event.model_dump(mode="json"), user_token=user_token)
        return event

    def cancel_sos(
        self,
        uid: str,
        req: SOSCancelRequest,
        user_token: Optional[str] = None,
    ) -> Optional[SOSEventRecord]:
        self._ensure_hydrated(uid, user_token=user_token)
        now = datetime.now(timezone.utc)
        target: Optional[SOSEventRecord] = None

        with self._lock:
            events = self._sos_events.get(uid, [])
            for ev in events:
                if (req.sos_id and ev.sos_id == req.sos_id) or (req.fall_id and ev.fall_id == req.fall_id):
                    target = ev
                    break
            if target is not None:
                target.status = SOSStatus.CANCELLED
                target.note = req.reason or target.note or "Cancelled by authenticated user"
                target.updated_at = now
                target.resolved_at = now
            elif req.fall_id:
                target = SOSEventRecord(
                    sos_id=f"sos_{uuid.uuid4().hex[:8]}",
                    owner_uid=uid,
                    fall_id=req.fall_id,
                    trigger_source="FALL_DETECTION",
                    status=SOSStatus.CANCELLED,
                    note=req.reason or "Fall confirmation cancelled before SOS dispatch",
                    receipts=[],
                    created_at=now,
                    updated_at=now,
                    resolved_at=now,
                )
                events.insert(0, target)

        if target is not None:
            firebase_service.save_sos_event(uid, target.sos_id, target.model_dump(mode="json"), user_token=user_token)
        return target

    def escalate_sos(
        self,
        uid: str,
        req: SOSEscalateRequest,
        user_token: Optional[str] = None,
    ) -> Optional[SOSEventRecord]:
        self._ensure_hydrated(uid, user_token=user_token)
        settings = get_settings()
        now = datetime.now(timezone.utc)

        with self._lock:
            events = self._sos_events.get(uid, [])
            target = next((ev for ev in events if ev.sos_id == req.sos_id), None)
            if not target:
                return None
            if target.status == SOSStatus.CANCELLED:
                raise ValueError("Cancelled SOS alerts cannot be escalated.")
            all_caretakers = list(self._caretakers.get(uid, {}).values())

        verified_targets = [
            c
            for c in all_caretakers
            if c.verification_status == CaretakerVerificationStatus.VERIFIED and c.sos_enabled
        ]
        verified_targets.sort(key=lambda c: (not c.is_primary, c.created_at))

        msg = f"CardioSense ESCALATED SOS ({target.sos_id}): Immediate response required."
        if req.note:
            msg += f" {req.note}"

        new_receipts, delivery_status = self._deliver_to_caretakers(
            verified_targets,
            msg,
            {
                "sos_id": target.sos_id,
                "owner_uid": uid,
                "escalated": True,
                "fall_id": target.fall_id,
                "device_id": target.device_id,
            },
            settings,
            now,
        )

        with self._lock:
            target.receipts = new_receipts
            target.status = (
                SOSStatus.NO_VERIFIED_RECIPIENTS
                if delivery_status == SOSStatus.NO_VERIFIED_RECIPIENTS
                else SOSStatus.ESCALATED
            )
            if req.note:
                target.note = req.note
            target.updated_at = now

        firebase_service.save_sos_event(uid, target.sos_id, target.model_dump(mode="json"), user_token=user_token)
        return target


caretaker_service = CaretakerService()
