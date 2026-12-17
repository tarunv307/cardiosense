/**
 * CardioSense_Firmware (ESP32-C3 + AD8232 ECG + MPU6050 IMU)
 * -------------------------------------------------------------------------
 * Bench-Testing Firmware (NOT certified for medical/human-body electrical isolation).
 * Perform validation using an ECG signal simulator before any further safety testing.
 *
 * Hardware Connections (ESP32-C3 DevKit, 3.3V Logic, ADC1 only):
 *   - AD8232 ECG:
 *       3.3V -> 3V3, GND -> GND, OUTPUT -> GPIO 0 (ADC1_CH0),
 *       LO+  -> GPIO 1,   LO-  -> GPIO 3
 *   - MPU6050 6-Axis IMU (I2C @ 400 kHz):
 *       VCC -> 3V3, GND -> GND, SDA -> GPIO 6, SCL -> GPIO 7
 *   - Optional LiPo Battery Divider (100k + 100k from VBAT+ to GND):
 *       Midpoint -> GPIO 4 (ADC1_CH4), set ENABLE_BATTERY_ADC true once wired
 */

#include <Arduino.h>
#include <Wire.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <freertos/queue.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "EcgFilter.h"
#include "RPeakDetector.h"
#include "HeartRateCalculator.h"
#if __has_include("secrets.h")
  #include "secrets.h"
#endif

// =====================================================================
// USER CONFIGURATION
// =====================================================================
#define DEVICE_ID                "esp32c3-patch-01"

// Connectivity modes
#define ENABLE_BLE               true
#define ENABLE_WIFI_HTTP         true   // Async FreeRTOS POST to /api/hardware/telemetry
#define ENABLE_FIREBASE_DIRECT   false  // Optional async HTTPS PATCH to Firebase RTDB users/<uid>/live.json

// Verify physical 100k/100k resistor divider on GPIO 4 (VBAT+ max 4.2V -> ADC <= 2.1V) before setting true
#define ENABLE_BATTERY_ADC       false
static const float BATTERY_DIVIDER_RATIO = 2.0f;

#ifndef SECRET_WIFI_SSID
  #define SECRET_WIFI_SSID "YOUR_WIFI_SSID"
#endif
#ifndef SECRET_WIFI_PASSWORD
  #define SECRET_WIFI_PASSWORD "YOUR_WIFI_PASSWORD"
#endif

const char* WIFI_SSID             = SECRET_WIFI_SSID;
const char* WIFI_PASSWORD         = SECRET_WIFI_PASSWORD;

// CardioSense Backend URL & Optional Device Key (matching HARDWARE_INGEST_KEY on Render)
const char* BACKEND_TELEMETRY_URL = "https://cardiosense-fx0k.onrender.com/api/hardware/telemetry";
const char* DEVICE_INGEST_KEY     = "";

// Optional Firebase RTDB Direct URL & Auth Token (only used when ENABLE_FIREBASE_DIRECT == true)
const char* FIREBASE_LIVE_URL     = "https://cardiosense-67c9a-default-rtdb.firebaseio.com/users/YOUR_UID/live.json";
const char* FIREBASE_AUTH_TOKEN   = "";

// Verified Root CA covering both cardiosense-fx0k.onrender.com & *.firebaseio.com (GlobalSign Root CA)
static const char* ROOT_CA_PEM =
"-----BEGIN CERTIFICATE-----\n"
"MIIDdTCCAl2gAwIBAgILBAAAAAABFUtaw5QwDQYJKoZIhvcNAQEFBQAwVzELMAkG\n"
"A1UEBhMCQkUxGTAXBgNVBAoTEEdsb2JhbFNpZ24gbnYtc2ExEDAOBgNVBAsTB1Jv\n"
"b3QgQ0ExGzAZBgNVBAMTEkdsb2JhbFNpZ24gUm9vdCBDQTAeFw05ODA5MDExMjAw\n"
"MDBaFw0yODAxMjgxMjAwMDBaMFcxCzAJBgNVBAYTAkJFMRkwFwYDVQQKExBHbG9i\n"
"YWxTaWduIG52LXNhMRAwDgYDVQQLEwdSb290IENBMRswGQYDVQQDExJHbG9iYWxT\n"
"aWduIFJvb3QgQ0EwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDaDuaZ\n"
"jc6j40+Kfvvxi4Mla+pIH/EqsLmVEQS98GPR4mdmzxzdzxtIK+6NiY6arymAZavp\n"
"xy0Sy6scTHAHoT0KMM0VjU/43dSMUBUc71DuxC73/OlS8pF94G3VNTCOXkNz8kHp\n"
"1Wrjsok6Vjk4bwY8iGlbKk3Fp1S4bInMm/k8yuX9ifUSPJJ4ltbcdG6TRGHRjcdG\n"
"snUOhugZitVtbNV4FpWi6cgKOOvyJBNPc1STE4U6G7weNLWLBYy5d4ux2x8gkasJ\n"
"U26Qzns3dLlwR5EiUWMWea6xrkEmCMgZK9FGqkjWZCrXgzT/LCrBbBlDSgeF59N8\n"
"9iFo7+ryUp9/k5DPAgMBAAGjQjBAMA4GA1UdDwEB/wQEAwIBBjAPBgNVHRMBAf8E\n"
"BTADAQH/MB0GA1UdDgQWBBRge2YaRQ2XyolQL30EzTSo//z9SzANBgkqhkiG9w0B\n"
"AQUFAAOCAQEA1nPnfE920I2/7LqivjTFKDK1fPxsnCwrvQmeU79rXqoRSLblCKOz\n"
"yj1hTdNGCbM+w6DjY1Ub8rrvrTnhQ7k4o+YviiY776BQVvnGCv04zcQLcFGUl5gE\n"
"38NflNUVyRRBnMRddWQVDf9VMOyGj/8N7yy5Y0b2qvzfvGn9LhJIZJrglfCm7ymP\n"
"AbEVtQwdpf5pLGkkeB6zpxxxYu7KyJesF12KwvhHhm4qxFYxldBniYUr+WymXUad\n"
"DKqC5JlR3XC321Y9YeRq4VzW9v493kHMB65jUr9TU/Qr6cf9tveCX4XSQRjbgbME\n"
"HMUfpIBvFSDJ3gyICh3WZlXi/EjJKSZp4A==\n"
"-----END CERTIFICATE-----\n";

