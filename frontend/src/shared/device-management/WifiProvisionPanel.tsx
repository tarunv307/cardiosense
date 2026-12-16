import React, { useState } from 'react';
import { AlertTriangle, Bluetooth, CheckCircle2, Info, Wifi } from 'lucide-react';
import { bleService } from '../../services/bleService';
import { api } from '../../services/api';
import { RegisteredDeviceRecord } from '../../types/ecg';
import { FieldInput } from '../forms/FieldInput';

interface WifiProvisionPanelProps {
  deviceId: string;
  bleSupported: boolean;
  bleConnected: boolean;
  onProvisioned?: (updated: RegisteredDeviceRecord) => void;
}

export const WifiProvisionPanel: React.FC<WifiProvisionPanelProps> = ({
  deviceId,
  bleSupported,
  bleConnected,
  onProvisioned,
}) => {
  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleBleProvision = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    if (!ssid.trim()) {
      setErrorMsg('Enter the target 2.4 GHz Wi-Fi SSID for your ESP32-C3.');
      return;
    }

    setBusy(true);
    try {
      const res = await bleService.provisionWifiOverBle(ssid.trim(), password, deviceId);
      if (!res.ok) {
        setErrorMsg(res.error || 'Unable to send Wi-Fi credentials over BLE.');
        return;
      }
      const updated = await api.recordWifiProvisioning({
        device_id: deviceId,
        ssid: ssid.trim(),
        channel: 'WEB_BLUETOOTH_BLE',
        provisioned: true,
      });
      setStatusMsg(`Wi-Fi credentials sent to ${deviceId} over BLE GATT for SSID "${ssid.trim()}".`);
      setPassword('');
      if (onProvisioned) onProvisioned(updated);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Wi-Fi provisioning failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-[#1542A1] dark:bg-blue-950/60 dark:text-blue-300">
            <Wifi className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Browser BLE Wi-Fi Provisioning
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Send 2.4 GHz Wi-Fi SSID &amp; passphrase directly to ESP32-C3 over Web Bluetooth GATT.
            </p>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
            bleSupported
              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
              : 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
          }`}
        >
          <Bluetooth className="h-3 w-3" />
          {bleSupported ? 'Web Bluetooth Ready' : 'Web Bluetooth Unavailable'}
        </span>
      </div>

      {!bleSupported && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">Alternative Setup Method (Browser BLE Unavailable)</p>
              <p className="mt-1">
                iOS Safari and Firefox do not expose browser Web Bluetooth. Open CardioSense in Google Chrome or
                Microsoft Edge (desktop/Android), OR configure <code>WIFI_SSID</code> and{' '}
                <code>WIFI_PASSWORD</code> in <code>CardioSense_Firmware.ino</code> and flash via Arduino IDE USB
                serial.
              </p>
            </div>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      <form onSubmit={handleBleProvision} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FieldInput
          label="2.4 GHz Wi-Fi SSID"
          placeholder="HomeOrClinicWiFi"
          value={ssid}
          onChange={(e) => setSsid(e.target.value)}
          disabled={!bleSupported || busy}
        />
        <FieldInput
          label="Wi-Fi Password"
          type="password"
          placeholder="Network passphrase"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={!bleSupported || busy}
        />
        <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <Info className="h-3.5 w-3.5 shrink-0" />
            {bleConnected
              ? `Connected via BLE to ${deviceId}. Ready to write GATT characteristic.`
              : `Clicking provision will prompt Web Bluetooth pairing with ${deviceId}.`}
          </p>
          <button
            type="submit"
            disabled={!bleSupported || busy}
            className="inline-flex items-center gap-2 rounded-xl bg-[#1542A1] px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Bluetooth className="h-3.5 w-3.5" />
            {busy ? 'Sending over BLE...' : 'Provision Wi-Fi via BLE'}
          </button>
        </div>
      </form>
    </div>
  );
};
