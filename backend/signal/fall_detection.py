from __future__ import annotations

"""
MPU6050 6-Axis Fall Detection Engine.
Processes real accelerometer (ax, ay, az in g) and gyroscope (gx, gy, gz in deg/s)
samples from the ESP32-C3 + MPU6050 sensor to detect fall events with:
1. Free-fall / sudden impact detection
2. Rotational velocity spike verification
3. Post-impact immobility / orientation shift confirmation
4. User confirmation countdown with cancellation or emergency dispatch
"""

import math
import threading
import uuid
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Deque, Dict, List, Optional

from backend.core.config import get_settings
from backend.core.schemas import (
    FallEvent,
    FallStatus,
    MPU6050Sample,
    SOSCancelRequest,
    SOSTriggerRequest,
)
from backend.services.caretaker_service import caretaker_service
from backend.services.firebase_sync import firebase_service


@dataclass
class _DeviceMotionState:
    last_accel_g: Optional[float] = None
    last_gyro_dps: Optional[float] = None
    motion_state: str = "Unavailable"
    freefall_detected_at: Optional[datetime] = None
    impact_detected_at: Optional[datetime] = None
    peak_impact_g: float = 0.0
    peak_gyro_dps: float = 0.0
    recent_magnitudes: Deque[float] = field(default_factory=lambda: deque(maxlen=50))
    recent_gyros: Deque[float] = field(default_factory=lambda: deque(maxlen=50))
    active_fall: Optional[FallEvent] = None