// =====================================================================
// PIN DEFINITIONS (ESP32-C3 Safe Pins — ADC1 only to avoid Wi-Fi conflict)
// =====================================================================
static const int PIN_ECG_ADC  = 0;   // ADC1_CH0
static const int PIN_LO_PLUS  = 1;   // AD8232 LO+
static const int PIN_LO_MINUS = 3;   // AD8232 LO-
static const int PIN_BAT_ADC  = 4;   // ADC1_CH4 (LiPo divider)
static const int PIN_I2C_SDA  = 6;   // MPU6050 SDA
static const int PIN_I2C_SCL  = 7;   // MPU6050 SCL

// AD8232 Analog Front-End Calibration (1100x gain -> physiological ECG mV)
static const float AD8232_ANALOG_GAIN     = 1100.0f;
static const float DEFAULT_ADC_MIDRAIL_MV = 1650.0f;

// BLE UUIDs matching frontend/src/services/bleService.ts
#define SERVICE_UUID        "4fafc201-1fb5-459e-8fcc-c5c9c331914b"
#define TELEMETRY_CHAR_UUID "beb5483e-36e1-4688-b7f5-ea07361b26a8"
#define WIFI_PROV_CHAR_UUID "beb5483f-36e1-4688-b7f5-ea07361b26a8"

// Sampling & Batch Constants
static const uint32_t ECG_FS_HZ        = 250;
static const uint32_t SAMPLE_PERIOD_MS = 4;   // 250 Hz = 4 ms FreeRTOS vTaskDelayUntil
static const uint32_t SAMPLE_PERIOD_US = 4000;
static const int      BLE_BATCH_SIZE   = 10;  // 10 ECG samples = 40 ms
static const int      WIFI_BATCH_SIZE  = 30;  // 30 ECG samples = 120 ms

// MPU6050 Registers
static const uint8_t MPU_ADDR       = 0x68;
static const uint8_t MPU_REG_WHOAMI = 0x75;

struct ImuSample {
  float    ax, ay, az; // g
  float    gx, gy, gz; // deg/s
  uint32_t timestampMs;
};

struct WifiTelemetryBatch {
  uint32_t  seq;
  uint32_t  timestampMs;
  bool      leadOff;
  int8_t    batteryPct;       // 0..100, or -1 if disabled/unavailable
  uint16_t  missedSamples;
  uint32_t  queueDroppedTotal;
  uint8_t   ecgCount;
  uint8_t   imuCount;
  float     ecgPhysMv[WIFI_BATCH_SIZE];
  ImuSample imu[8];
  bool      hasLocalBpm;
  float     localBpm;
  char      localQuality[48];
};

// =====================================================================
// GLOBAL STATE
// =====================================================================
BLEServer*         pServer = nullptr;
BLECharacteristic* pTelemetryChar = nullptr;
BLECharacteristic* pWifiProvChar = nullptr;
volatile bool      bleClientConnected = false;

char               wifiSsidCfg[64] = "";
char               wifiPassCfg[64] = "";
volatile bool      wifiCredsUpdated = false;
portMUX_TYPE       wifiCredMux = portMUX_INITIALIZER_UNLOCKED;

