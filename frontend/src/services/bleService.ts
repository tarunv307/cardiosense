import { api } from './api';
import { HardwareTelemetryPacket, MPU6050Sample } from '../types/ecg';

export const CARDIOSENSE_SERVICE_UUID = '4fafc201-1fb5-459e-8fcc-c5c9c331914b';
export const TELEMETRY_CHAR_UUID = 'beb5483e-36e1-4688-b7f5-ea07361b26a8';
export const WIFI_PROV_CHAR_UUID = 'beb5483f-36e1-4688-b7f5-ea07361b26a8';

export interface BLEConnectionState {
  supported: boolean;
  connected: boolean;
  reconnecting: boolean;
  deviceName: string | null;
  deviceId: string | null;
  packetsReceived: number;
  missingPackets: number;
  lastError: string | null;
}

type StateListener = (state: BLEConnectionState) => void;
type PacketListener = (packet: HardwareTelemetryPacket) => void;

class CardioBLEService {
  private device: any = null;
  private characteristic: any = null;
  private wifiProvCharacteristic: any = null;
  private manualDisconnect = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private lastSeq: number | null = null;

  private pendingPackets: HardwareTelemetryPacket[] = [];
  private flushTimer: number | null = null;
  private offlineQueue: HardwareTelemetryPacket[] = [];

  private state: BLEConnectionState = {
    supported: typeof navigator !== 'undefined' && 'bluetooth' in navigator,
    connected: false,
    reconnecting: false,
    deviceName: null,
    deviceId: null,
    packetsReceived: 0,
    missingPackets: 0,
    lastError: null,
  };

  private stateListeners = new Set<StateListener>();
  private packetListeners = new Set<PacketListener>();

  getState(): BLEConnectionState {
    return { ...this.state };
  }

  subscribeState(cb: StateListener): () => void {
    this.stateListeners.add(cb);
    cb(this.getState());
    return () => this.stateListeners.delete(cb);
  }

  subscribePackets(cb: PacketListener): () => void {
    this.packetListeners.add(cb);
    return () => this.packetListeners.delete(cb);
  }

  private emitState(patch: Partial<BLEConnectionState>) {
    this.state = { ...this.state, ...patch };
    const snap = this.getState();
    this.stateListeners.forEach((cb) => cb(snap));
  }

