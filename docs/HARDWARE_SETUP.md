# CardioSense Hardware Setup Guide (ESP32-C3 + AD8232 + MPU6050)

> **CRITICAL ELECTRICAL & CLINICAL SAFETY NOTICE**
> Battery-powered operation alone does **not** establish medical-grade electrical isolation. Do **not** connect electrodes to a human body until appropriate medical isolation and safety testing have been verified. Perform all bench validation using an **ECG signal simulator** (and keep USB disconnected whenever battery-only measurements are taken).

---

## 1. Wiring Pinout (ESP32-C3 DevKit)

All sensors operate at **3.3V logic** (`ADC1` is used for AD8232 and LiPo battery sensing because `ADC2` cannot be used reliably alongside Wi-Fi on ESP32-C3).

| Module | Module Pin | ESP32-C3 Pin | Notes |
|---|---|---|---|
| **AD8232 ECG** | `3.3V` | `3V3` | Do NOT connect to `5V` |
| **AD8232 ECG** | `GND` | `GND` | Common ground |
| **AD8232 ECG** | `OUTPUT` | `GPIO 0` (`ADC1_CH0`) | 250 Hz analog ECG output (physiological mV via `1100x` gain) |
| **AD8232 ECG** | `LO+` | `GPIO 1` | Lead-off positive comparator |
| **AD8232 ECG** | `LO-` | `GPIO 3` | Lead-off negative comparator |
| **LiPo Voltage Divider** | `VBAT+` via `100k/100k` | `GPIO 4` (`ADC1_CH4`) | Optional calibrated LiPo % (`2.0x` divider ratio) |
| **MPU6050 IMU** | `VCC` | `3V3` | 3.3V power |
| **MPU6050 IMU** | `GND` | `GND` | Common ground |
| **MPU6050 IMU** | `SDA` | `GPIO 6` | I2C Data (400 kHz, `WHO_AM_I` checked) |
| **MPU6050 IMU** | `SCL` | `GPIO 7` | I2C Clock (400 kHz) |

### AD8232 Electrode Placement (Lead I)
- **RA (Right Arm / Right Upper Chest):** Red electrode below right clavicle
- **LA (Left Arm / Left Upper Chest):** Yellow electrode below left clavicle
- **RL (Right Leg / Reference):** Green electrode on lower right abdomen / ribcage

---

## 2. Flashing the ESP32-C3 Firmware

1. Open [CardioSense_Firmware.ino](../firmware/CardioSense_Firmware/CardioSense_Firmware.ino) in **Arduino IDE 2.x**.
2. Install the **esp32** board package (`3.3.x`) by Espressif Systems via Boards Manager.
3. Select **Board:** `ESP32C3 Dev Module` (enable **Tools → USB CDC On Boot → Enabled** if using native USB serial).
4. **Important — Partition Scheme:** Select **Tools → Partition Scheme → Minimal SPIFFS (1.9MB APP with OTA/128KB SPIFFS)** (or **Huge APP (3MB No OTA/1MB SPIFFS)**). With both Wi-Fi TLS (`NetworkClientSecure`) and Bluedroid BLE (`BLE`) enabled, the compiled binary is ~1.41 MB, which exceeds the 1.31 MB `Default` app slot (`text section exceeds available space in board`).
5. Update your configuration at the top of `CardioSense_Firmware.ino`:
   - `DEVICE_ID` (default `esp32c3-patch-01`)
   - `WIFI_SSID` and `WIFI_PASSWORD` (or leave default and provision Wi-Fi later via Web Bluetooth BLE)
   - `BACKEND_TELEMETRY_URL` (`https://cardiosense-fx0k.onrender.com/api/hardware/telemetry` or your local LAN IP `http://192.168.x.x:8000/api/hardware/telemetry`)
6. Click **Upload**.

---

## 3. Firebase Realtime Database & Google Auth Setup

1. Verified Firebase Project Configuration:
   - **Firebase Project ID:** `cardiosense-67c9a`
   - **Project Number / `messagingSenderId`:** `993370318202` (explains the `project-993370318202` GCP project number alias)
   - **RTDB URL:** `https://cardiosense-67c9a-default-rtdb.firebaseio.com`
   - **Auth Domain:** `cardiosense-67c9a.firebaseapp.com`
2. **Deploy Security Rules:**
   - Open **Realtime Database > Rules** and paste the rules from [firebase/database.rules.json](../firebase/database.rules.json).
   - Database paths used by CardioSense:
     - `users/{uid}/profile` — Authenticated Google user profile
     - `users/{uid}/devices/{device_id}` — Claimed ESP32-C3 hardware devices
     - `users/{uid}/live/ecg` — Latest batched ECG tail & sampling rate
     - `users/{uid}/live/vitals` — Live BPM, SQI, lead-off & screening summary
     - `users/{uid}/live/motion` — MPU6050 acceleration, gyro & motion state
     - `users/{uid}/sessions/{session_id}` — Saved timestamped ECG sessions
     - `users/{uid}/falls/{fall_id}` — Timestamped MPU6050 fall events
     - `users/{uid}/alerts/{alert_id}` — Rhythm & confirmed emergency fall alerts