QueueHandle_t      wifiQueue = nullptr;
bool               imuReady = false;
uint32_t           blePacketSeq = 0;
uint32_t           wifiPacketSeq = 0;
uint32_t           wifiQueueDroppedCount = 0;
uint32_t           sampleCounter = 0;   // uint32_t prevents 8-bit 256-sample wraparound drift
uint16_t           missedSamplesCount = 0;
float              adcBaselineMv = DEFAULT_ADC_MIDRAIL_MV;

// ECG Signal Conditioning & Heart Rate Modules (all working in physiological mV)
EcgFilter           ecgFilter((float)ECG_FS_HZ);
RPeakDetector       rPeakDetector((float)ECG_FS_HZ);
HeartRateCalculator heartRateCalc;

// Staging Buffers (owned exclusively by samplingTask)
float     bleEcgBuf[BLE_BATCH_SIZE];
int       bleEcgIdx = 0;
ImuSample bleImuBuf[4];
int       bleImuIdx = 0;

WifiTelemetryBatch stagingBatch;
int                wifiEcgIdx = 0;
int                wifiImuIdx = 0;

// =====================================================================
// BLE CALLBACKS
// =====================================================================
class CardioServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* server) override {
    (void)server;
    bleClientConnected = true;
  }
  void onDisconnect(BLEServer* server) override {
    bleClientConnected = false;
    server->getAdvertising()->start();
  }
};

class CardioWifiProvCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* pChar) override {
    String raw = pChar->getValue().c_str();
    raw.trim();
    if (raw.length() == 0) return;

    int sep = raw.indexOf('\n');
    String newSsid = sep >= 0 ? raw.substring(0, sep) : raw;
    String newPass = sep >= 0 ? raw.substring(sep + 1) : "";
    newSsid.trim();
    newPass.trim();
    if (newSsid.length() == 0 || newSsid.length() >= (int)sizeof(wifiSsidCfg)) {
      return;
    }

    portENTER_CRITICAL(&wifiCredMux);
    strncpy(wifiSsidCfg, newSsid.c_str(), sizeof(wifiSsidCfg) - 1);
    wifiSsidCfg[sizeof(wifiSsidCfg) - 1] = '\0';
    strncpy(wifiPassCfg, newPass.c_str(), sizeof(wifiPassCfg) - 1);
    wifiPassCfg[sizeof(wifiPassCfg) - 1] = '\0';
    wifiCredsUpdated = true;
    portEXIT_CRITICAL(&wifiCredMux);
    Serial.printf("[BLE] Received Wi-Fi provisioning for SSID: %s\n", wifiSsidCfg);
  }
};

// =====================================================================
// MPU6050 RAW I2C DRIVER WITH WHO_AM_I & ERROR CHECKING
// =====================================================================
bool writeMpuRegister(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  Wire.write(value);
  uint8_t err = Wire.endTransmission(true);
  if (err != 0) {
    Serial.printf("[MPU6050] I2C write failed reg=0x%02X err=%u\n", reg, err);
    return false;
  }
  return true;
}

bool readMpuWhoAmI(uint8_t& outId) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(MPU_REG_WHOAMI);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(MPU_ADDR, (uint8_t)1, (uint8_t)true) != 1) return false;
  outId = Wire.read();
  return true;
}

bool initMPU6050() {
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  Wire.setClock(400000);

  uint8_t whoAmI = 0;
  if (!readMpuWhoAmI(whoAmI)) {
    Serial.println("[MPU6050] WHO_AM_I read failed (check SDA/SCL wiring)");
    return false;
  }
  if (whoAmI != 0x68 && whoAmI != 0x69 && whoAmI != 0x70) {
    Serial.printf("[MPU6050] Unexpected WHO_AM_I=0x%02X\n", whoAmI);
    return false;
  }
  Serial.printf("[MPU6050] WHO_AM_I verified: 0x%02X\n", whoAmI);

  if (!writeMpuRegister(0x6B, 0x00)) return false; // Wake up (PWR_MGMT_1)
  delay(20);
  if (!writeMpuRegister(0x1C, 0x10)) return false; // +-8g accel (4096 LSB/g)
  if (!writeMpuRegister(0x1B, 0x08)) return false; // +-500 deg/s gyro (65.5 LSB/(deg/s))
  return true;
}

bool readMPU6050(ImuSample& out, uint32_t timestampMs) {
  if (!imuReady) return false;
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x3B); // ACCEL_XOUT_H
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(MPU_ADDR, (uint8_t)14, (uint8_t)true) != 14) return false;

  int16_t rawAx = (Wire.read() << 8) | Wire.read();
  int16_t rawAy = (Wire.read() << 8) | Wire.read();
  int16_t rawAz = (Wire.read() << 8) | Wire.read();
  Wire.read(); Wire.read(); // Skip temperature
  int16_t rawGx = (Wire.read() << 8) | Wire.read();
  int16_t rawGy = (Wire.read() << 8) | Wire.read();
  int16_t rawGz = (Wire.read() << 8) | Wire.read();

  out.ax = rawAx / 4096.0f;
  out.ay = rawAy / 4096.0f;
  out.az = rawAz / 4096.0f;
  out.gx = rawGx / 65.5f;
  out.gy = rawGy / 65.5f;
  out.gz = rawGz / 65.5f;
  out.timestampMs = timestampMs;
  return true;
}

