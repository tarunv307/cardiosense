import React, { useEffect, useState } from 'react';
import {
  X,
  Wifi,
  Smartphone,
  Radio,
  CheckCircle2,
  Battery,
  Bluetooth,
  Cloud,
  RefreshCw,
  AlertTriangle,
  WifiOff,
} from 'lucide-react';
import {
  FirebaseSyncStatus,
  HardwareDeviceStatus,
} from '../../types/ecg';
import { bleService, BLEConnectionState } from '../../services/bleService';
import { pwaService } from '../../services/pwaService';
import { api } from '../../services/api';

interface DeviceModalProps {
  isOpen: boolean;
  onClose: () => void;
  deviceId: string;
  onChangeDeviceId: (id: string) => void;
  connectionStatus: string;
  hardwareStatus: HardwareDeviceStatus | null;
  firebaseStatus: FirebaseSyncStatus | null;
  enableDemoMode: boolean;
  streamMode: 'live' | 'demo';
  onChangeStreamMode: (mode: 'live' | 'demo') => void;
  selectedScenario: string;
  onSelectScenario: (scenario: string) => void;
  onRefreshStatus: () => void;
}

export const DeviceModal: React.FC<DeviceModalProps> = ({
  isOpen,
  onClose,
  deviceId,
  onChangeDeviceId,
  connectionStatus,
  hardwareStatus,
  firebaseStatus,
  enableDemoMode,
  streamMode,
  onChangeStreamMode,
  selectedScenario,
  onSelectScenario,
  onRefreshStatus,
}) => {
  const [bleState, setBleState] = useState<BLEConnectionState>(bleService.getState());
  const [isSyncingFirebase, setIsSyncingFirebase] = useState(false);

  useEffect(() => {
    return bleService.subscribeState(setBleState);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) {
      window.addEventListener('keydown', handleKeyDown);
      onRefreshStatus();
    }
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isConnected =
    bleState.connected ||
    Boolean(hardwareStatus?.connected) ||
    connectionStatus === 'CONNECTED' ||
    connectionStatus === 'STREAMING';

  const handleConnectBLE = async () => {
    onChangeStreamMode('live');
    const ok = await bleService.connect(deviceId);
    if (ok) {
      onRefreshStatus();
    }
  };

  const handleDisconnectBLE = () => {
    bleService.disconnect();
    onRefreshStatus();
  };

  const handleSyncFirebase = async () => {
    try {
      setIsSyncingFirebase(true);
      await api.syncFirebaseNow();
      onRefreshStatus();
    } catch (err) {
      console.error('Firebase sync failed', err);
    } finally {
      setIsSyncingFirebase(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-navy/40 backdrop-blur-xs p-4 cursor-pointer"
      onClick={onClose}
    >
      <div
        className="bg-surface rounded-2xl border border-border shadow-elevated w-full max-w-lg max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-200 cursor-default text-left"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-border flex items-center justify-between bg-[#F5F8FC] sticky top-0 z-10">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-teal-light border border-teal/20 flex items-center justify-center text-teal">
              <Radio className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-navy">ESP32-C3 Hardware &amp; Cloud Setup</h3>
              <p className="text-xs text-navy-secondary">
                BLE Web Bluetooth, Wi-Fi Telemetry &amp; Firebase Sync
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-navy-secondary hover:text-navy hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4">
          {/* Device ID Configuration */}
          <div>
            <label className="text-[11px] font-semibold text-navy block mb-1">
              Target Hardware Device ID
            </label>
            <input
              type="text"
              value={deviceId}
              onChange={(e) => onChangeDeviceId(e.target.value)}
              placeholder="esp32c3-patch-01"
              className="w-full px-3 py-2 rounded-lg border border-border text-xs font-mono bg-canvas text-navy focus:border-teal focus:outline-none"
            />
          </div>

          {/* Live Hardware Status Card */}
          <div className="p-4 rounded-xl border border-border bg-canvas space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-action" />
                <span className="font-semibold text-xs text-navy">
                  {bleState.connected
                    ? bleState.deviceName || 'ESP32-C3 BLE'
                    : `ESP32-C3 (${deviceId})`}
                </span>
              </div>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 ${
                  hardwareStatus?.lead_off
                    ? 'bg-status-warning-bg text-status-warning border border-status-warning/20'
                    : isConnected
                    ? 'bg-status-success-bg text-status-success border border-status-success/20'
                    : 'bg-slate-100 text-navy-secondary border border-border'
                }`}
              >
                {hardwareStatus?.lead_off ? (
                  <>
                    <AlertTriangle className="w-3 h-3" />
                    AD8232 Lead-Off
                  </>
                ) : isConnected ? (
                  <>
                    <span className="w-1.5 h-1.5 rounded-full bg-status-success animate-pulse" />
                    Connected &bull; {hardwareStatus?.data_source || (bleState.connected ? 'LIVE_BLE' : 'LIVE_WIFI')}
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3 h-3" />
                    Unavailable / Disconnected
                  </>
                )}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] pt-1">
              <div>
                <span className="text-navy-secondary flex items-center gap-1">
                  <Battery className="w-3 h-3 text-action" /> Battery
                </span>
                <span className="font-semibold text-navy font-mono">
                  {hardwareStatus?.connected && hardwareStatus.battery_pct != null
                    ? `${Math.round(hardwareStatus.battery_pct)}%`
                    : 'Unavailable'}
                </span>
              </div>
              <div>
                <span className="text-navy-secondary block">AD8232 Contact</span>
                <span className="font-semibold text-navy">
                  {!hardwareStatus?.connected
                    ? 'Unavailable'
                    : hardwareStatus.lead_off
                    ? 'Lead Off (Check)'
                    : 'Attached'}
                </span>
              </div>
              <div>
                <span className="text-navy-secondary block">Effective Fs</span>
                <span className="font-semibold font-mono text-navy">
                  {hardwareStatus?.connected && hardwareStatus.effective_sample_rate_hz
                    ? `${hardwareStatus.effective_sample_rate_hz} Hz`
                    : hardwareStatus?.connected && hardwareStatus.sampling_rate_hz
                    ? `${hardwareStatus.sampling_rate_hz} Hz`
                    : 'Unavailable'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] pt-1 border-t border-border/70">
              <div>
                <span className="text-navy-secondary block">Packets Rx</span>
                <span className="font-mono font-semibold text-navy">
                  {hardwareStatus?.packets_received ?? bleState.packetsReceived}
                </span>
              </div>
              <div>
                <span className="text-navy-secondary block">Missing Packets</span>
                <span
                  className={`font-mono font-semibold ${
                    (hardwareStatus?.missing_packets_count ?? bleState.missingPackets) > 0
                      ? 'text-status-warning'
                      : 'text-navy'
                  }`}
                >
                  {hardwareStatus?.missing_packets_count ?? bleState.missingPackets}
                </span>
              </div>
              <div>
                <span className="text-navy-secondary block">Wi-Fi RSSI</span>
                <span className="font-mono font-semibold text-navy">
                  {hardwareStatus?.connected && hardwareStatus.rssi_dbm != null
                    ? `${hardwareStatus.rssi_dbm} dBm`
                    : 'Unavailable'}
                </span>
              </div>
            </div>

            {/* Web Bluetooth Connect / Disconnect */}
            <div className="pt-2 space-y-2">
              {bleState.connected ? (
                <button
                  onClick={handleDisconnectBLE}
                  className="w-full py-2 rounded-lg border border-border bg-surface text-xs font-semibold text-navy-secondary hover:text-status-critical hover:border-status-critical/40 transition-colors flex items-center justify-center gap-1.5"
                >
                  <Bluetooth className="w-3.5 h-3.5" />
                  Disconnect BLE Sensor
                </button>
              ) : (
                <button
                  onClick={handleConnectBLE}
                  disabled={!bleState.supported}
                  className="w-full py-2 rounded-lg bg-action hover:bg-action-hover disabled:bg-slate-300 text-white text-xs font-semibold transition-colors shadow-xs flex items-center justify-center gap-1.5"
                >
                  <Bluetooth className="w-3.5 h-3.5" />
                  {bleState.reconnecting
                    ? 'Reconnecting BLE...'
                    : 'Pair & Stream via Web Bluetooth (BLE)'}
                </button>
              )}

              {!bleState.supported && (
                <p className="text-[11px] text-status-warning leading-relaxed">
                  {pwaService.getState().isIOSSafari
                    ? 'Web Bluetooth (BLE) is not supported on iOS Safari. Use ESP32-C3 Wi-Fi HTTP telemetry or Firebase Cloud Sync on iPhone/iPad.'
                    : `Web Bluetooth is unavailable in ${pwaService.getState().browserPlatformLabel}. Use Google Chrome or Microsoft Edge on desktop/Android for BLE, or connect via ESP32-C3 Wi-Fi / Firebase Cloud Sync.`}
                </p>
              )}

              {bleState.lastError && (
                <p className="text-[11px] text-status-critical">{bleState.lastError}</p>
              )}
            </div>
          </div>

          {/* Wi-Fi Direct & Firebase Cloud Sync Card */}
          <div className="p-4 rounded-xl border border-border bg-canvas space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cloud className="w-4 h-4 text-action" />
                <span className="font-semibold text-xs text-navy">Firebase Realtime Database Sync</span>
              </div>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                  firebaseStatus?.sync_state === 'SYNCED'
                    ? 'bg-status-success-bg text-status-success'
                    : firebaseStatus?.sync_state === 'OFFLINE_BUFFERED'
                    ? 'bg-status-warning-bg text-status-warning'
                    : 'bg-slate-100 text-navy-secondary'
                }`}
              >
                {firebaseStatus?.sync_state || 'CHECKING'}
              </span>
            </div>

            <div className="text-[11px] text-navy-secondary space-y-1">
              <p>
                <strong>Wi-Fi Ingestion Endpoint:</strong>{' '}
                <code className="font-mono text-navy bg-surface px-1.5 py-0.5 rounded border border-border">
                  POST /api/hardware/telemetry
                </code>
              </p>
              <p>
                <strong>Cloud Database:</strong>{' '}
                {firebaseStatus?.configured
                  ? firebaseStatus.database_url
                  : 'Not configured (set FIREBASE_DATABASE_URL)'}
              </p>
              <p>
                <strong>Project ID:</strong>{' '}
                <span className="font-mono text-navy">{firebaseStatus?.project_id || 'Unconfigured'}</span>{' '}
                &bull; <strong>Auth Mode:</strong>{' '}
                <span className="font-mono text-navy">{firebaseStatus?.backend_auth_mode || 'NONE'}</span>
              </p>
              {firebaseStatus?.project_id_mismatch_warning && (
                <p className="text-status-warning bg-status-warning-bg p-2 rounded-lg border border-status-warning/30">
                  {firebaseStatus.project_id_mismatch_warning}
                </p>
              )}
              {firebaseStatus?.last_error && (
                <p className="text-status-critical break-all">
                  <strong>Last Sync Error:</strong> {firebaseStatus.last_error}
                </p>
              )}
              {firebaseStatus && firebaseStatus.queued_items > 0 && (
                <p className="text-status-warning font-semibold">
                  {firebaseStatus.queued_items} offline record(s) queued — will flush automatically on reconnect.
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    setIsSyncingFirebase(true);
                    await api.testFirebaseConnection();
                    onRefreshStatus();
                  } finally {
                    setIsSyncingFirebase(false);
                  }
                }}
                disabled={isSyncingFirebase || !firebaseStatus?.configured}
                className="py-1.5 rounded-lg border border-border bg-surface hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-navy flex items-center justify-center gap-1.5 transition-colors"
              >
                <Cloud className="w-3.5 h-3.5 text-action" />
                Test Connection
              </button>

              <button
                type="button"
                onClick={handleSyncFirebase}
                disabled={isSyncingFirebase || !firebaseStatus?.configured}
                className="py-1.5 rounded-lg border border-border bg-surface hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-navy flex items-center justify-center gap-1.5 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingFirebase ? 'animate-spin' : ''}`} />
                Sync &amp; Hydrate
              </button>
            </div>
          </div>

          {/* Demo Simulation Mode (Only shown when ENABLE_DEMO_MODE=true) */}
          {enableDemoMode ? (
            <div className="p-4 rounded-xl border border-status-warning/30 bg-status-warning-bg/30 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-navy">
                  Engineering Demo Mode (ENABLE_DEMO_MODE=true)
                </label>
                <div className="flex items-center gap-1 bg-surface p-0.5 rounded-lg border border-border text-[11px]">
                  <button
                    onClick={() => onChangeStreamMode('live')}
                    className={`px-2 py-1 rounded font-semibold ${
                      streamMode === 'live' ? 'bg-action text-white' : 'text-navy-secondary'
                    }`}
                  >
                    Live Hardware
                  </button>
                  <button
                    onClick={() => onChangeStreamMode('demo')}
                    className={`px-2 py-1 rounded font-semibold ${
                      streamMode === 'demo' ? 'bg-status-warning text-white' : 'text-navy-secondary'
                    }`}
                  >
                    Demo
                  </button>
                </div>
              </div>

              {streamMode === 'demo' && (
                <div className="space-y-1.5 pt-1 text-xs">
                  {[
                    { id: 'rec_normal_01', label: 'Normal Sinus Rhythm (Demo)' },
                    { id: 'rec_afib_02', label: 'Atrial Fibrillation (Demo)' },
                    { id: 'rec_pvc_05', label: 'Ventricular Ectopy / PVC (Demo)' },
                    { id: 'rec_noise_06', label: 'Motion Artifact / Lead-Off (Demo)' },
                  ].map((scen) => (
                    <div
                      key={scen.id}
                      onClick={() => onSelectScenario(scen.id)}
                      className={`p-2.5 rounded-lg border cursor-pointer flex items-center justify-between ${
                        selectedScenario === scen.id
                          ? 'border-teal bg-teal-light/40'
                          : 'border-border bg-surface'
                      }`}
                    >
                      <span className="font-medium text-navy">{scen.label}</span>
                      {selectedScenario === scen.id && <CheckCircle2 className="w-4 h-4 text-action" />}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="p-3 rounded-xl border border-border bg-canvas text-[11px] text-navy-secondary flex items-center gap-2">
              <Wifi className="w-4 h-4 text-action shrink-0" />
              <span>
                <strong>Production Data Integrity:</strong> Simulated sensor data is disabled. Connect your ESP32-C3 (BLE or Wi-Fi) or upload an ECG recording.
              </span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-border bg-[#F5F8FC] flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-action hover:bg-action-hover text-white text-xs font-semibold transition-colors shadow-xs"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
