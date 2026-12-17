import React, { useState, useEffect, useRef } from 'react';
import {
  Activity,
  Heart,
  ShieldCheck,
  Zap,
  Play,
  Pause,
  Square,
  Wifi,
  WifiOff,
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Clock,
  ChevronRight,
  Sliders,
  Info,
  ShieldAlert,
  Cpu,
  BookOpenCheck,
  Bluetooth,
  Cloud,
  Save,
  Move,
} from 'lucide-react';
import { LiveECGCanvas } from '../components/ecg/LiveECGCanvas';
import { MainNavTab } from '../components/layout/TopNav';
import {
  CompleteAnalysisResult,
  DataSourceType,
  FallEvent,
  FirebaseSyncStatus,
  HardwareDeviceStatus,
} from '../types/ecg';
import { bleService } from '../services/bleService';
import { api } from '../services/api';
import { firebaseAuth } from '../services/firebaseAuth';

interface LiveMonitoringPageProps {
  deviceId: string;
  connectionStatus: string;
  onSetConnectionStatus: (status: string) => void;
  dataSource: DataSourceType;
  onSetDataSource: (src: DataSourceType) => void;
  hardwareStatus: HardwareDeviceStatus | null;
  firebaseStatus: FirebaseSyncStatus | null;
  enableDemoMode: boolean;
  streamMode: 'live' | 'demo';
  selectedScenario: string;
  onNavigate: (tab: MainNavTab) => void;
  onOpenDeviceModal: () => void;
  onFallEventUpdate: (evt: FallEvent | null) => void;
  onSessionSaved: (result: CompleteAnalysisResult) => void;
}