// =====================================================================
// BATTERY VOLTAGE ADC & CALIBRATED LIPO PERCENTAGE
// Returns 0..100 when ENABLE_BATTERY_ADC is true and valid VBAT detected,
// or -1 (Unavailable) when disabled/unwired.
// =====================================================================
int8_t readBatteryPercentage() {
#if !ENABLE_BATTERY_ADC
  return -1;
#else
  uint32_t adcMv = analogReadMilliVolts(PIN_BAT_ADC);
  float vbat = (static_cast<float>(adcMv) * BATTERY_DIVIDER_RATIO) / 1000.0f;
  if (vbat < 2.60f || vbat > 4.50f) {
    return -1;
  }

  static const float volts[] = { 3.25f, 3.50f, 3.68f, 3.78f, 3.88f, 4.00f, 4.20f };
  static const float pcts[]  = {  0.0f,  8.0f, 22.0f, 45.0f, 68.0f, 85.0f, 100.0f };
  if (vbat <= volts[0]) return 0;
  if (vbat >= volts[6]) return 100;
  for (int i = 0; i < 6; ++i) {
    if (vbat <= volts[i + 1]) {
      float t = (vbat - volts[i]) / (volts[i + 1] - volts[i]);
      float pct = pcts[i] + t * (pcts[i + 1] - pcts[i]);
      return (int8_t)constrain((int)lroundf(pct), 0, 100);
    }
  }
  return -1;
#endif
}

// =====================================================================
// AD8232 ANALOG ECG READ IN PHYSIOLOGICAL MILLIVOLTS (physMv)
// Adaptive DC baseline tracking + AD8232 1100x gain -> ~ -1.5..+2.0 mV
// =====================================================================
float readAD8232PhysiologicalMv(bool& leadOff) {
  leadOff = (digitalRead(PIN_LO_PLUS) == HIGH) || (digitalRead(PIN_LO_MINUS) == HIGH);
  if (leadOff) {
    return 0.0f;
  }
  float adcMv = static_cast<float>(analogReadMilliVolts(PIN_ECG_ADC));
  adcBaselineMv = 0.996f * adcBaselineMv + 0.004f * adcMv;
  return (adcMv - adcBaselineMv) / AD8232_ANALOG_GAIN;
}

// =====================================================================
// BLE BINARY PACKET SENDER (0xAA 0x55 protocol matching bleService.ts)
// Encodes physMv * 1000 -> int16 uV (decoded in bleService.ts with / 1000.0)
// =====================================================================
void sendBLEPacket(bool leadOff, int8_t batteryPct) {
  if (!ENABLE_BLE || !bleClientConnected || pTelemetryChar == nullptr) return;

  uint8_t buf[128];
  int idx = 0;

  buf[idx++] = 0xAA;
  buf[idx++] = 0x55;
  uint16_t seq16 = (uint16_t)(blePacketSeq & 0xFFFF);
  buf[idx++] = seq16 & 0xFF;
  buf[idx++] = (seq16 >> 8) & 0xFF;

  // Flags: bit 0 = leadOff, bits 1..7 = battery 0..100 (or 127 = unavailable)
  uint8_t battField = (batteryPct >= 0 && batteryPct <= 100) ? (uint8_t)batteryPct : 127;
  uint8_t flags = (uint8_t)((battField << 1) | (leadOff ? 0x01 : 0x00));
  buf[idx++] = flags;

  uint8_t nEcg = (uint8_t)bleEcgIdx;
  buf[idx++] = nEcg;
  for (int i = 0; i < nEcg; i++) {
    int16_t uv = (int16_t)constrain(bleEcgBuf[i] * 1000.0f, -32767.0f, 32767.0f);
    buf[idx++] = uv & 0xFF;
    buf[idx++] = (uv >> 8) & 0xFF;
  }

  uint8_t nImu = (uint8_t)bleImuIdx;
  buf[idx++] = nImu;
  for (int i = 0; i < nImu; i++) {
    int16_t vals[6] = {
      (int16_t)constrain(bleImuBuf[i].ax * 1000.0f, -32767.0f, 32767.0f),
      (int16_t)constrain(bleImuBuf[i].ay * 1000.0f, -32767.0f, 32767.0f),
      (int16_t)constrain(bleImuBuf[i].az * 1000.0f, -32767.0f, 32767.0f),
      (int16_t)constrain(bleImuBuf[i].gx * 10.0f, -32767.0f, 32767.0f),
      (int16_t)constrain(bleImuBuf[i].gy * 10.0f, -32767.0f, 32767.0f),
      (int16_t)constrain(bleImuBuf[i].gz * 10.0f, -32767.0f, 32767.0f),
    };
    for (int k = 0; k < 6; k++) {
      buf[idx++] = vals[k] & 0xFF;
      buf[idx++] = (vals[k] >> 8) & 0xFF;
    }
  }

  pTelemetryChar->setValue(buf, idx);
  pTelemetryChar->notify();
}

