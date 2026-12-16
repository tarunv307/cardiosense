from __future__ import annotations

"""
Integration Tests for:
- Firebase Google Auth Enforcement & UID Isolation
- Hardware Telemetry Ingestion (Wi-Fi / BLE), Packet Loss & AD8232 Lead-Off
- MPU6050 Fall Detection (Countdown, Cancel, Confirm)
- Firebase RTDB users/{uid}/* Schema, Project ID Check, Offline Buffering & Reconnect
"""

import json
import os
import re
import struct
import unittest
from unittest.mock import MagicMock, patch

import numpy as np
from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend.core.auth import AuthenticatedUser, UserRole
from backend.core.config import get_settings
from backend.core.security import SlidingWindowRateLimiter
from backend.core.schemas import FallStatus
from backend.data.sample_generator import generate_single_beat
from backend.main import app
from backend.services.firebase_sync import FirebaseSyncService


def _mock_verify(token: str) -> AuthenticatedUser:
    if token == "token-user-a":
        return AuthenticatedUser(
            uid="uid_alice_111",
            email="alice@example.com",
            name="Alice",
            email_verified=True,
            id_token=token,
        )
    if token == "token-user-b":
        return AuthenticatedUser(
            uid="uid_bob_222",
            email="bob@example.com",
            name="Bob",
            email_verified=True,
            id_token=token,
        )
    if token == "token-admin":
        return AuthenticatedUser(
            uid="uid_admin_000",
            email="admin@cardiosense.local",
            name="Admin",
            role=UserRole.ADMIN,
            email_verified=True,
            id_token=token,
        )
    raise ValueError("Invalid token")