3. **Google Sign-In Authorized Domains (Verified Active):**
   - `localhost`, `cardiosense-67c9a.firebaseapp.com`, `cardiosense-67c9a.web.app`, and `cardiosense-fx0k.onrender.com` are already configured in Firebase Auth.
4. **Set Render Environment Variables** (never commit private keys to GitHub):
   - **Backend:**
     - `ENABLE_DEMO_MODE=false`
     - `AUTH_REQUIRED=true`
     - `FIREBASE_PROJECT_ID=cardiosense-67c9a`
     - `FIREBASE_DATABASE_URL=https://cardiosense-67c9a-default-rtdb.firebaseio.com`
     - `FIREBASE_SERVICE_ACCOUNT_JSON=<single-line service account JSON>` *(or `FIREBASE_AUTH_TOKEN`)*
     - `HARDWARE_INGEST_KEY=<optional shared secret for ESP32-C3 X-Device-Key>`
     - `EMERGENCY_WEBHOOK_URL=<optional webhook URL for fall alerts>`
   - **Frontend Build (`VITE_*` — public Web SDK config, never Admin SDK secrets):**
     - `VITE_FIREBASE_API_KEY=<from Firebase Console -> Project Settings -> Web App>`
     - `VITE_FIREBASE_AUTH_DOMAIN=cardiosense-67c9a.firebaseapp.com`
     - `VITE_FIREBASE_PROJECT_ID=cardiosense-67c9a`
     - `VITE_FIREBASE_DATABASE_URL=https://cardiosense-67c9a-default-rtdb.firebaseio.com`
     - `VITE_FIREBASE_APP_ID=<from Firebase Console -> Project Settings -> Web App>`

---

## 4. Connecting Hardware to the Dashboard

### Option A: Web Bluetooth (BLE)
1. Open the CardioSense dashboard in **Google Chrome** or **Microsoft Edge** (HTTPS or `localhost`).
2. Click the connection pill in the top navigation bar (or **Connect Hardware** in the Monitoring tab).
3. Click **Pair & Stream via Web Bluetooth (BLE)** and select **`CardioSense-ESP32C3`**.
4. Live ECG samples (250 Hz), Pan-Tompkins BPM, SQI, and MPU6050 motion telemetry start immediately.

### Option B: Wi-Fi Direct / Cloud
1. Ensure the ESP32-C3 is powered on and connected to Wi-Fi.
2. The firmware automatically streams batches every `120 ms` to `POST /api/hardware/telemetry`.
3. The dashboard streams live updates via SSE (`/api/stream/live-ecg`) and syncs sessions to Firebase RTDB.

---

## 5. PWA Installation & Browser Compatibility

CardioSense AI ships as an installable Progressive Web App (PWA) served over HTTPS (`https://cardiosense-fx0k.onrender.com/` or `http://localhost` for local testing).

### Installing CardioSense
- **Desktop Chrome / Microsoft Edge:** Open the site over HTTPS, then click **Install App** in the top navigation bar / install banner (or the browser address bar install icon). The app launches in standalone window mode.
- **Android Chrome:** Open the site over HTTPS, tap **Install** on the in-app banner or open Chrome menu (`⋮`) -> **Install app** / **Add to Home screen**.
- **iOS Safari (iPhone / iPad):** Open the site in Safari, tap the **Share** button, and choose **Add to Home Screen**.

### Browser Feature Matrix
| Platform / Browser | Standalone PWA | Offline Shell Fallback | Google Sign-In & Firebase Cloud Sync | ESP32-C3 Wi-Fi Telemetry | Web Bluetooth (BLE) |
| --- | --- | --- | --- | --- | --- |
| Desktop Chrome / Edge | Supported | Supported | Supported | Supported | Supported |
| Android Chrome | Supported | Supported | Supported | Supported | Supported |
| iOS Safari | Supported (Add to Home Screen) | Supported | Supported | Supported | **Not Supported by iOS Safari** |

### Privacy & Offline Caching Guarantees
- The Service Worker (`/sw.js`) caches **only** static app shell assets (`/index.html`, `/offline.html`, `/assets/*`, `/icons/*`, `/manifest.webmanifest`).
- All `/api/*` endpoints, `text/event-stream` telemetry streams, requests with `Authorization` headers, Google Auth endpoints, and Firebase RTDB requests bypass the Service Worker cache completely so private health telemetry is never persisted in public browser caches.
- When offline or disconnected from hardware, CardioSense displays `Unavailable` for live vitals instead of synthetic or cached sensor readings.