// =====================================================================
// FIXED-BUFFER JSON FORMATTER FOR /api/hardware/telemetry
// =====================================================================
int formatTelemetryJson(const WifiTelemetryBatch& batch, char* out, size_t maxLen) {
  int n = snprintf(
    out, maxLen,
    "{\"device_id\":\"%s\",\"transport\":\"WIFI\",\"seq\":%lu,\"sampling_rate_hz\":%lu,"
    "\"lead_off\":%s,\"rssi_dbm\":%d,\"timestamp_ms\":%lu,"
    "\"missed_samples\":%u,\"queue_dropped_packets\":%lu,\"local_quality\":\"%s\",",
    DEVICE_ID,
    (unsigned long)batch.seq,
    (unsigned long)ECG_FS_HZ,
    batch.leadOff ? "true" : "false",
    WiFi.RSSI(),
    (unsigned long)batch.timestampMs,
    (unsigned int)batch.missedSamples,
    (unsigned long)batch.queueDroppedTotal,
    batch.localQuality
  );
  if (n < 0 || (size_t)n >= maxLen) return -1;

  if (batch.hasLocalBpm && batch.localBpm > 0.0f) {
    int b = snprintf(out + n, maxLen - n, "\"local_bpm\":%.1f,", batch.localBpm);
    if (b < 0 || (size_t)(n + b) >= maxLen) return -1;
    n += b;
  }

  if (batch.batteryPct >= 0 && batch.batteryPct <= 100) {
    int b = snprintf(out + n, maxLen - n, "\"battery_pct\":%d,", (int)batch.batteryPct);
    if (b < 0 || (size_t)(n + b) >= maxLen) return -1;
    n += b;
  }

  int h = snprintf(out + n, maxLen - n, "\"ecg_samples\":[");
  if (h < 0 || (size_t)(n + h) >= maxLen) return -1;
  n += h;

  for (uint8_t i = 0; i < batch.ecgCount; ++i) {
    int s = snprintf(out + n, maxLen - n, i == 0 ? "%.4f" : ",%.4f", batch.ecgPhysMv[i]);
    if (s < 0 || (size_t)(n + s) >= maxLen) return -1;
    n += s;
  }

  h = snprintf(out + n, maxLen - n, "],\"mpu6050\":[");
  if (h < 0 || (size_t)(n + h) >= maxLen) return -1;
  n += h;

  for (uint8_t i = 0; i < batch.imuCount; ++i) {
    int s = snprintf(
      out + n, maxLen - n,
      i == 0
        ? "{\"ax\":%.3f,\"ay\":%.3f,\"az\":%.3f,\"gx\":%.1f,\"gy\":%.1f,\"gz\":%.1f,\"timestamp_ms\":%lu}"
        : ",{\"ax\":%.3f,\"ay\":%.3f,\"az\":%.3f,\"gx\":%.1f,\"gy\":%.1f,\"gz\":%.1f,\"timestamp_ms\":%lu}",
      batch.imu[i].ax, batch.imu[i].ay, batch.imu[i].az,
      batch.imu[i].gx, batch.imu[i].gy, batch.imu[i].gz,
      (unsigned long)batch.imu[i].timestampMs
    );
    if (s < 0 || (size_t)(n + s) >= maxLen) return -1;
    n += s;
  }

  int tail = snprintf(out + n, maxLen - n, "]}");
  if (tail < 0 || (size_t)(n + tail) >= maxLen) return -1;
  return n + tail;
}