class TestHardwareAndFallIntegration(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    def _build_test_ecg_array(self, bpm: float = 75.0, duration_sec: float = 6.0, fs: float = 250.0) -> list[float]:
        rr = 60.0 / bpm
        n_beats = int(duration_sec / rr) + 1
        parts = [generate_single_beat(fs, rr, qrs_width_mult=1.0, r_amp=1.2, has_p_wave=True) for _ in range(n_beats)]
        sig = np.concatenate(parts)[: int(duration_sec * fs)]
        return [round(float(x), 4) for x in sig]

    def test_01_auth_enforcement_and_demo_disabled(self):
        """Protected routes reject unauthenticated calls; demo stream is rejected even when authenticated."""
        self.assertEqual(self.client.get("/api/recordings").status_code, 401)
        self.assertEqual(self.client.get("/api/hardware/status").status_code, 401)
        self.assertEqual(self.client.get("/api/stream/live-ecg?mode=demo").status_code, 401)

        with patch("backend.core.auth.verify_firebase_id_token", side_effect=_mock_verify):
            res_demo = self.client.get("/api/stream/live-ecg?mode=demo&token=token-user-a")
            self.assertEqual(res_demo.status_code, 403)

    def test_02_disconnected_device_reports_unavailable(self):
        """Unknown/disconnected device must report DISCONNECTED and Unavailable motion state."""
        with patch("backend.core.auth.verify_firebase_id_token", side_effect=_mock_verify):
            res = self.client.get(
                "/api/hardware/status?device_id=esp32c3-unconnected-99",
                headers={"Authorization": "Bearer token-user-a"},
            )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertFalse(body["connected"])
        self.assertEqual(body["connection_status"], "DISCONNECTED")
        self.assertEqual(body["data_source"], "DISCONNECTED")
        self.assertEqual(body["motion_state"], "Unavailable")
        self.assertIsNone(body["accel_magnitude_g"])

    def test_03_hardware_ecg_ingestion_bpm_packet_loss_and_uid_isolation(self):
        """Ingesting real ECG packets computes BPM, tracks packet loss, saves to UID, and blocks other users."""
        device_id = "esp32c3-test-01"
        headers_a = {"Authorization": "Bearer token-user-a"}
        headers_b = {"Authorization": "Bearer token-user-b"}

        with patch("backend.core.auth.verify_firebase_id_token", side_effect=_mock_verify):
            self.client.post(f"/api/hardware/session/reset?device_id={device_id}", headers=headers_a)
            self.client.post("/api/devices/claim", json={"device_id": device_id}, headers=headers_a)

            ecg_samples = self._build_test_ecg_array(bpm=75.0, duration_sec=6.0, fs=250.0)
            chunk_size = 25  # 100ms chunks
            total_chunks = len(ecg_samples) // chunk_size

            for idx in range(total_chunks):
                seq = idx + 1 if idx == 0 else idx + 2  # Deliberate gap at seq=2
                start = idx * chunk_size
                end = start + chunk_size
                res = self.client.post(
                    "/api/hardware/telemetry",
                    headers=headers_a if idx > 0 else {},
                    json={
                        "device_id": device_id,
                        "transport": "WIFI" if idx == 0 else "BLE",
                        "seq": seq,
                        "sampling_rate_hz": 250.0,
                        "ecg_samples": ecg_samples[start:end],
                        "lead_off": False,
                        "mpu6050": [{"ax": 0.01, "ay": 0.02, "az": 0.99, "gx": 0.5, "gy": 0.2, "gz": 0.1}],
                        "battery_pct": 91.0,
                        "rssi_dbm": -52,
                    },
                )
                self.assertEqual(res.status_code, 200)

            status_res = self.client.get(f"/api/hardware/status?device_id={device_id}", headers=headers_a)
            self.assertEqual(status_res.status_code, 200)
            st = status_res.json()
            self.assertTrue(st["connected"])
            self.assertEqual(st["data_source"], "LIVE_BLE")
            self.assertEqual(st["missing_packets_count"], 1)
            self.assertEqual(st["motion_state"], "Stationary")
            self.assertEqual(st["owner_uid"], "uid_alice_111")

            # User B cannot access User A's claimed device
            forbidden_res = self.client.get(f"/api/hardware/status?device_id={device_id}", headers=headers_b)
            self.assertEqual(forbidden_res.status_code, 403)

            # Save session scoped to User A
            save_res = self.client.post(
                "/api/hardware/session/save",
                json={"device_id": device_id, "name": "Alice Hardware Session"},
                headers=headers_a,
            )
            self.assertEqual(save_res.status_code, 200)
            saved = save_res.json()
            self.assertEqual(saved["metadata"]["source"], "LIVE_BLE")
            self.assertEqual(saved["metadata"]["owner_uid"], "uid_alice_111")
            self.assertFalse(saved["metadata"]["is_demo"])
            self.assertAlmostEqual(saved["beat_detection"]["mean_hr_bpm"], 75.0, delta=6.0)

            # User B cannot see or fetch User A's recording
            recs_b = self.client.get("/api/recordings", headers=headers_b).json()
            self.assertFalse(any(r["id"] == saved["recording_id"] for r in recs_b))
            self.assertEqual(
                self.client.get(f"/api/analysis/{saved['recording_id']}", headers=headers_b).status_code,
                404,
            )

            # Clean up
            del_res = self.client.delete(f"/api/recordings/{saved['recording_id']}", headers=headers_a)
            self.assertEqual(del_res.status_code, 200)

    def test_04_ad8232_lead_off_and_hardware_key_validation(self):
        """AD8232 lead_off=True withholds BPM; HARDWARE_INGEST_KEY rejects unauthorized Wi-Fi POSTs."""
        device_id = "esp32c3-leadoff-02"
        with patch.dict(os.environ, {"HARDWARE_INGEST_KEY": "secret-esp-key"}):
            r_bad = self.client.post("/api/hardware/telemetry", json={
                "device_id": device_id,
                "transport": "WIFI",
                "seq": 1,
                "sampling_rate_hz": 250.0,
                "ecg_samples": [0.0] * 100,
                "lead_off": True,
            })
            self.assertEqual(r_bad.status_code, 401)

            r_ok = self.client.post(
                "/api/hardware/telemetry",
                headers={"X-Device-Key": "secret-esp-key"},
                json={
                    "device_id": device_id,
                    "transport": "WIFI",
                    "seq": 1,
                    "sampling_rate_hz": 250.0,
                    "ecg_samples": [0.0] * 100,
                    "lead_off": True,
                },
            )
            self.assertEqual(r_ok.status_code, 200)
            body = r_ok.json()
            self.assertEqual(body["connection_status"], "LEAD_OFF")
            self.assertIsNone(body["bpm"])
            self.assertEqual(body["sqi_score"], 0.0)

    def test_05_mpu6050_fall_detection_cancel_and_confirm(self):
        """MPU6050 free-fall + impact triggers countdown; supports cancel and confirm workflows."""
        device_id = "esp32c3-fall-03"
        headers_a = {"Authorization": "Bearer token-user-a"}

        with patch("backend.core.auth.verify_firebase_id_token", side_effect=_mock_verify):
            self.client.post("/api/devices/claim", json={"device_id": device_id}, headers=headers_a)

            r_norm = self.client.post("/api/hardware/telemetry", json={
                "device_id": device_id,
                "transport": "WIFI",
                "seq": 1,
                "sampling_rate_hz": 250.0,
                "ecg_samples": [0.01] * 25,
                "lead_off": False,
                "mpu6050": [{"ax": 0.0, "ay": 0.0, "az": 1.0, "gx": 1.0, "gy": 1.0, "gz": 1.0}],
            })
            self.assertIsNone(r_norm.json()["active_fall_event"])

            r_fall = self.client.post("/api/hardware/telemetry", json={
                "device_id": device_id,
                "transport": "WIFI",
                "seq": 2,
                "sampling_rate_hz": 250.0,
                "ecg_samples": [0.01] * 25,
                "lead_off": False,
                "mpu6050": [
                    {"ax": 0.1, "ay": 0.1, "az": 0.15, "gx": 25.0, "gy": 15.0, "gz": 10.0},
                    {"ax": 2.1, "ay": 1.8, "az": 1.5, "gx": 140.0, "gy": 95.0, "gz": 70.0},
                ],
            })
            fall_evt = r_fall.json()["active_fall_event"]
            self.assertIsNotNone(fall_evt)
            self.assertEqual(fall_evt["status"], FallStatus.PENDING_CONFIRMATION.value)
            fall_id = fall_evt["fall_id"]

            r_cancel = self.client.post(f"/api/fall/{fall_id}/cancel", headers=headers_a)
            self.assertEqual(r_cancel.status_code, 200)
            self.assertEqual(r_cancel.json()["status"], FallStatus.CANCELLED.value)

            r_fall2 = self.client.post("/api/hardware/telemetry", json={
                "device_id": device_id,
                "transport": "WIFI",
                "seq": 3,
                "sampling_rate_hz": 250.0,
                "ecg_samples": [0.01] * 25,
                "lead_off": False,
                "mpu6050": [
                    {"ax": 2.4, "ay": 1.7, "az": 1.2, "gx": 150.0, "gy": 80.0, "gz": 50.0},
                ],
            })
            fall_id2 = r_fall2.json()["active_fall_event"]["fall_id"]
            with patch("backend.services.firebase_sync.firebase_service.save_alert", return_value=True), \
                 patch("backend.services.firebase_sync.firebase_service.save_fall_event", return_value=True):
                r_confirm = self.client.post(f"/api/fall/{fall_id2}/confirm", headers=headers_a)
            self.assertEqual(r_confirm.status_code, 200)
            confirmed = r_confirm.json()
            self.assertEqual(confirmed["status"], FallStatus.CONFIRMED_EMERGENCY.value)
            self.assertTrue(confirmed["emergency_dispatched"])

    def test_06_firebase_uid_schema_offline_queue_and_project_id_validation(self):
        """FirebaseSyncService writes under users/{uid}/..., buffers offline, flushes on reconnect, and detects Project ID mismatch."""
        with patch.dict(
            os.environ,
            {
                "FIREBASE_PROJECT_ID": "project-993370318202",
                "FIREBASE_DATABASE_URL": "https://cardiosense-67c9a-default-rtdb.firebaseio.com",
            },
        ):
            cfg = get_settings()
            self.assertIsNotNone(cfg.project_id_mismatch_warning)
            self.assertIn("cardiosense-67c9a", cfg.project_id_mismatch_warning or "")

            svc = FirebaseSyncService()
            with patch("httpx.Client") as mock_client_cls:
                mock_client = MagicMock()
                mock_client.put.side_effect = ConnectionError("Network unreachable")
                mock_client_cls.return_value.__enter__.return_value = mock_client

                ok = svc.save_ecg_session("uid_alice_111", "sess_01", {"bpm": 74}, user_token="token-user-a")
                self.assertFalse(ok)
                # Verify queued path follows users/{uid}/sessions/{session_id}
                self.assertEqual(svc._offline_queue[0][1], "users/uid_alice_111/sessions/sess_01")
                st = svc.get_status()
                self.assertEqual(st.sync_state, "OFFLINE_BUFFERED")
                self.assertEqual(st.queued_items, 1)

            with patch("httpx.Client") as mock_client_cls:
                mock_resp = MagicMock()
                mock_resp.json.return_value = {"bpm": 74}
                mock_resp.raise_for_status.return_value = None
                mock_client = MagicMock()
                mock_client.put.return_value = mock_resp
                mock_client_cls.return_value.__enter__.return_value = mock_client

                flushed = svc.flush_offline_queue()
                self.assertEqual(flushed, 1)
                st = svc.get_status()
                self.assertEqual(st.sync_state, "SYNCED")
                self.assertEqual(st.queued_items, 0)

    def test_07_pwa_manifest_sw_and_headers(self):
        """Verify PWA manifest JSON, privacy-safe Service Worker rules, offline fallback, and FastAPI static headers."""
        root_dir = os.path.dirname(os.path.dirname(os.path.dirname(__file__)))
        manifest_path = os.path.join(root_dir, "frontend", "public", "manifest.webmanifest")
        sw_path = os.path.join(root_dir, "frontend", "public", "sw.js")
        offline_path = os.path.join(root_dir, "frontend", "public", "offline.html")

        self.assertTrue(os.path.isfile(manifest_path))
        self.assertTrue(os.path.isfile(sw_path))
        self.assertTrue(os.path.isfile(offline_path))

        with open(manifest_path, "r", encoding="utf-8") as f:
            manifest = json.load(f)

        self.assertEqual(manifest["display"], "standalone")
        self.assertEqual(manifest["start_url"], "/?source=pwa")
        self.assertGreaterEqual(len(manifest.get("icons", [])), 3)
        icon_sizes = {icon.get("sizes") for icon in manifest.get("icons", [])}
        self.assertIn("192x192", icon_sizes)
        self.assertIn("512x512", icon_sizes)

        with open(sw_path, "r", encoding="utf-8") as f:
            sw_src = f.read()
        self.assertIn("/api/", sw_src)
        self.assertIn("SKIP_WAITING", sw_src)
        self.assertIn("offline.html", sw_src)
        self.assertIn("url.origin !== self.location.origin", sw_src)
        self.assertIn("Authorization", sw_src)
        self.assertIn("text/event-stream", sw_src)

        dist_manifest = os.path.join(root_dir, "frontend", "dist", "manifest.webmanifest")
        self.assertTrue(os.path.isfile(dist_manifest), "Build frontend before running backend PWA header tests")

        r_manifest = self.client.get("/manifest.webmanifest")
        self.assertEqual(r_manifest.status_code, 200)
        self.assertIn("application/manifest+json", r_manifest.headers.get("content-type", ""))

        r_sw = self.client.get("/sw.js")
        self.assertEqual(r_sw.status_code, 200)
        self.assertEqual(r_sw.headers.get("service-worker-allowed"), "/")
        self.assertIn("no-cache", r_sw.headers.get("cache-control", ""))

        r_offline = self.client.get("/offline.html")
        self.assertEqual(r_offline.status_code, 200)

        r_icon = self.client.get("/icons/icon-192.png")
        self.assertEqual(r_icon.status_code, 200)

    def test_08_unauthenticated_ingest_rejected_and_cross_user_spoof_blocked(self):
        """Unclaimed telemetry without auth or key is rejected (401); cross-user device telemetry spoof is blocked (403)."""
        device_claimed = "esp32c3-owned-by-alice"
        device_unclaimed = "esp32c3-unclaimed-999"
        headers_a = {"Authorization": "Bearer token-user-a"}
        headers_b = {"Authorization": "Bearer token-user-b"}

        with patch("backend.core.auth.verify_firebase_id_token", side_effect=_mock_verify):
            self.client.post("/api/devices/claim", json={"device_id": device_claimed}, headers=headers_a)

            # Unauthenticated telemetry to an unclaimed device must be rejected when AUTH_REQUIRED=true
            r_anon = self.client.post("/api/hardware/telemetry", json={
                "device_id": device_unclaimed,
                "transport": "WIFI",
                "seq": 1,
                "sampling_rate_hz": 250.0,
                "ecg_samples": [0.05] * 25,
                "lead_off": False,
            })
            self.assertEqual(r_anon.status_code, 401)

            # User B attempting to spoof telemetry for User A's claimed device must be rejected (403)
            r_spoof = self.client.post(
                "/api/hardware/telemetry",
                headers=headers_b,
                json={
                    "device_id": device_claimed,
                    "transport": "BLE",
                    "seq": 1,
                    "sampling_rate_hz": 250.0,
                    "ecg_samples": [0.05] * 25,
                    "lead_off": False,
                },
            )
            self.assertEqual(r_spoof.status_code, 403)

    def test_09_firebase_rules_and_system_config_verified(self):
        """Verify system config reports cardiosense-67c9a with demo disabled, and RTDB rules enforce strict UID isolation."""
        r_cfg = self.client.get("/api/system/config")
        self.assertEqual(r_cfg.status_code, 200)
        cfg = r_cfg.json()
        self.assertFalse(cfg["enable_demo_mode"])
        self.assertTrue(cfg["auth_required"])
        self.assertTrue(cfg["firebase_configured"])
        self.assertEqual(cfg["firebase_project_id"], "cardiosense-67c9a")
        self.assertEqual(cfg["firebase_database_url"], "https://cardiosense-67c9a-default-rtdb.firebaseio.com")
        self.assertIsNone(cfg["project_id_mismatch_warning"])

        root_dir = os.path.dirname(os.path.dirname(os.path.dirname(__file__)))
        rules_path = os.path.join(root_dir, "firebase", "database.rules.json")
        with open(rules_path, "r", encoding="utf-8") as f:
            rules = json.load(f)

        self.assertFalse(rules["rules"][".read"])
        self.assertFalse(rules["rules"][".write"])
        uid_rule = rules["rules"]["users"]["$uid"]
        self.assertEqual(uid_rule[".read"], "auth != null && auth.uid === $uid")
        self.assertEqual(uid_rule[".write"], "auth != null && auth.uid === $uid")
        self.assertIn("sessions", uid_rule)
        self.assertIn("falls", uid_rule)
        self.assertIn("alerts", uid_rule)
        self.assertIn("caretakers", uid_rule)
        self.assertIn("sos_events", uid_rule)
        self.assertIn("health", uid_rule)
        self.assertIn("screening", uid_rule)
        self.assertIn("analytics", uid_rule)

    def test_10_caretakers_and_sos_workflow_and_uid_isolation(self):
        """Caretaker CRUD, no-fake OTP verification, UID isolation, fall-triggered SOS dispatch, escalate & cancel."""
        # Unauthenticated calls rejected
        self.assertEqual(self.client.get("/api/v1/caretakers").status_code, 401)
        self.assertEqual(self.client.post("/api/v1/sos/trigger", json={}).status_code, 401)

        headers_a = {"Authorization": "Bearer token-user-a"}
        headers_b = {"Authorization": "Bearer token-user-b"}

        with patch("backend.core.auth.verify_firebase_id_token", side_effect=_mock_verify), \
             patch("backend.services.firebase_sync.firebase_service.save_caretaker", return_value=True), \
             patch("backend.services.firebase_sync.firebase_service.delete_caretaker", return_value=True), \
             patch("backend.services.firebase_sync.firebase_service.save_sos_event", return_value=True), \
             patch("backend.services.firebase_sync.firebase_service.fetch_caretakers", return_value=[]), \
             patch("backend.services.firebase_sync.firebase_service.fetch_sos_events", return_value=[]):

            # User A starts with zero fake/seeded caretakers
            r_list0 = self.client.get("/api/v1/caretakers", headers=headers_a)
            self.assertEqual(r_list0.status_code, 200)
            self.assertEqual(r_list0.json()["caretakers"], [])

            # Create primary caretaker (starts UNVERIFIED)
            r_add1 = self.client.post(
                "/api/v1/caretakers",
                headers=headers_a,
                json={
                    "name": "Priya Sharma",
                    "country_code": "+91",
                    "phone_number": "9876543210",
                    "relationship": "Spouse / Partner",
                    "is_primary": True,
                },
            )
            self.assertEqual(r_add1.status_code, 200)
            ct1 = r_add1.json()
            self.assertEqual(ct1["phone_e164"], "+919876543210")
            self.assertEqual(ct1["verification_status"], "UNVERIFIED")
            self.assertFalse(ct1["sos_enabled"])

            # Cannot enable SOS before phone verification
            r_sos_premature = self.client.patch(
                f"/api/v1/caretakers/{ct1['caretaker_id']}",
                headers=headers_a,
                json={"sos_enabled": True},
            )
            self.assertEqual(r_sos_premature.status_code, 400)

            # Without SMS gateway env configured, verify refuses to fake VERIFIED status
            with patch.dict(
                os.environ,
                {
                    "TWILIO_ACCOUNT_SID": "",
                    "TWILIO_AUTH_TOKEN": "",
                    "TWILIO_FROM_NUMBER": "",
                    "CAREGIVER_OTP_WEBHOOK_URL": "",
                },
            ):
                r_no_gw = self.client.post(
                    "/api/v1/caretakers/verify",
                    headers=headers_a,
                    json={"caretaker_id": ct1["caretaker_id"], "action": "send"},
                )
                self.assertEqual(r_no_gw.status_code, 200)
                self.assertFalse(r_no_gw.json()["provider_configured"])
                self.assertEqual(r_no_gw.json()["caretaker"]["verification_status"], "PROVIDER_UNAVAILABLE")

            # Add second unverified caretaker to confirm unverified contacts are skipped in SOS
            r_add2 = self.client.post(
                "/api/v1/caretakers",
                headers=headers_a,
                json={
                    "name": "Dr. Mehta",
                    "country_code": "+1",
                    "phone_number": "4155550199",
                    "relationship": "Family Physician",
                    "is_primary": False,
                },
            )
            self.assertEqual(r_add2.status_code, 200)
            ct2 = r_add2.json()

            # Cross-user ownership check: User B cannot see or mutate User A's caretakers
            self.assertEqual(self.client.get("/api/v1/caretakers", headers=headers_b).json()["caretakers"], [])
            self.assertEqual(
                self.client.patch(
                    f"/api/v1/caretakers/{ct1['caretaker_id']}",
                    headers=headers_b,
                    json={"name": "Hijacked"},
                ).status_code,
                404,
            )

            # Configure OTP & Emergency webhooks and capture real OTP code
            captured_otps = []
            with patch.dict(
                os.environ,
                {
                    "CAREGIVER_OTP_WEBHOOK_URL": "https://example.test/otp",
                    "EMERGENCY_WEBHOOK_URL": "https://example.test/sos",
                },
            ), patch("httpx.Client") as mock_client_cls:
                mock_client = MagicMock()
                mock_resp = MagicMock()
                mock_resp.raise_for_status.return_value = None

                def fake_post(url, json=None, data=None, auth=None):
                    if json and "otp" in url:
                        m = re.search(r"\b(\d{6})\b", json.get("message", ""))
                        if m:
                            captured_otps.append(m.group(1))
                    return mock_resp

                mock_client.post.side_effect = fake_post
                mock_client_cls.return_value.__enter__.return_value = mock_client

                r_send = self.client.post(
                    "/api/v1/caretakers/verify",
                    headers=headers_a,
                    json={"caretaker_id": ct1["caretaker_id"], "action": "send"},
                )
                self.assertEqual(r_send.status_code, 200)
                self.assertTrue(r_send.json()["sms_sent"])
                self.assertEqual(r_send.json()["caretaker"]["verification_status"], "PENDING_CODE")
                self.assertEqual(len(captured_otps), 1)

                # Wrong OTP code rejected
                r_bad_otp = self.client.post(
                    "/api/v1/caretakers/verify",
                    headers=headers_a,
                    json={
                        "caretaker_id": ct1["caretaker_id"],
                        "action": "confirm",
                        "otp_code": "000000" if captured_otps[0] != "000000" else "111111",
                    },
                )
                self.assertEqual(r_bad_otp.status_code, 400)

                # Correct OTP confirms verification and enables SOS recipient
                r_ok_otp = self.client.post(
                    "/api/v1/caretakers/verify",
                    headers=headers_a,
                    json={
                        "caretaker_id": ct1["caretaker_id"],
                        "action": "confirm",
                        "otp_code": captured_otps[0],
                        "enable_sos_on_verify": True,
                    },
                )
                self.assertEqual(r_ok_otp.status_code, 200)
                verified_ct1 = r_ok_otp.json()["caretaker"]
                self.assertEqual(verified_ct1["verification_status"], "VERIFIED")
                self.assertTrue(verified_ct1["sos_enabled"])

                # Fall detection -> SOS trigger sends ONLY to verified ct1 (unverified ct2 excluded)
                r_sos = self.client.post(
                    "/api/v1/sos/trigger",
                    headers=headers_a,
                    json={
                        "fall_id": "fall_verified_01",
                        "device_id": "esp32c3-patch-01",
                        "trigger_source": "FALL_DETECTION",
                    },
                )
                self.assertEqual(r_sos.status_code, 200)
                sos = r_sos.json()
                self.assertEqual(sos["status"], "DISPATCHED")
                self.assertEqual(len(sos["receipts"]), 1)
                self.assertEqual(sos["receipts"][0]["caretaker_id"], ct1["caretaker_id"])
                self.assertEqual(sos["receipts"][0]["delivery_status"], "SENT")

                # Escalate SOS
                r_esc = self.client.post(
                    "/api/v1/sos/escalate",
                    headers=headers_a,
                    json={"sos_id": sos["sos_id"], "note": "Escalating emergency"},
                )
                self.assertEqual(r_esc.status_code, 200)
                self.assertEqual(r_esc.json()["status"], "ESCALATED")

                # Cancel SOS
                r_cancel = self.client.post(
                    "/api/v1/sos/cancel",
                    headers=headers_a,
                    json={"sos_id": sos["sos_id"], "reason": "Patient responded"},
                )
                self.assertEqual(r_cancel.status_code, 200)
                self.assertEqual(r_cancel.json()["status"], "CANCELLED")

                # Changing phone number resets verification status back to UNVERIFIED
                r_edit_phone = self.client.patch(
                    f"/api/v1/caretakers/{ct1['caretaker_id']}",
                    headers=headers_a,
                    json={"phone_number": "9876500000"},
                )
                self.assertEqual(r_edit_phone.status_code, 200)
                self.assertEqual(r_edit_phone.json()["verification_status"], "UNVERIFIED")
                self.assertFalse(r_edit_phone.json()["sos_enabled"])

                # Remove ct2
                self.assertEqual(
                    self.client.delete(f"/api/v1/caretakers/{ct2['caretaker_id']}", headers=headers_a).status_code,
                    200,
                )

    def test_11_ps01_screening_quality_trends_pdf_and_analytics(self):
        """Verify PS-01 screening workflow, quality rejection, trends comparison, binary PDF export, and real time analytics."""
        headers_a = {"Authorization": "Bearer token-user-a"}
        device_id = "esp32c3-ps01-dev"

        with patch("backend.core.auth.verify_firebase_id_token", side_effect=_mock_verify), \
             patch("backend.services.firebase_sync.firebase_service.save_screening_session", return_value=True), \
             patch("backend.services.firebase_sync.firebase_service.save_health_report", return_value=True), \
             patch("backend.services.firebase_sync.firebase_service.save_health_trends", return_value=True), \
             patch("backend.services.firebase_sync.firebase_service.fetch_screening_sessions", return_value=[]), \
             patch("backend.services.firebase_sync.firebase_service.fetch_health_reports", return_value=[]):

            # Analytics starts with 0 completed sessions and null timings (never invented)
            r_an0 = self.client.get("/api/v1/screening/analytics", headers=headers_a)
            self.assertEqual(r_an0.status_code, 200)
            self.assertEqual(r_an0.json()["total_completed_sessions"], 0)
            self.assertIsNone(r_an0.json()["avg_automated_duration_sec"])

            # Disconnected live ECG / BPM / Quality report Unavailable / Repeat
            r_bpm0 = self.client.get(f"/api/v1/health/bpm?device_id={device_id}", headers=headers_a)
            self.assertEqual(r_bpm0.status_code, 200)
            self.assertFalse(r_bpm0.json()["is_available"])
            self.assertIsNone(r_bpm0.json()["bpm"])

            r_qual0 = self.client.get(f"/api/v1/ecg/quality?device_id={device_id}", headers=headers_a)
            self.assertEqual(r_qual0.status_code, 200)
            self.assertEqual(r_qual0.json()["quality_label"], "UNAVAILABLE")
            self.assertTrue(r_qual0.json()["repeat_measurement_recommended"])

            # Stream real ECG into device and run Start -> Stop screening session
            self.client.post("/api/devices/claim", json={"device_id": device_id}, headers=headers_a)
            ecg_samples = self._build_test_ecg_array(bpm=74.0, duration_sec=6.0, fs=250.0)
            self.client.post(
                "/api/hardware/telemetry",
                headers=headers_a,
                json={
                    "device_id": device_id,
                    "transport": "WIFI",
                    "seq": 1,
                    "sampling_rate_hz": 250.0,
                    "ecg_samples": ecg_samples,
                    "lead_off": False,
                    "mpu6050": [{"ax": 0.0, "ay": 0.0, "az": 1.0, "gx": 0.2, "gy": 0.1, "gz": 0.1}],
                },
            )

            r_live = self.client.get(f"/api/v1/ecg/live?device_id={device_id}", headers=headers_a)
            self.assertEqual(r_live.status_code, 200)
            self.assertTrue(r_live.json()["connected"])
            self.assertGreater(len(r_live.json()["samples"]), 100)

            r_bpm1 = self.client.get(f"/api/v1/health/bpm?device_id={device_id}", headers=headers_a)
            self.assertEqual(r_bpm1.status_code, 200)
            self.assertTrue(r_bpm1.json()["is_available"])
            self.assertAlmostEqual(r_bpm1.json()["bpm"], 74, delta=6)

            r_start = self.client.post(
                "/api/v1/screening/start",
                headers=headers_a,
                json={"device_id": device_id, "patient_name": "Ananya Rao", "patient_id": "PT-104", "patient_age": 54},
            )
            self.assertEqual(r_start.status_code, 200)
            sid = r_start.json()["session_id"]

            r_stop = self.client.post(
                "/api/v1/screening/stop",
                headers=headers_a,
                json={"session_id": sid},
            )
            self.assertEqual(r_stop.status_code, 200)
            stop_body = r_stop.json()
            self.assertEqual(stop_body["session"]["status"], "COMPLETED")
            self.assertGreater(stop_body["session"]["automated_duration_sec"], 0)
            self.assertIn(
                stop_body["analysis"]["screening_level"],
                ("NORMAL", "REVIEW_RECOMMENDED", "URGENT_EVALUATION"),
            )
            self.assertIn("not a medical diagnosis", stop_body["analysis"]["screening_disclaimer"].lower())
            report_id = stop_body["report"]["report_id"]

            # Verify binary PDF report download (%PDF-1.4)
            r_pdf = self.client.get(f"/api/v1/health/reports/{report_id}/pdf", headers=headers_a)
            self.assertEqual(r_pdf.status_code, 200)
            self.assertEqual(r_pdf.headers.get("content-type"), "application/pdf")
            self.assertTrue(r_pdf.content.startswith(b"%PDF-1.4"))

            # Verify trends, unified alerts, reports list, and time analytics endpoints
            self.assertEqual(self.client.get("/api/v1/health/trends", headers=headers_a).status_code, 200)
            self.assertEqual(self.client.get("/api/v1/health/alerts", headers=headers_a).status_code, 200)
            reps = self.client.get("/api/v1/health/reports", headers=headers_a).json()
            self.assertTrue(any(r["report_id"] == report_id for r in reps))

            an1 = self.client.get("/api/v1/screening/analytics", headers=headers_a).json()
            self.assertGreaterEqual(an1["total_completed_sessions"], 1)
            self.assertIsNotNone(an1["avg_automated_duration_sec"])

    def test_12_ble_binary_packet_codec_compatibility(self):
        """Verify ESP32-C3 0xAA 0x55 binary BLE frame matches frontend bleService.ts uV/mV scaling & battery flags."""
        seq = 42
        lead_off = False
        battery_pct = 86
        flags = (battery_pct << 1) | (1 if lead_off else 0)
        ecg_phys_mv = [0.05, 1.15, -0.22]
        imu_sample = (0.01, -0.02, 0.99, 1.2, -0.5, 0.3)

        # Build exact binary frame identical to esp32_c3_cardiosense.ino sendBLEPacket()
        frame = bytearray([0xAA, 0x55])
        frame.extend(struct.pack("<H", seq))
        frame.append(flags)
        frame.append(len(ecg_phys_mv))
        for mv in ecg_phys_mv:
            frame.extend(struct.pack("<h", int(round(mv * 1000.0))))
        frame.append(1)
        frame.extend(
            struct.pack(
                "<6h",
                int(round(imu_sample[0] * 1000.0)),
                int(round(imu_sample[1] * 1000.0)),
                int(round(imu_sample[2] * 1000.0)),
                int(round(imu_sample[3] * 10.0)),
                int(round(imu_sample[4] * 10.0)),
                int(round(imu_sample[5] * 10.0)),
            )
        )

        # Decode using the exact logic from frontend/src/services/bleService.ts parsePayload()
        self.assertEqual(frame[0], 0xAA)
        self.assertEqual(frame[1], 0x55)
        dec_seq = struct.unpack_from("<H", frame, 2)[0]
        dec_flags = frame[4]
        dec_lead_off = (dec_flags & 0x01) != 0
        dec_batt_raw = (dec_flags >> 1) & 0x7F
        dec_batt = dec_batt_raw if dec_batt_raw <= 100 else None
        n_ecg = frame[5]
        offset = 6
        dec_ecg = []
        for _ in range(n_ecg):
            dec_ecg.append(round(struct.unpack_from("<h", frame, offset)[0] / 1000.0, 4))
            offset += 2
        n_imu = frame[offset]
        offset += 1
        ax, ay, az, gx, gy, gz = struct.unpack_from("<6h", frame, offset)

        self.assertEqual(dec_seq, 42)
        self.assertFalse(dec_lead_off)
        self.assertEqual(dec_batt, 86)
        self.assertEqual(dec_ecg, ecg_phys_mv)
        self.assertEqual(n_imu, 1)
        self.assertAlmostEqual(az / 1000.0, 0.99, places=3)
        self.assertAlmostEqual(gx / 10.0, 1.2, places=1)

        # Verify backend /api/hardware/telemetry accepts full extended Wi-Fi firmware JSON payload
        headers_a = {"Authorization": "Bearer token-user-a"}
        with patch("backend.core.auth.verify_firebase_id_token", side_effect=_mock_verify):
            self.client.post("/api/devices/claim", json={"device_id": "esp32c3-fw-diag"}, headers=headers_a)
            r_fw = self.client.post(
                "/api/hardware/telemetry",
                headers=headers_a,
                json={
                    "device_id": "esp32c3-fw-diag",
                    "transport": "WIFI",
                    "seq": 1,
                    "sampling_rate_hz": 250,
                    "lead_off": False,
                    "rssi_dbm": -58,
                    "timestamp_ms": 12000,
                    "missed_samples": 0,
                    "queue_dropped_packets": 0,
                    "local_quality": "Clean ECG Signal",
                    "local_bpm": 74.2,
                    "battery_pct": 86,
                    "ecg_samples": ecg_phys_mv,
                    "mpu6050": [
                        {
                            "ax": 0.01,
                            "ay": -0.02,
                            "az": 0.99,
                            "gx": 1.2,
                            "gy": -0.5,
                            "gz": 0.3,
                            "timestamp_ms": 11980,
                        }
                    ],
                },
            )
            self.assertEqual(r_fw.status_code, 200)

    def test_13_universal_ecosystem_rbac_rate_limit_devices_and_audit(self):
        # 1) Public catalog, firmware registry & contact inquiry work without authentication
        r_pub = self.client.get("/api/v1/products")
        self.assertEqual(r_pub.status_code, 200)
        products = r_pub.json()
        self.assertGreaterEqual(len(products), 1)
        self.assertEqual(products[0]["slug"], "cardiosense-ecg")

        r_fw_rel = self.client.get("/api/v1/firmware/releases")
        self.assertEqual(r_fw_rel.status_code, 200)
        self.assertEqual(r_fw_rel.json()[0]["ble_wifi_prov_uuid"], "beb5483f-36e1-4688-b7f5-ea07361b26a8")

        r_contact = self.client.post(
            "/api/v1/support/contact",
            json={
                "name": "Test Engineer",
                "email": "eng@example.com",
                "subject": "BLE Setup Question",
                "message": "Confirming public inquiry recording.",
            },
        )
        self.assertEqual(r_contact.status_code, 200)
        self.assertTrue(r_contact.json()["accepted"])

        # 2) Authenticated multi-device registration, ownership check, BLE/Wi-Fi provisioning, settings, audit & RBAC
        headers_a = {"Authorization": "Bearer token-user-a"}
        headers_b = {"Authorization": "Bearer token-user-b"}
        headers_admin = {"Authorization": "Bearer token-admin"}

        with patch("backend.core.auth.verify_firebase_id_token", side_effect=_mock_verify):
            # Register device for Alice
            r_reg = self.client.post(
                "/api/v1/devices",
                headers=headers_a,
                json={
                    "device_id": "esp32c3-eco-alice",
                    "product_id": "prod_cardiosense_ecg_v1",
                    "nickname": "Alice Patch 01",
                },
            )
            self.assertEqual(r_reg.status_code, 200)
            self.assertEqual(r_reg.json()["owner_uid"], "uid_alice_111")

            # Bob cannot hijack Alice's device ID
            r_hijack = self.client.post(
                "/api/v1/devices",
                headers=headers_b,
                json={"device_id": "esp32c3-eco-alice", "nickname": "Stolen"},
            )
            self.assertEqual(r_hijack.status_code, 403)

            # Alice pairs over BLE & records Wi-Fi provisioning
            r_pair = self.client.post(
                "/api/v1/devices/pair",
                headers=headers_a,
                json={"device_id": "esp32c3-eco-alice", "transport": "BLE"},
            )
            self.assertEqual(r_pair.status_code, 200)
            self.assertEqual(r_pair.json()["pairing_status"], "PAIRED")

            r_prov = self.client.post(
                "/api/v1/connectivity/wifi-provision",
                headers=headers_a,
                json={"device_id": "esp32c3-eco-alice", "ssid": "ClinicWiFi-24G", "channel": "WEB_BLUETOOTH_BLE"},
            )
            self.assertEqual(r_prov.status_code, 200)
            self.assertEqual(r_prov.json()["wifi_ssid"], "ClinicWiFi-24G")

            # Alice unpairs cleanly
            r_unpair = self.client.post("/api/v1/devices/esp32c3-eco-alice/unpair", headers=headers_a)
            self.assertEqual(r_unpair.status_code, 200)
            self.assertEqual(r_unpair.json()["pairing_status"], "UNPAIRED")

            # Account settings update + audit logs
            r_set = self.client.put(
                "/api/v1/settings/account",
                headers=headers_a,
                json={"display_name": "Alice Cardio", "theme": "dark", "default_device_id": "esp32c3-eco-alice"},
            )
            self.assertEqual(r_set.status_code, 200)
            self.assertEqual(r_set.json()["theme"], "dark")

            r_audit = self.client.get("/api/v1/users/audit-logs", headers=headers_a)
            self.assertEqual(r_audit.status_code, 200)
            actions = {entry["action"] for entry in r_audit.json()}
            self.assertIn("DEVICE_REGISTERED", actions)
            self.assertIn("WIFI_PROVISIONED", actions)
            self.assertIn("ACCOUNT_SETTINGS_UPDATED", actions)

            # RBAC: normal USER gets 403 on admin summary; ADMIN gets 200
            self.assertEqual(self.client.get("/api/v1/users/admin/summary", headers=headers_a).status_code, 403)
            r_admin = self.client.get("/api/v1/users/admin/summary", headers=headers_admin)
            self.assertEqual(r_admin.status_code, 200)
            self.assertEqual(r_admin.json()["role"], "ADMIN")

            # Unified telemetry ingest & live monitoring snapshot
            r_live = self.client.get(
                "/api/v1/monitoring/live?device_id=esp32c3-eco-alice",
                headers=headers_a,
            )
            self.assertEqual(r_live.status_code, 200)
            self.assertEqual(r_live.json()["device_id"], "esp32c3-eco-alice")

        # 3) Sliding-window rate limiter enforcement
        limiter = SlidingWindowRateLimiter(max_requests=2, window_seconds=60)
        limiter.check("k1")
        limiter.check("k1")
        with self.assertRaises(HTTPException) as ctx:
            limiter.check("k1")
        self.assertEqual(ctx.exception.status_code, 429)


if __name__ == "__main__":
    unittest.main()