export const LiveMonitoringPage: React.FC<LiveMonitoringPageProps> = ({
  deviceId,
  connectionStatus,
  onSetConnectionStatus,
  dataSource,
  onSetDataSource,
  hardwareStatus,
  firebaseStatus,
  enableDemoMode,
  streamMode,
  selectedScenario,
  onNavigate,
  onOpenDeviceModal,
  onFallEventUpdate,
  onSessionSaved,
}) => {
  const [isMonitoring, setIsMonitoring] = useState<boolean>(true);
  const [liveSamples, setLiveSamples] = useState<number[]>([]);
  const [samplingRate, setSamplingRate] = useState<number>(250);
  const [liveBpm, setLiveBpm] = useState<number | null>(null);
  const [liveSqi, setLiveSqi] = useState<number | null>(null);
  const [liveSqiStatus, setLiveSqiStatus] = useState<string>('UNAVAILABLE');
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [missingPackets, setMissingPackets] = useState<number>(0);
  const [packetsReceived, setPacketsReceived] = useState<number>(0);
  const [leadOff, setLeadOff] = useState<boolean | null>(null);
  const [accelMagG, setAccelMagG] = useState<number | null>(null);
  const [gyroMagDps, setGyroMagDps] = useState<number | null>(null);
  const [motionState, setMotionState] = useState<string>('Unavailable');

  const [screeningText, setScreeningText] = useState<string>(
    'Hardware disconnected — awaiting ESP32-C3 sensor stream'
  );
  const [screeningCode, setScreeningCode] = useState<string>('DISCONNECTED');

  const [analysedWindow, setAnalysedWindow] = useState<{
    start_sec: number;
    end_sec: number;
    duration_sec: number;
  }>({ start_sec: 0, end_sec: 0, duration_sec: 0 });

  const [whyGenerated, setWhyGenerated] = useState<string>(
    'No live telemetry packets received yet. Connect your ESP32-C3 via BLE or Wi-Fi.'
  );

  const [signalCharacteristics, setSignalCharacteristics] = useState<{
    mean_rr_ms: number | null;
    rmssd_ms: number | null;
    qrs_duration_ms: number | null;
    p_wave_present: boolean | null;
    resting_rate_bpm: number | null;
  }>({
    mean_rr_ms: null,
    rmssd_ms: null,
    qrs_duration_ms: null,
    p_wave_present: null,
    resting_rate_bpm: null,
  });

  const [processingPipeline] = useState<string>(
    'AD8232 -> Butterworth (0.5-40Hz) -> Pan-Tompkins QRS -> CardioSense-Net v2.4'
  );
  const [modelVersion] = useState<string>('CardioSense-Net v2.4 (Calibrated Ensemble)');
  const [algorithmUsed] = useState<string>('Pan-Tompkins QRS Wavelet + Welch Spectral SQI');

  const [events, setEvents] = useState<
    { id: string; time: number; type: string; message: string; snippet: number[] }[]
  >([]);
  const [selectedEvent, setSelectedEvent] = useState<{
    id: string;
    time: number;
    type: string;
    message: string;
    snippet: number[];
  } | null>(null);

  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const eventSourceRef = useRef<EventSource | null>(null);

  // Direct BLE packet subscription for lowest-latency oscilloscope rendering
  useEffect(() => {
    const unsub = bleService.subscribePackets((pkt) => {
      if (!isMonitoring) return;
      if (pkt.ecg_samples && pkt.ecg_samples.length > 0) {
        setLiveSamples((prev) => {
          const next = [...prev, ...pkt.ecg_samples];
          return next.length > 2500 ? next.slice(-2500) : next;
        });
      }
      if (pkt.sampling_rate_hz) setSamplingRate(pkt.sampling_rate_hz);
      setLeadOff(pkt.lead_off);
      onSetDataSource('LIVE_BLE');
      onSetConnectionStatus(pkt.lead_off ? 'LEAD_OFF' : 'CONNECTED');
    });
    return () => {
      unsub();
    };
  }, [isMonitoring]);

  // Manage continuous SSE stream (Hardware Live or strictly-gated Demo)
  useEffect(() => {
    if (!isMonitoring) {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      return;
    }

    let cancelled = false;
    let es: EventSource | null = null;

    const connectStream = async () => {
      const token = await firebaseAuth.getIdToken(false);
      if (cancelled) return;

      const effectiveMode = enableDemoMode && streamMode === 'demo' ? 'demo' : 'live';
      const apiBase = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
      const tokenParam = token ? `&token=${encodeURIComponent(token)}` : '';
      const url = `${apiBase}/api/stream/live-ecg?mode=${effectiveMode}&device_id=${encodeURIComponent(
        deviceId
      )}&scenario=${encodeURIComponent(selectedScenario)}${tokenParam}`;

      es = new EventSource(url);
      eventSourceRef.current = es;

      es.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);

          // Append samples unless BLE already delivered the raw samples for immediate plotting
          if (data.samples && Array.isArray(data.samples) && data.samples.length > 0) {
            if (data.data_source !== 'LIVE_BLE' || !bleService.getState().connected) {
              setLiveSamples((prev) => {
                const next = [...prev, ...data.samples];
                return next.length > 2500 ? next.slice(-2500) : next;
              });
            }
          }

          if (data.sampling_rate) setSamplingRate(data.sampling_rate);
          if (data.connection_status) onSetConnectionStatus(data.connection_status);
          if (data.data_source) onSetDataSource(data.data_source as DataSourceType);

          setLiveBpm(data.bpm !== undefined ? data.bpm : null);
          setLiveSqi(data.sqi_score !== undefined ? data.sqi_score : null);
          setLiveSqiStatus(data.sqi_status || 'UNAVAILABLE');
          setElapsedSec(data.elapsed_seconds ?? 0);
          if (data.lead_off !== undefined) setLeadOff(data.lead_off);
          if (data.missing_packets_count !== undefined) setMissingPackets(data.missing_packets_count);
          if (data.packets_received !== undefined) setPacketsReceived(data.packets_received);
          if (data.accel_magnitude_g !== undefined) setAccelMagG(data.accel_magnitude_g);
          if (data.gyro_magnitude_dps !== undefined) setGyroMagDps(data.gyro_magnitude_dps);
          if (data.motion_state) setMotionState(data.motion_state);

          if (data.screening_category) setScreeningText(data.screening_category);
          if (data.screening_code) setScreeningCode(data.screening_code);
          if (data.analysed_window) setAnalysedWindow(data.analysed_window);
          if (data.why_generated) setWhyGenerated(data.why_generated);
          if (data.signal_characteristics) setSignalCharacteristics(data.signal_characteristics);
          if (data.active_fall_event !== undefined) onFallEventUpdate(data.active_fall_event);

          if (data.event_flag) {
            const newEvt = {
              id: `evt_${Date.now()}`,
              time: data.event_flag.timestamp_sec,
              type: data.event_flag.type,
              message: data.event_flag.message,
              snippet: data.samples || [],
            };
            setEvents((prev) => [newEvt, ...prev.slice(0, 9)]);
          }
        } catch (err) {
          console.error('Failed to parse SSE packet', err);
        }
      };

      es.onerror = () => {
        onSetConnectionStatus('RECONNECTING');
      };
    };

    connectStream();

    return () => {
      cancelled = true;
      if (es) es.close();
      eventSourceRef.current = null;
    };
  }, [isMonitoring, deviceId, enableDemoMode, streamMode, selectedScenario]);

  const handleStart = () => {
    setIsMonitoring(true);
  };

  const handlePause = () => {
    setIsMonitoring(false);
  };

  const handleStop = async () => {
    setIsMonitoring(false);
    setLiveSamples([]);
    setEvents([]);
    setElapsedSec(0);
    setLiveBpm(null);
    setLiveSqi(null);
    setLiveSqiStatus('UNAVAILABLE');
    try {
      await api.resetHardwareSession(deviceId);
    } catch {
      // Ignore reset errors if offline
    }
  };

  const handleSaveSession = async () => {
    try {
      setIsSaving(true);
      setSaveMessage(null);
      const saved = await api.saveHardwareSession(deviceId);
      setSaveMessage(`Saved recording "${saved.metadata.name}" to History & Cloud.`);
      onSessionSaved(saved);
    } catch (err: any) {
      setSaveMessage(err?.message || 'Unable to save session — need at least 2s of hardware ECG.');
    } finally {
      setIsSaving(false);
    }
  };

  const formatTime = (totalSec: number) => {
    const mins = Math.floor(totalSec / 60);
    const secs = Math.floor(totalSec % 60);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const isDisconnected = connectionStatus === 'DISCONNECTED' || dataSource === 'DISCONNECTED';
  const isLeadOff = connectionStatus === 'LEAD_OFF' || leadOff === true;
  const isPoorSignal = liveSqiStatus === 'INSUFFICIENT' || liveSqiStatus === 'UNAVAILABLE' || isLeadOff;
  const isSimulation = dataSource === 'DEMO_SIMULATED';

  const sourceBadgeLabel =
    dataSource === 'LIVE_BLE'
      ? 'Live BLE (ESP32-C3)'
      : dataSource === 'LIVE_WIFI'
      ? 'Live Wi-Fi (ESP32-C3)'
      : dataSource === 'FIREBASE_CLOUD'
      ? 'Firebase Cloud Sync'
      : dataSource === 'DEMO_SIMULATED'
      ? 'Demo Simulation'
      : 'Hardware Disconnected';

  return (
    <div className="w-full max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-5 sm:space-y-6 overflow-x-hidden">
      {/* 1. Header */}
      <div className="bg-surface rounded-2xl border border-border p-4 sm:p-6 shadow-card flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 mb-1">
            <span
              className={`w-3 h-3 rounded-full ${
                isDisconnected
                  ? 'bg-slate-300'
                  : isLeadOff
                  ? 'bg-status-warning animate-pulse'
                  : 'bg-teal animate-pulse'
              }`}
            />
            <h1 className="text-xl sm:text-2xl font-extrabold text-navy tracking-tight">
              Real-Time Cardiovascular &amp; Fall Monitoring
            </h1>
            <span
              className={`px-2.5 py-0.5 rounded text-[11px] font-semibold border ${
                dataSource === 'LIVE_BLE' || dataSource === 'LIVE_WIFI'
                  ? 'bg-status-success-bg text-status-success border-status-success/20'
                  : dataSource === 'FIREBASE_CLOUD'
                  ? 'bg-teal-light text-action border-teal/20'
                  : dataSource === 'DEMO_SIMULATED'
                  ? 'bg-status-warning-bg text-status-warning border-status-warning/20'
                  : 'bg-slate-100 text-navy-secondary border-border'
              }`}
            >
              {sourceBadgeLabel}
            </span>
            {firebaseStatus && (
              <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-canvas text-navy-secondary border border-border flex items-center gap-1">
                <Cloud className="w-3 h-3 text-action" />
                Firebase: {firebaseStatus.sync_state}
              </span>
            )}
          </div>
          <p className="text-xs text-navy-secondary">
            ESP32-C3 + AD8232 Single-Lead ECG &amp; MPU6050 Motion Telemetry &bull; Device:{' '}
            <span className="font-mono text-navy">{deviceId}</span>
          </p>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {isMonitoring ? (
            <button
              onClick={handlePause}
              className="px-3.5 py-2 rounded-xl border border-border bg-canvas text-navy font-semibold text-xs hover:bg-slate-100 transition-colors flex items-center gap-1.5 shadow-xs"
            >
              <Pause className="w-3.5 h-3.5 text-navy-secondary" />
              Pause
            </button>
          ) : (
            <button
              onClick={handleStart}
              className="px-3.5 py-2 rounded-xl bg-action hover:bg-action-hover text-white font-semibold text-xs transition-colors flex items-center gap-1.5 shadow-card"
            >
              <Play className="w-3.5 h-3.5" />
              {liveSamples.length > 0 ? 'Resume' : 'Start'}
            </button>
          )}

          <button
            onClick={handleStop}
            className="px-3 py-2 rounded-xl border border-border bg-surface text-navy-secondary hover:text-status-critical hover:bg-status-critical-bg transition-colors text-xs font-semibold flex items-center gap-1.5"
            title="Reset Stream & Clear Buffer"
          >
            <Square className="w-3.5 h-3.5" />
            Reset
          </button>

          <button
            onClick={handleSaveSession}
            disabled={isSaving || isDisconnected || liveSamples.length < 500}
            className="px-3.5 py-2 rounded-xl border border-teal/30 bg-teal-light text-action hover:bg-teal/15 disabled:opacity-50 transition-colors text-xs font-semibold flex items-center gap-1.5"
            title="Save buffered hardware recording to History & Firebase"
          >
            <Save className="w-3.5 h-3.5" />
            {isSaving ? 'Saving...' : 'Save Session'}
          </button>

          <button
            onClick={onOpenDeviceModal}
            className="px-3.5 py-2 rounded-xl bg-action hover:bg-action-hover text-white text-xs font-semibold transition-colors flex items-center gap-1.5 shadow-xs"
          >
            <Bluetooth className="w-3.5 h-3.5" />
            Connect Hardware
          </button>
        </div>
      </div>

      {saveMessage && (
        <div className="p-3 rounded-xl bg-teal-light border border-teal/30 text-xs text-navy flex items-center justify-between">
          <span>{saveMessage}</span>
          <button onClick={() => setSaveMessage(null)} className="font-bold text-action px-2">
            &times;
          </button>
        </div>
      )}

      {/* Demo mode warning banner (only if explicitly enabled) */}
      {isSimulation && (
        <div className="p-3.5 rounded-xl bg-status-warning-bg border border-status-warning/30 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-status-warning min-w-0">
            <Info className="w-4 h-4 shrink-0 font-bold" />
            <span>
              <strong>Engineering Demo Mode Active:</strong> Streaming calibrated benchmark recording (
              <span className="font-mono font-semibold">{selectedScenario}</span>). Disable{' '}
              <code>ENABLE_DEMO_MODE</code> in production.
            </span>
          </div>
          <button
            onClick={onOpenDeviceModal}
            className="text-[11px] font-bold text-status-warning underline whitespace-nowrap shrink-0"
          >
            Switch to Hardware
          </button>
        </div>
      )}

      {/* 2. Key Vital & Hardware Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4 text-left">
        {/* Metric 1: Real-Time Heart Rate */}
        <div className="bg-surface rounded-2xl border border-border border-t-4 border-t-status-critical p-3.5 sm:p-5 shadow-card min-w-0">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-xs font-semibold text-navy-secondary truncate">Heart Rate</span>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-status-critical-bg text-status-critical flex items-center justify-center shrink-0">
              <Heart className="w-4 h-4 fill-status-critical" />
            </div>
          </div>
          <div className="flex items-baseline gap-1.5 flex-wrap">
            <span className="text-base sm:text-2xl xl:text-3xl font-extrabold font-mono text-navy break-words leading-tight">
              {isDisconnected || isPoorSignal || liveBpm === null ? 'Unavailable' : liveBpm}
            </span>
            {!isDisconnected && !isPoorSignal && liveBpm !== null && (
              <span className="text-xs text-navy-secondary font-medium">BPM</span>
            )}
          </div>
          <span className="text-[11px] text-navy-secondary mt-1.5 block">
            {isDisconnected
              ? 'Hardware disconnected'
              : isLeadOff
              ? 'AD8232 electrode detached'
              : liveBpm === null
              ? 'Awaiting >= 2 QRS complexes'
              : liveBpm >= 60 && liveBpm <= 100
              ? 'Normal resting range (60–100 BPM)'
              : 'Outside typical resting range'}
          </span>
        </div>

        {/* Metric 2: Signal Quality Index */}
        <div className="bg-surface rounded-2xl border border-border border-t-4 border-t-teal p-3.5 sm:p-5 shadow-card min-w-0">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-xs font-semibold text-navy-secondary truncate">Signal Quality (SQI)</span>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-teal-light text-action flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline gap-1.5 flex-wrap">
            <span className="text-base sm:text-2xl xl:text-3xl font-extrabold font-mono text-navy break-words leading-tight">
              {isDisconnected || liveSqi === null ? 'Unavailable' : liveSqi}
            </span>
            {!isDisconnected && liveSqi !== null && (
              <span className="text-xs text-navy-secondary">/100</span>
            )}
          </div>
          <span
            className={`text-[11px] font-semibold mt-1.5 block truncate ${
              isDisconnected || isPoorSignal ? 'text-status-warning' : 'text-status-success'
            }`}
          >
            {isDisconnected
              ? 'Unavailable'
              : isLeadOff
              ? 'Lead-Off Detected'
              : liveSqiStatus}
          </span>
        </div>

        {/* Metric 3: MPU6050 Motion & Fall Sensor */}
        <div className="bg-surface rounded-2xl border border-border border-t-4 border-t-status-warning p-3.5 sm:p-5 shadow-card min-w-0">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-xs font-semibold text-navy-secondary truncate">MPU6050 Motion</span>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-status-warning-bg text-status-warning flex items-center justify-center shrink-0">
              <Move className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline gap-1.5 flex-wrap">
            <span className="text-base sm:text-2xl xl:text-3xl font-extrabold font-mono text-navy break-words leading-tight">
              {isDisconnected || accelMagG === null ? 'Unavailable' : accelMagG.toFixed(2)}
            </span>
            {!isDisconnected && accelMagG !== null && (
              <span className="text-xs text-navy-secondary font-mono">g</span>
            )}
          </div>
          <span className="text-[11px] text-navy-secondary mt-1.5 block truncate">
            {isDisconnected
              ? 'Sensor disconnected'
              : `${motionState}${gyroMagDps !== null ? ` • ${gyroMagDps.toFixed(0)}°/s` : ''}`}
          </span>
        </div>

        {/* Metric 4: Stream Duration & Packet Integrity */}
        <div className="bg-surface rounded-2xl border border-border border-t-4 border-t-teal p-3.5 sm:p-5 shadow-card min-w-0">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-xs font-semibold text-navy-secondary truncate">Stream Integrity</span>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-teal-light text-action flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="text-base sm:text-2xl xl:text-3xl font-extrabold font-mono text-navy break-words leading-tight">
            {isDisconnected ? 'Unavailable' : formatTime(elapsedSec)}
          </div>
          <span className="text-[11px] text-navy-secondary mt-1.5 block font-mono truncate">
            {isDisconnected
              ? '0 pkts/s'
              : `Rx: ${packetsReceived} • Lost: ${missingPackets}`}
          </span>
        </div>

        {/* Metric 5: Hardware Connection Status */}
        <div className="bg-surface rounded-2xl border border-border border-t-4 border-t-status-success p-3.5 sm:p-5 shadow-card col-span-2 lg:col-span-1 min-w-0">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-xs font-semibold text-navy-secondary truncate">Hardware Link</span>
            <div
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center shrink-0 ${
                isDisconnected
                  ? 'bg-slate-100 text-navy-secondary'
                  : isLeadOff
                  ? 'bg-status-warning-bg text-status-warning'
                  : 'bg-status-success-bg text-status-success'
              }`}
            >
              {isDisconnected ? <WifiOff className="w-4 h-4" /> : <Wifi className="w-4 h-4" />}
            </div>
          </div>
          <div className="flex items-center gap-2 mt-1">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isDisconnected
                  ? 'bg-slate-300'
                  : isLeadOff
                  ? 'bg-status-warning'
                  : 'bg-status-success animate-pulse'
              }`}
            />
            <span className="text-sm font-bold text-navy truncate">{connectionStatus}</span>
          </div>
          <span className="text-[11px] text-navy-secondary mt-1.5 block truncate">
            {isDisconnected
              ? 'Pair BLE or stream via Wi-Fi'
              : `${samplingRate} Hz • ${hardwareStatus?.transport || dataSource}`}
          </span>
        </div>
      </div>

      {/* 3. Live ECG Waveform Display */}
      <div className="space-y-2">
        {isDisconnected && liveSamples.length === 0 ? (
          <div className="bg-surface rounded-2xl border border-dashed border-border p-12 text-center shadow-card space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-slate-100 text-navy-secondary flex items-center justify-center mx-auto">
              <WifiOff className="w-7 h-7" />
            </div>
            <div>
              <h3 className="text-base font-bold text-navy">ESP32-C3 Sensor Disconnected — Data Unavailable</h3>
              <p className="text-xs text-navy-secondary max-w-lg mx-auto mt-1 leading-relaxed">
                Real-time ECG, BPM, and MPU6050 fall telemetry are unavailable until your ESP32-C3 device connects over Web Bluetooth (BLE), Wi-Fi (<code>/api/hardware/telemetry</code>), or Firebase Realtime Database.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                onClick={onOpenDeviceModal}
                className="px-5 py-2.5 rounded-xl bg-action hover:bg-action-hover text-white font-semibold text-xs transition-colors shadow-xs flex items-center gap-2"
              >
                <Bluetooth className="w-4 h-4" />
                Connect ESP32-C3 (BLE / Wi-Fi / Firebase)
              </button>
              <button
                onClick={() => onNavigate('recordings')}
                className="px-5 py-2.5 rounded-xl border border-border bg-surface text-navy font-semibold text-xs hover:bg-slate-50 transition-colors"
              >
                View Historical Recordings
              </button>
            </div>
          </div>
        ) : (
          <LiveECGCanvas
            samples={liveSamples}
            samplingRate={samplingRate}
            isStreaming={isMonitoring}
            onToggleStreaming={isMonitoring ? handlePause : handleStart}
            onClearBuffer={handleStop}
            connectionStatus={connectionStatus}
            dataSource={sourceBadgeLabel}
            missingPackets={missingPackets}
            height={320}
          />
        )}
      </div>

      {/* 4. Real-Time Screening & Explainability Panel */}
      <div className="bg-surface rounded-2xl border border-border p-4 sm:p-6 shadow-card space-y-5 sm:space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-border gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                screeningCode === 'NORMAL' && !isDisconnected && !isPoorSignal
                  ? 'bg-status-success-bg text-status-success'
                  : isDisconnected || isPoorSignal || screeningCode === 'ACQUIRING'
                  ? 'bg-status-warning-bg text-status-warning'
                  : 'bg-status-critical-bg text-status-critical'
              }`}
            >
              {screeningCode === 'NORMAL' && !isDisconnected && !isPoorSignal ? (
                <CheckCircle2 className="w-6 h-6" />
              ) : isDisconnected || isPoorSignal || screeningCode === 'ACQUIRING' ? (
                <HelpCircle className="w-6 h-6" />
              ) : (
                <AlertTriangle className="w-6 h-6" />
              )}
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-navy-secondary block">
                  Investigational Screening Observation (Not a Medical Diagnosis)
                </span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-canvas text-navy border border-border">
                  {modelVersion}
                </span>
              </div>
              <h2 className="text-base sm:text-lg font-bold text-navy mt-0.5">{screeningText}</h2>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              onClick={() => onNavigate('evidence')}
              className="px-3 py-1.5 rounded-lg border border-border text-xs font-semibold text-action hover:bg-teal-light transition-colors flex items-center gap-1.5"
            >
              <BookOpenCheck className="w-3.5 h-3.5" />
              Model Evidence
            </button>
            <button
              onClick={() => onNavigate('reports')}
              className="px-3 py-1.5 rounded-lg bg-action hover:bg-action-hover text-white text-xs font-semibold transition-colors flex items-center gap-1.5 shadow-xs"
            >
              Reports
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Three Essential Questions */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-left">
          <div className="p-5 rounded-2xl bg-canvas border border-border border-t-4 border-t-teal space-y-2 flex flex-col justify-between shadow-subtle">
            <div>
              <span className="font-bold text-navy flex items-center gap-1.5 text-xs mb-1.5">
                <Activity className="w-4 h-4 text-teal" /> 1. Signal Observation
              </span>
              <p className="text-navy-secondary leading-relaxed">{whyGenerated}</p>
            </div>
            <div className="pt-3 border-t border-border font-mono text-[11px] text-navy-secondary space-y-1">
              <div className="flex justify-between">
                <span>Analysed Window:</span>
                <strong className="text-navy">
                  {isDisconnected
                    ? 'Unavailable'
                    : `[${analysedWindow.start_sec.toFixed(1)}s – ${analysedWindow.end_sec.toFixed(1)}s]`}
                </strong>
              </div>
              <div className="flex justify-between">
                <span>Signal SQI:</span>
                <strong className="text-navy">
                  {isDisconnected || liveSqi === null ? 'Unavailable' : `${liveSqi}/100 (${liveSqiStatus})`}
                </strong>
              </div>
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-canvas border border-border border-t-4 border-t-teal space-y-2 flex flex-col justify-between shadow-subtle">
            <div>
              <span className="font-bold text-navy flex items-center gap-1.5 text-xs mb-1.5">
                <Cpu className="w-4 h-4 text-action" /> 2. Processing Pipeline
              </span>
              <p className="text-navy-secondary leading-relaxed">
                {processingPipeline}. Uses {algorithmUsed} directly on incoming AD8232 samples.
              </p>
            </div>
            <div className="pt-3 border-t border-border text-[11px] text-navy-secondary">
              <button
                onClick={() => onNavigate('evidence')}
                className="text-action font-semibold hover:underline flex items-center gap-1"
              >
                Inspect Validation Benchmarks <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-canvas border border-border border-t-4 border-t-status-warning space-y-2 flex flex-col justify-between shadow-subtle">
            <div>
              <span className="font-bold text-navy flex items-center gap-1.5 text-xs mb-1.5">
                <ShieldAlert className="w-4 h-4 text-status-warning" /> 3. Clinical Limitations
              </span>
              <p className="text-navy-secondary leading-relaxed">
                CardioSense is an investigational screening platform. Automated observations are <strong>not confirmed medical diagnoses</strong> and single-lead ECG cannot detect STEMI or localized ischemia.
              </p>
            </div>
            <div className="pt-3 border-t border-border text-[11px] text-status-warning font-semibold flex items-center gap-1">
              <AlertTriangle className="w-3 h-3" /> Consult a licensed physician for clinical diagnosis.
            </div>
          </div>
        </div>

        {/* Signal Characteristics Grid */}
        <div className="text-left">
          <span className="text-[10px] font-bold uppercase tracking-wider text-navy-secondary block mb-2">
            Measured Signal Characteristics (Current Live Window):
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3 text-xs">
            <div className="p-3 sm:p-3.5 rounded-xl bg-canvas border border-border min-w-0">
              <span className="text-[10px] text-navy-secondary block truncate">Mean R-R Interval</span>
              <span className="text-sm sm:text-base font-bold font-mono text-navy break-words block">
                {isDisconnected || signalCharacteristics.mean_rr_ms == null
                  ? 'Unavailable'
                  : `${signalCharacteristics.mean_rr_ms} ms`}
              </span>
            </div>

            <div className="p-3 sm:p-3.5 rounded-xl bg-canvas border border-border min-w-0">
              <span className="text-[10px] text-navy-secondary block truncate">HRV (RMSSD)</span>
              <span className="text-sm sm:text-base font-bold font-mono text-navy break-words block">
                {isDisconnected || signalCharacteristics.rmssd_ms == null
                  ? 'Unavailable'
                  : `${signalCharacteristics.rmssd_ms} ms`}
              </span>
            </div>

            <div className="p-3 sm:p-3.5 rounded-xl bg-canvas border border-border min-w-0">
              <span className="text-[10px] text-navy-secondary block truncate">QRS Duration</span>
              <span className="text-sm sm:text-base font-bold font-mono text-navy break-words block">
                {isDisconnected || signalCharacteristics.qrs_duration_ms == null
                  ? 'Unavailable'
                  : `${signalCharacteristics.qrs_duration_ms} ms`}
              </span>
            </div>

            <div className="p-3 sm:p-3.5 rounded-xl bg-canvas border border-border min-w-0">
              <span className="text-[10px] text-navy-secondary block truncate">P-Wave Activity</span>
              <span
                className={`text-xs font-bold block mt-1 break-words ${
                  isDisconnected || signalCharacteristics.p_wave_present === null
                    ? 'text-navy-secondary'
                    : signalCharacteristics.p_wave_present
                    ? 'text-status-success'
                    : 'text-status-critical'
                }`}
              >
                {isDisconnected || signalCharacteristics.p_wave_present === null
                  ? 'Unavailable'
                  : signalCharacteristics.p_wave_present
                  ? 'Consistent'
                  : 'Irregular / Absent'}
              </span>
            </div>

            <div className="p-3 sm:p-3.5 rounded-xl bg-canvas border border-border col-span-2 sm:col-span-1 min-w-0">
              <span className="text-[10px] text-navy-secondary block truncate">Measured Rate</span>
              <span className="text-sm sm:text-base font-bold font-mono text-navy break-words block">
                {isDisconnected || isPoorSignal || liveBpm === null ? 'Unavailable' : `${liveBpm} BPM`}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 5. Flagged Rhythm Events Timeline */}
      <div className="bg-surface rounded-2xl border border-border p-4 sm:p-6 shadow-card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-teal-light text-action flex items-center justify-center">
              <Zap className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-navy">Flagged Rhythm Events Timeline</h3>
              <p className="text-xs text-navy-secondary">
                Segments flagged in real-time from incoming hardware telemetry
              </p>
            </div>
          </div>

          <span className="text-xs font-mono bg-canvas px-2.5 py-1 rounded-lg text-navy-secondary border border-border">
            {events.length} flagged events
          </span>
        </div>

        {events.length > 0 ? (
          <div className="divide-y divide-border">
            {events.map((ev) => (
              <div
                key={ev.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-navy">{ev.message}</span>
                    <span className="font-mono text-navy-secondary text-[11px]">at {ev.time}s</span>
                  </div>
                  <p className="text-[11px] text-navy-secondary">
                    Lead I hardware telemetry snippet captured.
                  </p>
                </div>

                <button
                  onClick={() => setSelectedEvent(ev)}
                  className="self-start sm:self-center px-3 py-1.5 rounded-lg border border-border text-action font-semibold text-xs hover:bg-teal-light transition-colors"
                >
                  Inspect Segment
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="p-8 text-center text-xs text-navy-secondary bg-canvas rounded-xl border border-border">
            <CheckCircle2 className="w-6 h-6 text-status-success mx-auto mb-2 opacity-80" />
            <p className="font-semibold text-navy">
              {isDisconnected ? 'No active stream — awaiting hardware connection' : 'No irregular rhythm events flagged'}
            </p>
            <p className="text-[11px] text-navy-secondary mt-0.5">
              {isDisconnected
                ? 'Connect ESP32-C3 to begin real-time rhythm monitoring.'
                : 'Detected beats are currently exhibiting steady intervals.'}
            </p>
          </div>
        )}
      </div>

      {/* Snippet Modal */}
      {selectedEvent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy/40 backdrop-blur-xs p-4">
          <div className="bg-surface rounded-2xl border border-border shadow-elevated w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div>
                <h3 className="text-sm font-bold text-navy">Flagged Event Segment Inspection</h3>
                <span className="text-xs text-navy-secondary font-mono">
                  Timestamp: {selectedEvent.time}s &bull; {selectedEvent.message}
                </span>
              </div>
              <button
                onClick={() => setSelectedEvent(null)}
                className="p-1 rounded-lg text-navy-secondary hover:text-navy hover:bg-slate-100"
              >
                &times;
              </button>
            </div>

            <div className="p-3 bg-canvas rounded-xl border border-border text-xs font-mono text-navy">
              Raw Segment Samples: {selectedEvent.snippet.slice(0, 12).join(', ')} ...
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setSelectedEvent(null)}
                className="px-4 py-2 rounded-xl bg-action hover:bg-action-hover text-white font-semibold text-xs transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