void postToFirebaseDirect(const WifiTelemetryBatch& batch) {
#if !ENABLE_FIREBASE_DIRECT
  (void)batch;
  return;
#else
  if (strlen(FIREBASE_AUTH_TOKEN) == 0) {
    Serial.println("[FirebaseDirect] Skipped: FIREBASE_AUTH_TOKEN is empty");
    return;
  }
  char ecgArrBuf[360];
  int ePos = 0;
  int sampleCount = batch.ecgCount < 30 ? batch.ecgCount : 30;
  for (int i = 0; i < sampleCount; ++i) {
    int w = snprintf(ecgArrBuf + ePos, sizeof(ecgArrBuf) - ePos, i == 0 ? "%.3f" : ",%.3f", batch.ecgPhysMv[i]);
    if (w <= 0 || (size_t)(ePos + w) >= sizeof(ecgArrBuf)) break;
    ePos += w;
  }

  float ax = 0.0f, ay = 0.0f, az = 0.0f, gx = 0.0f, gy = 0.0f, gz = 0.0f;
  if (batch.imuCount > 0) {
    const ImuSample& lastImu = batch.imu[batch.imuCount - 1];
    ax = lastImu.ax; ay = lastImu.ay; az = lastImu.az;
    gx = lastImu.gx; gy = lastImu.gy; gz = lastImu.gz;
  }
  float aMag = sqrtf(ax * ax + ay * ay + az * az);
  float gMag = sqrtf(gx * gx + gy * gy + gz * gz);

  char fbBuf[1280];
  int len = snprintf(
    fbBuf, sizeof(fbBuf),
    "{\"ecg\":{\"device_id\":\"%s\",\"transport\":\"FIREBASE\",\"seq\":%lu,"
    "\"sampling_rate_hz\":%lu,\"lead_off\":%s,\"ecg_tail\":[%s],\"updated_at\":{\".sv\":\"timestamp\"}},"
    "\"vitals\":{\"device_id\":\"%s\",\"bpm\":%.1f,\"battery_pct\":%d,\"updated_at\":{\".sv\":\"timestamp\"}},"
    "\"motion\":{\"device_id\":\"%s\",\"accel_magnitude_g\":%.3f,\"gyro_magnitude_dps\":%.1f,\"updated_at\":{\".sv\":\"timestamp\"}}}",
    DEVICE_ID, (unsigned long)batch.seq, (unsigned long)ECG_FS_HZ,
    batch.leadOff ? "true" : "false", ecgArrBuf,
    DEVICE_ID, batch.hasLocalBpm ? batch.localBpm : 0.0f, (int)batch.batteryPct,
    DEVICE_ID, aMag, gMag
  );
  if (len <= 0 || (size_t)len >= sizeof(fbBuf)) return;

  char urlBuf[256];
  snprintf(urlBuf, sizeof(urlBuf), "%s?auth=%s", FIREBASE_LIVE_URL, FIREBASE_AUTH_TOKEN);

  WiFiClientSecure client;
  client.setCACert(ROOT_CA_PEM);
  HTTPClient http;
  if (!http.begin(client, urlBuf)) {
    Serial.println("[FirebaseDirect] HTTPS init failed");
    return;
  }
  http.addHeader("Content-Type", "application/json");
  http.setTimeout(1500);
  int code = http.PATCH(reinterpret_cast<uint8_t*>(fbBuf), (size_t)len);
  if (code <= 0 || code >= 400) {
    Serial.printf("[FirebaseDirect] PATCH failed (code=%d)\n", code);
  }
  http.end();
#endif
}

// =====================================================================
// TASK 1: NON-BLOCKING 250 Hz ECG + 50 Hz MPU6050 SAMPLING TASK
// Uses FreeRTOS vTaskDelayUntil (0% busy-wait CPU burn) + micros() overrun audit
// =====================================================================
void ecgSamplingTask(void* /*pvParameters*/) {
  TickType_t lastWakeTick = xTaskGetTickCount();
  const TickType_t periodTicks = pdMS_TO_TICKS(SAMPLE_PERIOD_MS);
  uint32_t lastTickUs = micros();
  int8_t cachedBatteryPct = -1;

  for (;;) {
    vTaskDelayUntil(&lastWakeTick, periodTicks);

    uint32_t nowUs = micros();
    uint32_t deltaUs = (uint32_t)(nowUs - lastTickUs);
    if (sampleCounter > 0 && deltaUs >= (SAMPLE_PERIOD_US * 2UL)) {
      uint32_t missed = (deltaUs / SAMPLE_PERIOD_US) - 1UL;
      missedSamplesCount += (uint16_t)min(missed, 1000UL);
    }
    lastTickUs = nowUs;

    uint32_t nowMs = millis();
    bool leadOff = false;
    float rawPhysMv = readAD8232PhysiologicalMv(leadOff);
    float ecgPhysMv = leadOff ? 0.0f : ecgFilter.process(rawPhysMv);

    uint32_t rrMs = 0;
    if (!leadOff && rPeakDetector.processSample(ecgPhysMv, nowMs, rrMs)) {
      heartRateCalc.recordBeat(rrMs, nowMs);
    }
    heartRateCalc.recordSample(ecgPhysMv, ecgFilter.lastNoiseEstimatePhysMv(), leadOff, nowMs);

    bleEcgBuf[bleEcgIdx++] = ecgPhysMv;
    stagingBatch.ecgPhysMv[wifiEcgIdx++] = ecgPhysMv;

    // Exact 50 Hz MPU6050 read (every 5th 250 Hz tick; uint32_t avoids 8-bit wraparound)
    if ((sampleCounter % 5UL) == 0UL) {
      ImuSample imu;
      if (readMPU6050(imu, nowMs)) {
        if (bleImuIdx < 4) bleImuBuf[bleImuIdx++] = imu;
        if (wifiImuIdx < 8) stagingBatch.imu[wifiImuIdx++] = imu;
      }
    }

    if ((sampleCounter % 250UL) == 1UL) {
      cachedBatteryPct = readBatteryPercentage();
    }
    sampleCounter++;

    if (bleEcgIdx >= BLE_BATCH_SIZE) {
      blePacketSeq++;
      sendBLEPacket(leadOff, cachedBatteryPct);
      bleEcgIdx = 0;
      bleImuIdx = 0;
    }

    if (wifiEcgIdx >= WIFI_BATCH_SIZE) {
      wifiPacketSeq++;
      stagingBatch.seq = wifiPacketSeq;
      stagingBatch.timestampMs = nowMs;
      stagingBatch.leadOff = leadOff;
      stagingBatch.batteryPct = cachedBatteryPct;
      stagingBatch.missedSamples = missedSamplesCount;
      missedSamplesCount = 0;
      stagingBatch.ecgCount = (uint8_t)wifiEcgIdx;
      stagingBatch.imuCount = (uint8_t)wifiImuIdx;
      stagingBatch.hasLocalBpm = heartRateCalc.hasValidBpm();
      stagingBatch.localBpm = stagingBatch.hasLocalBpm ? heartRateCalc.getBpm() : 0.0f;
      strncpy(stagingBatch.localQuality, heartRateCalc.getQualityReason(), sizeof(stagingBatch.localQuality) - 1);
      stagingBatch.localQuality[sizeof(stagingBatch.localQuality) - 1] = '\0';
      stagingBatch.queueDroppedTotal = wifiQueueDroppedCount;

      if (wifiQueue != nullptr && WiFi.status() == WL_CONNECTED) {
        if (xQueueSend(wifiQueue, &stagingBatch, 0) != pdTRUE) {
          wifiQueueDroppedCount++;
          if ((wifiQueueDroppedCount % 10UL) == 1UL) {
            Serial.printf("[Wi-Fi Queue] Overflow drop count=%lu\n", (unsigned long)wifiQueueDroppedCount);
          }
        }
      }
      wifiEcgIdx = 0;
      wifiImuIdx = 0;
    }
  }
}

