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
import unittest
from unittest.mock import MagicMock, patch

import numpy as np
from fastapi.testclient import TestClient

from backend.core.auth import AuthenticatedUser
from backend.core.config import get_settings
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


if __name__ == "__main__":
    unittest.main()