class FallDetectionManager:
    def __init__(self):
        self._lock = threading.Lock()
        self._devices: Dict[str, _DeviceMotionState] = {}
        self._history: List[FallEvent] = []

    def _get_state(self, device_id: str) -> _DeviceMotionState:
        if device_id not in self._devices:
            self._devices[device_id] = _DeviceMotionState()
        return self._devices[device_id]

    def process_samples(
        self,
        device_id: str,
        samples: List[MPU6050Sample],
        now: Optional[datetime] = None,
        owner_uid: Optional[str] = None,
        user_token: Optional[str] = None,
    ) -> Optional[FallEvent]:
        """
        Processes incoming MPU6050 samples for a device and returns the active FallEvent
        if a fall is detected or currently pending confirmation.
        """
        if not samples:
            return self.get_active_fall(device_id, now=now, user_token=user_token)

        ts = now or datetime.now(timezone.utc)
        settings = get_settings()

        with self._lock:
            state = self._get_state(device_id)

            for sample in samples:
                a_mag = math.sqrt(sample.ax ** 2 + sample.ay ** 2 + sample.az ** 2)
                g_mag = math.sqrt(sample.gx ** 2 + sample.gy ** 2 + sample.gz ** 2)

                state.last_accel_g = round(a_mag, 3)
                state.last_gyro_dps = round(g_mag, 2)
                state.recent_magnitudes.append(a_mag)
                state.recent_gyros.append(g_mag)

                # Classify instantaneous motion state
                if a_mag < 0.55:
                    state.motion_state = "Free-Fall / Drop"
                    state.freefall_detected_at = ts
                elif a_mag >= 2.3 and g_mag >= 110.0:
                    state.motion_state = "High Impact Detected"
                    state.impact_detected_at = ts
                    state.peak_impact_g = max(state.peak_impact_g, a_mag)
                    state.peak_gyro_dps = max(state.peak_gyro_dps, g_mag)
                elif abs(a_mag - 1.0) < 0.18 and g_mag < 25.0:
                    state.motion_state = "Stationary"
                else:
                    state.motion_state = "Active Motion"

                # Evaluate fall trigger if no active pending fall
                if state.active_fall is None or state.active_fall.status != FallStatus.PENDING_CONFIRMATION:
                    had_recent_freefall = (
                        state.freefall_detected_at is not None
                        and (ts - state.freefall_detected_at).total_seconds() <= 1.2
                    )
                    had_recent_impact = (
                        state.impact_detected_at is not None
                        and (ts - state.impact_detected_at).total_seconds() <= 3.0
                    )

                    severe_impact = a_mag >= 2.8 and g_mag >= 130.0
                    freefall_impact = had_recent_freefall and a_mag >= 2.0 and g_mag >= 90.0
                    post_impact_still = (
                        had_recent_impact
                        and state.peak_impact_g >= 2.3
                        and 0.72 <= a_mag <= 1.28
                        and g_mag < 35.0
                    )

                    if severe_impact or freefall_impact or post_impact_still:
                        impact_val = round(max(state.peak_impact_g, a_mag), 2)
                        gyro_val = round(max(state.peak_gyro_dps, g_mag), 1)
                        timeout_sec = settings.fall_confirmation_timeout_seconds
                        fall_evt = FallEvent(
                            fall_id=f"fall_{device_id[:8]}_{uuid.uuid4().hex[:6]}",
                            device_id=device_id,
                            owner_uid=owner_uid,
                            detected_at=ts,
                            status=FallStatus.PENDING_CONFIRMATION,
                            impact_g=impact_val,
                            angular_velocity_dps=gyro_val,
                            post_fall_immobility_sec=round(
                                (ts - state.impact_detected_at).total_seconds()
                                if state.impact_detected_at
                                else 0.0,
                                2,
                            ),
                            countdown_seconds=timeout_sec,
                            seconds_remaining=timeout_sec,
                            emergency_dispatched=False,
                        )
                        state.active_fall = fall_evt
                        state.freefall_detected_at = None
                        state.impact_detected_at = None
                        state.peak_impact_g = 0.0
                        state.peak_gyro_dps = 0.0
                        self._history.insert(0, fall_evt)

                        if owner_uid:
                            firebase_service.save_fall_event(
                                owner_uid,
                                fall_evt.fall_id,
                                fall_evt.model_dump(mode="json"),
                                user_token=user_token,
                            )

        return self.get_active_fall(device_id, now=ts, user_token=user_token)

    def get_active_fall(
        self,
        device_id: str,
        now: Optional[datetime] = None,
        user_token: Optional[str] = None,
    ) -> Optional[FallEvent]:
        """Updates countdown remaining on any pending fall and dispatches emergency alert if expired."""
        ts = now or datetime.now(timezone.utc)
        to_dispatch: Optional[FallEvent] = None

        with self._lock:
            state = self._devices.get(device_id)
            if not state or not state.active_fall:
                return None

            fall = state.active_fall
            if fall.status == FallStatus.PENDING_CONFIRMATION:
                elapsed = int((ts - fall.detected_at).total_seconds())
                remaining = max(0, fall.countdown_seconds - elapsed)
                fall.seconds_remaining = remaining

                if remaining == 0:
                    fall.status = FallStatus.CONFIRMED_EMERGENCY
                    fall.resolved_at = ts
                    to_dispatch = fall

        if to_dispatch is not None:
            dispatched, detail = firebase_service.dispatch_emergency_alert(
                to_dispatch.model_dump(mode="json"),
                uid=to_dispatch.owner_uid,
                user_token=user_token,
            )
            sos_summary = ""
            if to_dispatch.owner_uid:
                sos_ev = caretaker_service.trigger_sos(
                    to_dispatch.owner_uid,
                    SOSTriggerRequest(
                        fall_id=to_dispatch.fall_id,
                        device_id=to_dispatch.device_id,
                        trigger_source="FALL_DETECTION",
                        note=f"Confirmed fall (impact {to_dispatch.impact_g:.2f}g)",
                    ),
                    user_token=user_token,
                )
                sos_summary = f" | SOS {sos_ev.sos_id}: {sos_ev.status.value} ({len(sos_ev.receipts)} verified recipients)"
            with self._lock:
                to_dispatch.emergency_dispatched = dispatched
                to_dispatch.emergency_dispatch_detail = f"{detail}{sos_summary}"
            if to_dispatch.owner_uid:
                firebase_service.save_fall_event(
                    to_dispatch.owner_uid,
                    to_dispatch.fall_id,
                    to_dispatch.model_dump(mode="json"),
                    user_token=user_token,
                )

        return fall

    def cancel_fall(
        self,
        fall_id: str,
        owner_uid: Optional[str] = None,
        user_token: Optional[str] = None,
    ) -> Optional[FallEvent]:
        now = datetime.now(timezone.utc)
        target: Optional[FallEvent] = None
        with self._lock:
            for dev_state in self._devices.values():
                if dev_state.active_fall and dev_state.active_fall.fall_id == fall_id:
                    target = dev_state.active_fall
                    break
            if target is None:
                for evt in self._history:
                    if evt.fall_id == fall_id:
                        target = evt
                        break
            if target is None:
                return None
            if owner_uid and target.owner_uid and target.owner_uid != owner_uid:
                return None
            if owner_uid and not target.owner_uid:
                target.owner_uid = owner_uid
            target.status = FallStatus.CANCELLED
            target.seconds_remaining = 0
            target.resolved_at = now

        target_uid = owner_uid or target.owner_uid
        if target_uid:
            caretaker_service.cancel_sos(
                target_uid,
                SOSCancelRequest(
                    fall_id=target.fall_id,
                    reason="Fall detection confirmation cancelled by user",
                ),
                user_token=user_token,
            )
            firebase_service.save_fall_event(
                target_uid,
                target.fall_id,
                target.model_dump(mode="json"),
                user_token=user_token,
            )
        return target

    def confirm_fall(
        self,
        fall_id: str,
        owner_uid: Optional[str] = None,
        user_token: Optional[str] = None,
    ) -> Optional[FallEvent]:
        now = datetime.now(timezone.utc)
        target: Optional[FallEvent] = None
        with self._lock:
            for dev_state in self._devices.values():
                if dev_state.active_fall and dev_state.active_fall.fall_id == fall_id:
                    target = dev_state.active_fall
                    break
            if target is None:
                for evt in self._history:
                    if evt.fall_id == fall_id:
                        target = evt
                        break
            if target is None:
                return None
            if owner_uid and target.owner_uid and target.owner_uid != owner_uid:
                return None
            if owner_uid and not target.owner_uid:
                target.owner_uid = owner_uid

            target.status = FallStatus.CONFIRMED_EMERGENCY
            target.seconds_remaining = 0
            target.resolved_at = now

        target_uid = owner_uid or target.owner_uid
        if not target.emergency_dispatched:
            dispatched, detail = firebase_service.dispatch_emergency_alert(
                target.model_dump(mode="json"),
                uid=target_uid,
                user_token=user_token,
            )
            sos_summary = ""
            if target_uid:
                sos_ev = caretaker_service.trigger_sos(
                    target_uid,
                    SOSTriggerRequest(
                        fall_id=target.fall_id,
                        device_id=target.device_id,
                        trigger_source="FALL_DETECTION",
                        note=f"Confirmed fall (impact {target.impact_g:.2f}g)",
                    ),
                    user_token=user_token,
                )
                sos_summary = f" | SOS {sos_ev.sos_id}: {sos_ev.status.value} ({len(sos_ev.receipts)} verified recipients)"
            with self._lock:
                target.emergency_dispatched = dispatched
                target.emergency_dispatch_detail = f"{detail}{sos_summary}"

        if target_uid:
            firebase_service.save_fall_event(
                target_uid,
                target.fall_id,
                target.model_dump(mode="json"),
                user_token=user_token,
            )
        return target

    def dismiss_resolved_fall(self, device_id: str) -> None:
        with self._lock:
            state = self._devices.get(device_id)
            if state and state.active_fall and state.active_fall.status != FallStatus.PENDING_CONFIRMATION:
                state.active_fall = None

    def get_motion_telemetry(self, device_id: str) -> Dict[str, Optional[float | str]]:
        with self._lock:
            state = self._devices.get(device_id)
            if not state:
                return {
                    "accel_magnitude_g": None,
                    "gyro_magnitude_dps": None,
                    "motion_state": "Unavailable",
                }
            return {
                "accel_magnitude_g": state.last_accel_g,
                "gyro_magnitude_dps": state.last_gyro_dps,
                "motion_state": state.motion_state,
            }

    def get_fall_history(self) -> List[FallEvent]:
        with self._lock:
            return list(self._history)


fall_manager = FallDetectionManager()