// =====================================================================
// TASK 2: ASYNCHRONOUS WI-FI RECONNECT & TLS TELEMETRY UPLOADER
// =====================================================================
void wifiTelemetryTask(void* /*pvParameters*/) {
  static char jsonBuf[3072];
  uint32_t lastReconnectAttemptMs = millis();
  bool wasWifiConnected = false;
  WifiTelemetryBatch batch;

  for (;;) {
    if (wifiCredsUpdated) {
      char ssidLocal[64];
      char passLocal[64];
      portENTER_CRITICAL(&wifiCredMux);
      strncpy(ssidLocal, wifiSsidCfg, sizeof(ssidLocal) - 1);
      ssidLocal[sizeof(ssidLocal) - 1] = '\0';
      strncpy(passLocal, wifiPassCfg, sizeof(passLocal) - 1);
      passLocal[sizeof(passLocal) - 1] = '\0';
      wifiCredsUpdated = false;
      portEXIT_CRITICAL(&wifiCredMux);
      Serial.printf("[Wi-Fi] Applying BLE-provisioned credentials for SSID: %s\n", ssidLocal);
      wasWifiConnected = false;
      WiFi.disconnect(false);
      WiFi.begin(ssidLocal, passLocal);
      lastReconnectAttemptMs = millis();
    }

    if (WiFi.status() != WL_CONNECTED) {
      wasWifiConnected = false;
      uint32_t now = millis();
      if ((now - lastReconnectAttemptMs) >= 15000UL) {
        lastReconnectAttemptMs = now;
        Serial.printf("[Wi-Fi] Connecting to AP '%s' (status=%d)...\n", wifiSsidCfg, (int)WiFi.status());
        char ssidLocal[64];
        char passLocal[64];
        portENTER_CRITICAL(&wifiCredMux);
        strncpy(ssidLocal, wifiSsidCfg, sizeof(ssidLocal) - 1);
        ssidLocal[sizeof(ssidLocal) - 1] = '\0';
        strncpy(passLocal, wifiPassCfg, sizeof(passLocal) - 1);
        passLocal[sizeof(passLocal) - 1] = '\0';
        portEXIT_CRITICAL(&wifiCredMux);
        WiFi.disconnect(false);
        WiFi.begin(ssidLocal, passLocal);
      }
      vTaskDelay(pdMS_TO_TICKS(250));
      continue;
    }

    if (!wasWifiConnected) {
      wasWifiConnected = true;
      Serial.printf("[Wi-Fi] Connected! IP=%s RSSI=%d dBm\n",
                    WiFi.localIP().toString().c_str(), WiFi.RSSI());
    }

    if (xQueueReceive(wifiQueue, &batch, pdMS_TO_TICKS(200)) == pdTRUE) {
      if (ENABLE_WIFI_HTTP) {
        int jsonLen = formatTelemetryJson(batch, jsonBuf, sizeof(jsonBuf));
        if (jsonLen > 0) {
          HTTPClient http;
          bool begun = false;
          if (strncmp(BACKEND_TELEMETRY_URL, "https://", 8) == 0) {
            WiFiClientSecure client;
            client.setCACert(ROOT_CA_PEM);
            begun = http.begin(client, BACKEND_TELEMETRY_URL);
            if (begun) {
              http.addHeader("Content-Type", "application/json");
              if (strlen(DEVICE_INGEST_KEY) > 0) {
                http.addHeader("X-Device-Key", DEVICE_INGEST_KEY);
              }
              http.setTimeout(1500);
              int code = http.POST(reinterpret_cast<uint8_t*>(jsonBuf), (size_t)jsonLen);
              if (code <= 0 || code >= 400) {
                Serial.printf("[Wi-Fi] HTTPS Telemetry POST failed (code=%d, seq=%lu)\n", code, (unsigned long)batch.seq);
              }
            }
            http.end();
          } else {
            begun = http.begin(BACKEND_TELEMETRY_URL);
            if (begun) {
              http.addHeader("Content-Type", "application/json");
              if (strlen(DEVICE_INGEST_KEY) > 0) {
                http.addHeader("X-Device-Key", DEVICE_INGEST_KEY);
              }
              http.setTimeout(1500);
              int code = http.POST(reinterpret_cast<uint8_t*>(jsonBuf), (size_t)jsonLen);
              if (code <= 0 || code >= 400) {
                Serial.printf("[Wi-Fi] HTTP Telemetry POST failed (code=%d, seq=%lu)\n", code, (unsigned long)batch.seq);
              }
            }
            http.end();
          }
        }
      }

      if (ENABLE_FIREBASE_DIRECT) {
        postToFirebaseDirect(batch);
      }
    }
  }
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n[CardioSense] Booting ESP32-C3 Firmware...");
  pinMode(PIN_LO_PLUS, INPUT);
  pinMode(PIN_LO_MINUS, INPUT);
  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);

  imuReady = initMPU6050();
  Serial.println(imuReady ? "[MPU6050] Initialized" : "[MPU6050] IMU offline/error");

  strncpy(wifiSsidCfg, WIFI_SSID, sizeof(wifiSsidCfg) - 1);
  wifiSsidCfg[sizeof(wifiSsidCfg) - 1] = '\0';
  strncpy(wifiPassCfg, WIFI_PASSWORD, sizeof(wifiPassCfg) - 1);
  wifiPassCfg[sizeof(wifiPassCfg) - 1] = '\0';

  if (ENABLE_BLE) {
    BLEDevice::init("CardioSense-ESP32C3");
    BLEDevice::setMTU(185);
    pServer = BLEDevice::createServer();
    pServer->setCallbacks(new CardioServerCallbacks());
    BLEService* pService = pServer->createService(SERVICE_UUID);
    pTelemetryChar = pService->createCharacteristic(
      TELEMETRY_CHAR_UUID,
      BLECharacteristic::PROPERTY_NOTIFY
    );
    pTelemetryChar->addDescriptor(new BLE2902());
    pWifiProvChar = pService->createCharacteristic(
      WIFI_PROV_CHAR_UUID,
      BLECharacteristic::PROPERTY_WRITE
    );
    pWifiProvChar->setCallbacks(new CardioWifiProvCallbacks());
    pService->start();
    pServer->getAdvertising()->addServiceUUID(SERVICE_UUID);
    pServer->getAdvertising()->start();
    Serial.println("[BLE] Advertising CardioSense-ESP32C3");
  }

  if (ENABLE_WIFI_HTTP || ENABLE_FIREBASE_DIRECT) {
    WiFi.mode(WIFI_STA);
    WiFi.setSleep(false);
    WiFi.setTxPower(WIFI_POWER_11dBm);
    WiFi.setAutoReconnect(true);
    WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info) {
      if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
        Serial.printf("[Wi-Fi] Disconnected (reason=%u)\n", info.wifi_sta_disconnected.reason);
      } else if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
        Serial.printf("[Wi-Fi] GOT IP: %s\n", WiFi.localIP().toString().c_str());
      }
    });
    WiFi.begin(wifiSsidCfg, wifiPassCfg);
    Serial.printf("[Wi-Fi] Connecting to AP '%s'...\n", wifiSsidCfg);

    wifiQueue = xQueueCreate(16, sizeof(WifiTelemetryBatch));
    if (wifiQueue != nullptr) {
      xTaskCreate(wifiTelemetryTask, "wifiTelemetry", 8192, nullptr, 1, nullptr);
    } else {
      Serial.println("[Wi-Fi] Failed to allocate FreeRTOS telemetry queue");
    }
  }

  // Higher priority (2) non-busy-wait 250 Hz ECG sampling task
  xTaskCreate(ecgSamplingTask, "ecgSampling", 4096, nullptr, 2, nullptr);
}

void loop() {
  vTaskDelay(pdMS_TO_TICKS(1000));
}