  async connect(targetDeviceId: string = 'esp32c3-patch-01'): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('bluetooth' in navigator)) {
      this.emitState({
        supported: false,
        lastError:
          'Web Bluetooth is not supported in this browser. Use Google Chrome, Microsoft Edge, or Android Chrome (HTTPS/localhost).',
      });
      return false;
    }

    this.manualDisconnect = false;
    this.lastSeq = null;

    try {
      this.emitState({ lastError: null, reconnecting: false });
      const navBluetooth = (navigator as any).bluetooth;

      const device = await navBluetooth.requestDevice({
        filters: [
          { services: [CARDIOSENSE_SERVICE_UUID] },
          { namePrefix: 'CardioSense' },
          { namePrefix: 'ESP32' },
        ],
        optionalServices: [CARDIOSENSE_SERVICE_UUID],
      });

      this.device = device;
      this.device.addEventListener('gattserverdisconnected', this.handleDisconnected);

      return await this.establishGatt(targetDeviceId);
    } catch (err: any) {
      const msg = err?.message || 'Bluetooth pairing cancelled or failed.';
      this.emitState({ connected: false, reconnecting: false, lastError: msg });
      return false;
    }
  }

  private async establishGatt(targetDeviceId: string): Promise<boolean> {
    if (!this.device?.gatt) return false;
    try {
      const server = await this.device.gatt.connect();
      const service = await server.getPrimaryService(CARDIOSENSE_SERVICE_UUID);
      const char = await service.getCharacteristic(TELEMETRY_CHAR_UUID);
      try {
        this.wifiProvCharacteristic = await service.getCharacteristic(WIFI_PROV_CHAR_UUID);
      } catch {
        this.wifiProvCharacteristic = null;
      }

      this.characteristic = char;
      char.addEventListener('characteristicvaluechanged', (ev: any) => {
        this.handleNotification(ev.target.value as DataView, targetDeviceId);
      });
      await char.startNotifications();

      this.reconnectAttempts = 0;
      this.startFlushLoop();
      this.emitState({
        connected: true,
        reconnecting: false,
        deviceName: this.device.name || 'ESP32-C3 BLE Patch',
        deviceId: targetDeviceId,
        lastError: null,
      });
      return true;
    } catch (err: any) {
      this.emitState({
        connected: false,
        lastError: err?.message || 'Failed to subscribe to ESP32-C3 BLE telemetry characteristic.',
      });
      return false;
    }
  }

  private handleDisconnected = () => {
    this.emitState({ connected: false });
    if (this.manualDisconnect) {
      this.stopFlushLoop();
      return;
    }

    // Attempt exponential-backoff BLE reconnect
    if (this.reconnectAttempts < 5 && this.device) {
      this.reconnectAttempts += 1;
      const delayMs = Math.min(8000, 1000 * Math.pow(2, this.reconnectAttempts - 1));
      this.emitState({
        reconnecting: true,
        lastError: `BLE link lost. Reconnecting (attempt ${this.reconnectAttempts}/5)...`,
      });
      this.reconnectTimer = window.setTimeout(() => {
        this.establishGatt(this.state.deviceId || 'esp32c3-patch-01');
      }, delayMs);
    } else {
      this.stopFlushLoop();
      this.emitState({
        reconnecting: false,
        lastError: 'BLE device disconnected and auto-reconnect timed out.',
      });
    }
  };

  disconnect() {
    this.manualDisconnect = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopFlushLoop();
    try {
      if (this.characteristic) {
        this.characteristic.stopNotifications().catch(() => {});
      }
      if (this.device?.gatt?.connected) {
        this.device.gatt.disconnect();
      }
    } catch {
      // Ignore cleanup errors
    }
    this.emitState({
      connected: false,
      reconnecting: false,
      lastError: null,
    });
  }

  private handleNotification(view: DataView, deviceId: string) {
    const packet = this.parsePayload(view, deviceId);
    if (!packet) return;

    let missingDelta = 0;
    if (packet.seq !== undefined) {
      if (this.lastSeq !== null && packet.seq > this.lastSeq + 1) {
        missingDelta = packet.seq - this.lastSeq - 1;
      }
      this.lastSeq = packet.seq;
    }

    this.emitState({
      packetsReceived: this.state.packetsReceived + 1,
      missingPackets: this.state.missingPackets + missingDelta,
    });

    this.packetListeners.forEach((cb) => cb(packet));
    this.pendingPackets.push(packet);
  }

  private parsePayload(view: DataView, deviceId: string): HardwareTelemetryPacket | null {
    if (view.byteLength < 2) return null;

    // 1. Check binary frame magic header 0xAA 0x55
    if (view.getUint8(0) === 0xaa && view.getUint8(1) === 0x55 && view.byteLength >= 7) {
      let offset = 2;
      const seq = view.getUint16(offset, true);
      offset += 2;
      const flags = view.getUint8(offset);
      offset += 1;
      const leadOff = (flags & 0x01) !== 0;
      const battRaw = (flags >> 1) & 0x7f;
      const batteryPct = battRaw <= 100 ? battRaw : undefined;

      const nEcg = view.getUint8(offset);
      offset += 1;
      const ecgSamples: number[] = [];
      for (let i = 0; i < nEcg && offset + 1 < view.byteLength; i++) {
        ecgSamples.push(Number((view.getInt16(offset, true) / 1000.0).toFixed(4)));
        offset += 2;
      }

      const mpuSamples: MPU6050Sample[] = [];
      if (offset < view.byteLength) {
        const nImu = view.getUint8(offset);
        offset += 1;
        for (let i = 0; i < nImu && offset + 11 < view.byteLength; i++) {
          const ax = view.getInt16(offset, true) / 1000.0;
          const ay = view.getInt16(offset + 2, true) / 1000.0;
          const az = view.getInt16(offset + 4, true) / 1000.0;
          const gx = view.getInt16(offset + 6, true) / 10.0;
          const gy = view.getInt16(offset + 8, true) / 10.0;
          const gz = view.getInt16(offset + 10, true) / 10.0;
          offset += 12;
          mpuSamples.push({ ax, ay, az, gx, gy, gz });
        }
      }

      return {
        device_id: deviceId,
        transport: 'BLE',
        seq,
        sampling_rate_hz: 250,
        ecg_samples: ecgSamples,
        lead_off: leadOff,
        mpu6050: mpuSamples,
        battery_pct: batteryPct,
        timestamp_ms: Date.now(),
      };
    }

    // 2. Fallback UTF-8 JSON packet
    try {
      const text = new TextDecoder().decode(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
      const parsed = JSON.parse(text);
      const mpuList: MPU6050Sample[] = [];
      if (Array.isArray(parsed.mpu6050)) {
        mpuList.push(...parsed.mpu6050);
      } else if (typeof parsed.ax === 'number') {
        mpuList.push({
          ax: parsed.ax,
          ay: parsed.ay ?? 0,
          az: parsed.az ?? 1,
          gx: parsed.gx ?? 0,
          gy: parsed.gy ?? 0,
          gz: parsed.gz ?? 0,
        });
      }

      return {
        device_id: parsed.device_id || deviceId,
        transport: 'BLE',
        seq: parsed.seq,
        sampling_rate_hz: parsed.fs || parsed.sampling_rate_hz || 250,
        ecg_samples: Array.isArray(parsed.ecg) ? parsed.ecg : parsed.ecg_samples || [],
        lead_off: Boolean(parsed.lo ?? parsed.lead_off ?? false),
        mpu6050: mpuList,
        battery_pct: parsed.bat ?? parsed.battery_pct,
        timestamp_ms: Date.now(),
      };
    } catch {
      return null;
    }
  }

  private startFlushLoop() {
    if (this.flushTimer !== null) return;
    this.flushTimer = window.setInterval(() => {
      this.flushToBackend();
    }, 120);
  }

  private stopFlushLoop() {
    if (this.flushTimer !== null) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
  }

  private async flushToBackend() {
    if (this.pendingPackets.length === 0 && this.offlineQueue.length === 0) return;

    const batch = this.pendingPackets.splice(0, this.pendingPackets.length);
    if (batch.length === 0 && this.offlineQueue.length > 0) {
      const next = this.offlineQueue.shift();
      if (next) batch.push(next);
    }
    if (batch.length === 0) return;

    // Coalesce contiguous BLE notifications into one HTTP request to avoid flooding
    const last = batch[batch.length - 1];
    const merged: HardwareTelemetryPacket = {
      device_id: last.device_id,
      transport: 'BLE',
      seq: last.seq,
      sampling_rate_hz: last.sampling_rate_hz,
      ecg_samples: batch.flatMap((p) => p.ecg_samples),
      lead_off: last.lead_off,
      mpu6050: batch.flatMap((p) => p.mpu6050 || []),
      battery_pct: last.battery_pct,
      timestamp_ms: last.timestamp_ms,
    };

    try {
      await api.postHardwareTelemetry(merged);
    } catch {
      if (this.offlineQueue.length < 50) {
        this.offlineQueue.push(merged);
      }
    }
  }

  async provisionWifiOverBle(
    ssid: string,
    password: string,
    targetDeviceId: string = 'esp32c3-patch-01'
  ): Promise<{ ok: boolean; error?: string }> {
    const cleanSsid = ssid.trim();
    if (!cleanSsid) {
      return { ok: false, error: 'Wi-Fi SSID cannot be empty.' };
    }
    if (typeof navigator === 'undefined' || !('bluetooth' in navigator)) {
      return {
        ok: false,
        error:
          'Web Bluetooth is unavailable on this browser. Use Desktop Chrome/Edge or Android Chrome, or configure WIFI_SSID in firmware.',
      };
    }

    if (!this.state.connected) {
      const ok = await this.connect(targetDeviceId);
      if (!ok) {
        return { ok: false, error: this.state.lastError || 'Connect to the ESP32-C3 device over BLE first.' };
      }
    }

    if (!this.wifiProvCharacteristic) {
      return {
        ok: false,
        error:
          'Connected firmware does not expose the BLE Wi-Fi provisioning characteristic (requires CardioSense Firmware >= 3.1.0).',
      };
    }

    try {
      const encoder = new TextEncoder();
      const payload = encoder.encode(`${cleanSsid}\n${password}`);
      await this.wifiProvCharacteristic.writeValue(payload);
      return { ok: true };
    } catch (err: any) {
      return {
        ok: false,
        error: err?.message || 'Failed to write Wi-Fi credentials over BLE GATT.',
      };
    }
  }
}

export const bleService = new CardioBLEService();
