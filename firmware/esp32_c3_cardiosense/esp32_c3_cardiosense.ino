/**
 * CardioSense ESP32-C3 Firmware (AD8232 ECG + MPU6050 IMU)
 * ---------------------------------------------------------
 * Hardware:
 *   - ESP32-C3 DevKit (3.3V logic, battery-powered ONLY when attached to body!)
 *   - AD8232 Single-Lead ECG Monitor:
 *       3.3V -> 3V3, GND -> GND, OUTPUT -> GPIO 0 (ADC1_CH0), LO+ -> GPIO 1, LO- -> GPIO 3
 *   - MPU6050 6-Axis Accelerometer + Gyroscope (I2C):
 *       VCC -> 3V3, GND -> GND, SDA -> GPIO 6, SCL -> GPIO 7
 *
 * Libraries Required (Arduino Library Manager):
 *   - Adafruit MPU6050 + Adafruit Unified Sensor (or Wire.h raw I2C included below — zero external IMU lib needed!)
 *   - ArduinoJson (v6 or v7) for Wi-Fi JSON payload formatting
 *   - Standard ESP32 Arduino Core BLE + WiFi + HTTPClient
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

// =====================================================================
// USER CONFIGURATION
// =====================================================================
#define DEVICE_ID           "esp32c3-patch-01"

// Choose connectivity: true/false
#define ENABLE_BLE          true
#define ENABLE_WIFI_HTTP    true   // Streams batches to CardioSense Backend (/api/hardware/telemetry)
#define ENABLE_FIREBASE_DIRECT false // Optional direct PUT to Firebase RTDB users/<uid>/live.json (requires auth token)

const char* WIFI_SSID       = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD   = "YOUR_WIFI_PASSWORD";

// CardioSense Render or local backend URL
const char* BACKEND_TELEMETRY_URL = "https://cardiosense-fx0k.onrender.com/api/hardware/telemetry";
// Optional shared key matching HARDWARE_INGEST_KEY on backend
const char* DEVICE_INGEST_KEY     = "";

// Optional Firebase RTDB URL (only used if ENABLE_FIREBASE_DIRECT == true)
const char* FIREBASE_LIVE_URL = "https://cardiosense-67c9a-default-rtdb.firebaseio.com/users/YOUR_UID/live.json";

// =====================================================================
// PIN DEFINITIONS (ESP32-C3 Safe Pins — Avoids ADC2 Wi-Fi conflict)
// =====================================================================
static const int PIN_ECG_ADC  = 0;   // ADC1_CH0
static const int PIN_LO_PLUS  = 1;   // AD8232 LO+
static const int PIN_LO_MINUS = 3;   // AD8232 LO-
static const int PIN_I2C_SDA  = 6;   // MPU6050 SDA
static const int PIN_I2C_SCL  = 7;   // MPU6050 SCL

// BLE UUIDs matching frontend/src/services/bleService.ts
#define SERVICE_UUID        "4fafc201-1fb5-459e-8fcc-c5c9c331914b"
#define TELEMETRY_CHAR_UUID "beb5483e-36e1-4688-b7f5-ea07361b26a8"

// Sampling Rates
static const uint32_t ECG_FS_HZ        = 250;
static const uint32_t SAMPLE_PERIOD_US = 1000000UL / ECG_FS_HZ; // 4000 us
static const int      BLE_BATCH_SIZE   = 10;  // 10 ECG samples = 40ms
static const int      WIFI_BATCH_SIZE  = 30;  // 30 ECG samples = 120ms

// MPU6050 I2C Address & Registers
static const uint8_t MPU_ADDR = 0x68;

struct ImuSample {
  float ax, ay, az; // g
  float gx, gy, gz; // deg/s
};

// =====================================================================
// GLOBAL STATE
// =====================================================================
BLEServer*         pServer = nullptr;
BLECharacteristic* pTelemetryChar = nullptr;
bool               bleClientConnected = false;

uint32_t           packetSeq = 0;
uint32_t           lastSampleUs = 0;
uint8_t            sampleCounter = 0;

// Buffers for BLE (10 ECG + 2 IMU) and Wi-Fi (30 ECG + 6 IMU)
float     bleEcgBuf[BLE_BATCH_SIZE];
int       bleEcgIdx = 0;
ImuSample bleImuBuf[4];
int       bleImuIdx = 0;

float     wifiEcgBuf[WIFI_BATCH_SIZE];
int       wifiEcgIdx = 0;
ImuSample wifiImuBuf[8];
int       wifiImuIdx = 0;

// =====================================================================
// BLE CALLBACKS
// =====================================================================
class CardioServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* server) override {
    bleClientConnected = true;
  }
  void onDisconnect(BLEServer* server) override {
    bleClientConnected = false;
    server->getAdvertising()->start();
  }
};

// =====================================================================
// MPU6050 RAW I2C DRIVER
// =====================================================================
bool initMPU6050() {
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  Wire.setClock(400000);
  // Wake up MPU6050 (PWR_MGMT_1 = 0x6B -> 0)
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x6B);
  Wire.write(0x00);
  if (Wire.endTransmission(true) != 0) return false;

  // Set Accel +-8g (ACCEL_CONFIG = 0x1C -> 0x10) for fall impact headroom
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x1C);
  Wire.write(0x10);
  Wire.endTransmission(true);

  // Set Gyro +-500 deg/s (GYRO_CONFIG = 0x1B -> 0x08)
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x1B);
  Wire.write(0x08);
  Wire.endTransmission(true);
  return true;
}

bool readMPU6050(ImuSample& out) {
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

  // +-8g sensitivity = 4096 LSB/g; +-500 deg/s sensitivity = 65.5 LSB/(deg/s)
  out.ax = rawAx / 4096.0f;
  out.ay = rawAy / 4096.0f;
  out.az = rawAz / 4096.0f;
  out.gx = rawGx / 65.5f;
  out.gy = rawGy / 65.5f;
  out.gz = rawGz / 65.5f;
  return true;
}

// =====================================================================
// AD8232 ANALOG ECG READ (mV centered around 0.0 mV)
// =====================================================================
float readAD8232Millivolts(bool& leadOff) {
  leadOff = (digitalRead(PIN_LO_PLUS) == HIGH) || (digitalRead(PIN_LO_MINUS) == HIGH);
  if (leadOff) {
    return 0.0f;
  }
  // ESP32-C3 calibrated millivolts (0 - ~2500 mV, mid-rail ~1650 mV at 3.3V)
  uint32_t mv = analogReadMilliVolts(PIN_ECG_ADC);
  // Center around 1.65V mid-rail and scale to typical surface ECG amplitude (~mV)
  return (static_cast<float>(mv) - 1650.0f) / 1000.0f;
}

// =====================================================================
// BLE BINARY PACKET SENDER (0xAA 0x55 protocol matching bleService.ts)
// =====================================================================
void sendBLEPacket(bool leadOff) {
  if (!ENABLE_BLE || !bleClientConnected || pTelemetryChar == nullptr) return;

  uint8_t buf[128];
  int idx = 0;

  buf[idx++] = 0xAA;
  buf[idx++] = 0x55;
  uint16_t seq16 = (uint16_t)(packetSeq & 0xFFFF);
  buf[idx++] = seq16 & 0xFF;
  buf[idx++] = (seq16 >> 8) & 0xFF;

  // Flags: bit 0 = leadOff, bits 1..7 = battery (127 = unavailable if no fuel gauge wired)
  uint8_t flags = (127 << 1) | (leadOff ? 0x01 : 0x00);
  buf[idx++] = flags;

  uint8_t nEcg = (uint8_t)bleEcgIdx;
  buf[idx++] = nEcg;
  for (int i = 0; i < nEcg; i++) {
    int16_t s = (int16_t)constrain(bleEcgBuf[i] * 1000.0f, -32767.0f, 32767.0f);
    buf[idx++] = s & 0xFF;
    buf[idx++] = (s >> 8) & 0xFF;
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
// WI-FI HTTP BATCH SENDER
// =====================================================================
void sendWiFiBatch(bool leadOff) {
  if (!ENABLE_WIFI_HTTP || WiFi.status() != WL_CONNECTED) return;

  String json = "{";
  json += "\"device_id\":\"" + String(DEVICE_ID) + "\",";
  json += "\"transport\":\"WIFI\",";
  json += "\"seq\":" + String(packetSeq) + ",";
  json += "\"sampling_rate_hz\":" + String(ECG_FS_HZ) + ",";
  json += "\"lead_off\":" + String(leadOff ? "true" : "false") + ",";
  json += "\"rssi_dbm\":" + String(WiFi.RSSI()) + ",";
  json += "\"timestamp_ms\":" + String(millis()) + ",";

  json += "\"ecg_samples\":[";
  for (int i = 0; i < wifiEcgIdx; i++) {
    json += String(wifiEcgBuf[i], 4);
    if (i < wifiEcgIdx - 1) json += ",";
  }
  json += "],\"mpu6050\":[";
  for (int i = 0; i < wifiImuIdx; i++) {
    json += "{\"ax\":" + String(wifiImuBuf[i].ax, 3);
    json += ",\"ay\":" + String(wifiImuBuf[i].ay, 3);
    json += ",\"az\":" + String(wifiImuBuf[i].az, 3);
    json += ",\"gx\":" + String(wifiImuBuf[i].gx, 1);
    json += ",\"gy\":" + String(wifiImuBuf[i].gy, 1);
    json += ",\"gz\":" + String(wifiImuBuf[i].gz, 1) + "}";
    if (i < wifiImuIdx - 1) json += ",";
  }
  json += "]}";

  HTTPClient http;
  if (String(BACKEND_TELEMETRY_URL).startsWith("https://")) {
    WiFiClientSecure client;
    client.setInsecure(); // Replace with Root CA in clinical production
    http.begin(client, BACKEND_TELEMETRY_URL);
    http.addHeader("Content-Type", "application/json");
    if (strlen(DEVICE_INGEST_KEY) > 0) http.addHeader("X-Device-Key", DEVICE_INGEST_KEY);
    http.setTimeout(1500);
    int code = http.POST(json);
    if (code <= 0 || code >= 400) {
      Serial.printf("[Wi-Fi] Telemetry HTTPS POST failed (code=%d)\n", code);
    }
    http.end();
  } else {
    http.begin(BACKEND_TELEMETRY_URL);
    http.addHeader("Content-Type", "application/json");
    if (strlen(DEVICE_INGEST_KEY) > 0) http.addHeader("X-Device-Key", DEVICE_INGEST_KEY);
    http.setTimeout(1500);
    int code = http.POST(json);
    if (code <= 0 || code >= 400) {
      Serial.printf("[Wi-Fi] Telemetry HTTP POST failed (code=%d)\n", code);
    }
    http.end();
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_LO_PLUS, INPUT);
  pinMode(PIN_LO_MINUS, INPUT);
  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);

  bool imuOk = initMPU6050();
  Serial.println(imuOk ? "[MPU6050] Initialized" : "[MPU6050] Not detected on I2C");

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
    pService->start();
    pServer->getAdvertising()->addServiceUUID(SERVICE_UUID);
    pServer->getAdvertising()->start();
    Serial.println("[BLE] Advertising CardioSense-ESP32C3");
  }

  if (ENABLE_WIFI_HTTP || ENABLE_FIREBASE_DIRECT) {
    WiFi.mode(WIFI_STA);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    Serial.print("[Wi-Fi] Connecting");
    uint32_t t0 = millis();
    while (WiFi.status() != WL_CONNECTED && (millis() - t0) < 10000) {
      delay(250);
      Serial.print(".");
    }
    Serial.println(WiFi.status() == WL_CONNECTED ? " Connected!" : " Offline (will retry)");
  }

  lastSampleUs = micros();
}

void loop() {
  uint32_t nowUs = micros();
  if ((uint32_t)(nowUs - lastSampleUs) < SAMPLE_PERIOD_US) {
    return;
  }
  lastSampleUs += SAMPLE_PERIOD_US;

  bool leadOff = false;
  float ecgMv = readAD8232Millivolts(leadOff);

  bleEcgBuf[bleEcgIdx++] = ecgMv;
  wifiEcgBuf[wifiEcgIdx++] = ecgMv;

  // Read MPU6050 at 50 Hz (every 5th ECG sample)
  if ((sampleCounter % 5) == 0) {
    ImuSample imu;
    if (readMPU6050(imu)) {
      if (bleImuIdx < 4) bleImuBuf[bleImuIdx++] = imu;
      if (wifiImuIdx < 8) wifiImuBuf[wifiImuIdx++] = imu;
    }
  }
  sampleCounter++;

  if (bleEcgIdx >= BLE_BATCH_SIZE) {
    packetSeq++;
    sendBLEPacket(leadOff);
    bleEcgIdx = 0;
    bleImuIdx = 0;
  }

  if (wifiEcgIdx >= WIFI_BATCH_SIZE) {
    sendWiFiBatch(leadOff);
    wifiEcgIdx = 0;
    wifiImuIdx = 0;
  }
}
