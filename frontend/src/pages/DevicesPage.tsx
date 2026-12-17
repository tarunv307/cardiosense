import React, { useCallback, useEffect, useState } from 'react';
import { Bluetooth, Cloud, Cpu, Plus, RefreshCw, Trash2, Unplug, Wifi } from 'lucide-react';
import { api } from '../services/api';
import { bleService } from '../services/bleService';
import { FirmwareReleaseInfo, ProductCatalogItem, RegisteredDeviceRecord } from '../types/ecg';
import { DataSourceBadge } from '../shared/components/DataSourceBadge';
import { WifiProvisionPanel } from '../shared/device-management/WifiProvisionPanel';
import { FieldInput } from '../shared/forms/FieldInput';

interface DevicesPageProps {
  activeDeviceId: string;
  onSelectActiveDevice?: (deviceId: string) => void;
}

export const DevicesPage: React.FC<DevicesPageProps> = ({
  activeDeviceId,
  onSelectActiveDevice,
}) => {
  const [devices, setDevices] = useState<RegisteredDeviceRecord[]>([]);
  const [products, setProducts] = useState<ProductCatalogItem[]>([]);
  const [firmwareList, setFirmwareList] = useState<FirmwareReleaseInfo[]>([]);
  const [bleState, setBleState] = useState(() => bleService.getState());

  const [newDeviceId, setNewDeviceId] = useState('esp32c3-patch-01');
  const [newProductId, setNewProductId] = useState('prod_cardiosense_ecg_v1');
  const [newNickname, setNewNickname] = useState('Primary ECG Patch');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [provisionTargetId, setProvisionTargetId] = useState(activeDeviceId);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [devs, prods, fws] = await Promise.all([
        api.getRegisteredDevices(),
        api.getPublicProducts(),
        api.getFirmwareReleases(),
      ]);
      setDevices(devs);
      setProducts(prods);
      setFirmwareList(fws);
    } catch (err: any) {
      setError(err?.message || 'Unable to load registered devices.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
    return bleService.subscribeState(setBleState);
  }, [loadAll]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeviceId.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const rec = await api.registerDevice({
        device_id: newDeviceId.trim(),
        product_id: newProductId,
        nickname: newNickname.trim() || undefined,
      });
      setProvisionTargetId(rec.device_id);
      if (onSelectActiveDevice) onSelectActiveDevice(rec.device_id);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Device registration failed.');
    } finally {
      setBusy(false);
    }
  };

  const handlePairBle = async (deviceId: string) => {
    setError(null);
    const ok = await bleService.connect(deviceId);
    if (ok) {
      await api.pairDevice(deviceId, 'BLE').catch(() => {});
      await loadAll();
    } else {
      setError(bleService.getState().lastError || 'Web Bluetooth pairing failed.');
    }
  };

  const handleUnpair = async (deviceId: string) => {
    setError(null);
    try {
      if (bleState.connected && bleState.deviceId === deviceId) {
        bleService.disconnect();
      }
      await api.unpairDevice(deviceId);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Unpair failed.');
    }
  };

  const handleRemove = async (deviceId: string) => {
    setError(null);
    try {
      await api.removeRegisteredDevice(deviceId);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Delete failed.');
    }
  };

  return (
    <div className="w-full max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-5 sm:space-y-6 text-left">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Universal Device Management &amp; Connectivity
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Register multiple hardware units under your UID, pair over Web Bluetooth BLE, and provision Wi-Fi.
          </p>
        </div>
        <button
          type="button"
          onClick={loadAll}
          className="self-start sm:self-auto inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 shrink-0"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Status
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Register New Product / Device */}
      <form
        onSubmit={handleRegister}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="text-sm font-bold text-slate-900 dark:text-white">Register New Hardware Device</h2>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <FieldInput
            label="Unique Device ID"
            placeholder="esp32c3-patch-01"
            value={newDeviceId}
            onChange={(e) => setNewDeviceId(e.target.value)}
            required
          />
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
              Hardware Product Line
            </label>
            <select
              value={newProductId}
              onChange={(e) => setNewProductId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              {products.map((p) => (
                <option key={p.product_id} value={p.product_id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <FieldInput
            label="Device Nickname"
            placeholder="Living Room ECG Unit"
            value={newNickname}
            onChange={(e) => setNewNickname(e.target.value)}
          />
        </div>
        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1542A1] px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-800 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {busy ? 'Registering...' : 'Register & Claim Ownership'}
          </button>
        </div>
      </form>

      {/* Registered Devices List */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white">
          Your Registered Devices ({devices.length})
        </h2>
        {loading ? (
          <p className="mt-4 text-xs text-slate-500">Loading device registry...</p>
        ) : devices.length === 0 ? (
          <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
            No devices registered to your account yet. Use the form above to claim <code>esp32c3-patch-01</code> or
            add a new device ID.
          </p>
        ) : (
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            {devices.map((dev) => {
              const liveSource =
                dev.ble_status === 'CONNECTED'
                  ? 'BLE Live'
                  : dev.wifi_status === 'CONNECTED'
                    ? 'Wi-Fi Cloud Sync'
                    : 'Disconnected / Unavailable';

              return (
                <div
                  key={dev.device_id}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <Cpu className="h-4 w-4 text-[#1542A1]" />
                        <span className="text-sm font-bold text-slate-900 dark:text-white">{dev.nickname}</span>
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        ID: <code>{dev.device_id}</code> • FW {dev.firmware_version}
                      </div>
                    </div>
                    <DataSourceBadge source={liveSource} />
                  </div>

                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                    <div className="rounded-lg bg-white px-2.5 py-1.5 dark:bg-slate-900 min-w-0 truncate">
                      <Bluetooth className="mb-0.5 h-3 w-3 text-blue-600 inline mr-1" />
                      BLE: <strong>{dev.ble_status}</strong>
                    </div>
                    <div className="rounded-lg bg-white px-2.5 py-1.5 dark:bg-slate-900 min-w-0 truncate">
                      <Wifi className="mb-0.5 h-3 w-3 text-sky-600 inline mr-1" />
                      Wi-Fi: <strong>{dev.wifi_status}</strong>
                    </div>
                    <div className="rounded-lg bg-white px-2.5 py-1.5 dark:bg-slate-900 min-w-0 truncate">
                      <Cloud className="mb-0.5 h-3 w-3 text-emerald-600 inline mr-1" />
                      Cloud: <strong>{dev.cloud_status}</strong>
                    </div>
                  </div>

                  {dev.wifi_ssid && (
                    <p className="mt-2 text-[11px] text-slate-500">
                      Provisioned Wi-Fi SSID: <strong>{dev.wifi_ssid}</strong>
                    </p>
                  )}

                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handlePairBle(dev.device_id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#1542A1] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-800"
                    >
                      <Bluetooth className="h-3 w-3" />
                      Pair BLE
                    </button>
                    <button
                      type="button"
                      onClick={() => setProvisionTargetId(dev.device_id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <Wifi className="h-3 w-3" />
                      Select for Wi-Fi Setup
                    </button>
                    <button
                      type="button"
                      onClick={() => handleUnpair(dev.device_id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <Unplug className="h-3 w-3" />
                      Unpair
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemove(dev.device_id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:bg-slate-900 dark:text-red-400"
                    >
                      <Trash2 className="h-3 w-3" />
                      Remove
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Browser Web Bluetooth Wi-Fi Provisioning */}
      <WifiProvisionPanel
        deviceId={provisionTargetId}
        bleSupported={bleState.supported}
        bleConnected={bleState.connected}
        onProvisioned={() => loadAll()}
      />

      {/* Verified Firmware Registry */}
      {firmwareList.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Verified Firmware Releases</h2>
          {firmwareList.map((fw) => (
            <div key={fw.version} className="mt-3 text-xs text-slate-600 dark:text-slate-300">
              <p className="font-semibold text-slate-900 dark:text-white">
                v{fw.version} ({fw.mcu}) — Released {fw.released_at}
              </p>
              <p className="mt-1">{fw.safety_notice}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
