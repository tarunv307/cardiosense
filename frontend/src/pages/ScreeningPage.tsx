import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  HeartPulse,
  Info,
  Play,
  ShieldAlert,
  Square,
  Stethoscope,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  DigitalHealthReport,
  ECGQualityReport,
  HardwareDeviceStatus,
  HealthScreeningAnalysis,
  RecordingMetadata,
  ScreeningSessionRecord,
} from '../types/ecg';
import { api } from '../services/api';
import { MainNavTab } from '../components/layout/TopNav';

interface ScreeningPageProps {
  deviceId: string;
  hardwareStatus: HardwareDeviceStatus | null;
  recordings: RecordingMetadata[];
  onNavigate: (tab: MainNavTab) => void;
  onOpenDeviceModal: () => void;
  onRefreshRecordings: () => void;
}

export const ScreeningPage: React.FC<ScreeningPageProps> = ({
  deviceId,
  hardwareStatus,
  recordings,
  onNavigate,
  onOpenDeviceModal,
  onRefreshRecordings,
}) => {
  const [patientName, setPatientName] = useState<string>('');
  const [patientId, setPatientId] = useState<string>('');
  const [patientAge, setPatientAge] = useState<string>('');
  const [manualBenchmarkSec, setManualBenchmarkSec] = useState<number>(180);
  const [notes, setNotes] = useState<string>('');
  const [selectedRecordingId, setSelectedRecordingId] = useState<string>('');

  const [activeSession, setActiveSession] = useState<ScreeningSessionRecord | null>(null);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [qualityReport, setQualityReport] = useState<ECGQualityReport | null>(null);
  const [lastResult, setLastResult] = useState<{
    session: ScreeningSessionRecord;
    analysis: HealthScreeningAnalysis;
    report: DigitalHealthReport;
  } | null>(null);

  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    api
      .getEcgQuality({ deviceId })
      .then(setQualityReport)
      .catch(() => {});
  }, [deviceId, hardwareStatus?.connected]);

  useEffect(() => {
    if (!activeSession) {
      setElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      const ms = Date.now() - new Date(activeSession.started_at).getTime();
      setElapsedSec(Math.max(0, Math.round(ms / 1000)));
    }, 500);
    return () => clearInterval(timer);
  }, [activeSession]);

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setBusy(true);
      setErrorMsg(null);
      setLastResult(null);
      const started = await api.startScreening({
        device_id: deviceId,
        patient_name: patientName.trim() || 'Unassigned Patient',
        patient_id: patientId.trim() || undefined,
        patient_age: patientAge ? Number(patientAge) : undefined,
        manual_benchmark_sec: manualBenchmarkSec,
        notes: notes.trim() || undefined,
      });
      setActiveSession(started);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not start screening session.');
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    if (!activeSession) return;
    try {
      setBusy(true);
      setErrorMsg(null);
      const res = await api.stopScreening({
        session_id: activeSession.session_id,
        recording_id: selectedRecordingId || undefined,
      });
      setActiveSession(null);
      setLastResult(res);
      setQualityReport(res.analysis.quality_report);
      onRefreshRecordings();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not complete screening session.');
    } finally {
      setBusy(false);
    }
  };

  const handleCheckQuality = async () => {
    try {
      setErrorMsg(null);
      const q = await api.getEcgQuality({
        deviceId: selectedRecordingId ? undefined : deviceId,
        recordingId: selectedRecordingId || undefined,
      });
      setQualityReport(q);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Quality check failed.');
    }
  };

  const handleDownloadPdf = async (reportId: string) => {
    try {
      const blob = await api.downloadHealthReportPdf(reportId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cardiosense_report_${reportId}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to download PDF report.');
    }
  };

  const isConnected = Boolean(hardwareStatus?.connected);

  return (
    <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6 text-left">
      {/* Header */}
      <div className="bg-surface rounded-2xl border border-border shadow-card p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-teal-light text-action border border-teal/20 text-[11px] font-bold">
            <Stethoscope className="w-3.5 h-3.5" />
            Turbo Energy PS-01 · Timed Cardiac Screening
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-navy tracking-tight">
            Guided ECG Health Screening Workflow
          </h1>
          <p className="text-xs sm:text-sm text-navy-secondary max-w-2xl">
            Start and stop real hardware screening sessions, verify AD8232 ECG signal quality, generate 3-level screening triage, and measure real automated screening duration.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenDeviceModal}
            className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              isConnected
                ? 'bg-status-success-bg border-status-success/30 text-status-success'
                : 'bg-canvas border-border text-navy-secondary'
            }`}
          >
            {isConnected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {isConnected ? `Connected (${deviceId})` : 'Sensor Unavailable — Connect ESP32-C3'}
          </button>

          <button
            type="button"
            onClick={() => onNavigate('monitoring')}
            className="px-3.5 py-2 rounded-xl border border-border bg-canvas hover:bg-slate-100 text-navy text-xs font-semibold cursor-pointer"
          >
            Open Live Monitor
          </button>
        </div>
      </div>

      {/* Clinical Scope Disclaimer */}
      <div className="p-3.5 rounded-xl bg-teal-light border border-teal/25 text-xs text-navy flex items-start gap-2.5">
        <Info className="w-4 h-4 text-action shrink-0 mt-0.5" />
        <span>
          <strong>Screening Scope Disclosure:</strong> CardioSense provides AI-assisted ECG &amp; motion screening support,{' '}
          <strong>not</strong> a medical diagnosis. Uses ESP32-C3 + AD8232 ECG + MPU6050 only (no SpO2 or body temperature sensor).
        </span>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-status-critical-bg border border-status-critical/30 text-xs text-status-critical">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Start / Stop Control Panel */}
        <div className="lg:col-span-6 bg-surface rounded-2xl border border-border shadow-card p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-navy">1. Session Controls</h2>
            {activeSession ? (
              <span className="px-2.5 py-1 rounded-full bg-status-success-bg text-status-success text-[11px] font-mono font-bold animate-pulse">
                ACTIVE · {elapsedSec}s
              </span>
            ) : (
              <span className="px-2.5 py-1 rounded-full bg-canvas border border-border text-navy-secondary text-[11px] font-semibold">
                Idle
              </span>
            )}
          </div>

          <form onSubmit={handleStart} className="space-y-3.5 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-navy mb-1">Patient Name</label>
                <input
                  type="text"
                  disabled={Boolean(activeSession)}
                  value={patientName}
                  onChange={(e) => setPatientName(e.target.value)}
                  placeholder="e.g. Ananya Rao"
                  className="w-full px-3 py-2 rounded-xl border border-border bg-canvas text-navy"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-navy mb-1">Patient ID</label>
                  <input
                    type="text"
                    disabled={Boolean(activeSession)}
                    value={patientId}
                    onChange={(e) => setPatientId(e.target.value)}
                    placeholder="PT-104"
                    className="w-full px-3 py-2 rounded-xl border border-border bg-canvas text-navy font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-navy mb-1">Age</label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    disabled={Boolean(activeSession)}
                    value={patientAge}
                    onChange={(e) => setPatientAge(e.target.value)}
                    placeholder="54"
                    className="w-full px-3 py-2 rounded-xl border border-border bg-canvas text-navy font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-navy mb-1">
                  Manual Benchmark (sec)
                </label>
                <input
                  type="number"
                  min={30}
                  max={1800}
                  disabled={Boolean(activeSession)}
                  value={manualBenchmarkSec}
                  onChange={(e) => setManualBenchmarkSec(Number(e.target.value) || 180)}
                  className="w-full px-3 py-2 rounded-xl border border-border bg-canvas text-navy font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-navy mb-1">
                  Optional Recording Source
                </label>
                <select
                  value={selectedRecordingId}
                  onChange={(e) => setSelectedRecordingId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-border bg-canvas text-navy"
                >
                  <option value="">Live ESP32-C3 Hardware Stream</option>
                  {recordings.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-navy mb-1">Clinical Notes (Optional)</label>
              <input
                type="text"
                disabled={Boolean(activeSession)}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Resting checkup / post-walk check"
                className="w-full px-3 py-2 rounded-xl border border-border bg-canvas text-navy"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              {!activeSession ? (
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2.5 rounded-xl bg-action hover:bg-action-hover disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  Start Screening Session
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleStop}
                  className="px-4 py-2.5 rounded-xl bg-status-critical hover:opacity-90 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  Stop &amp; Generate Screening Report
                </button>
              )}

              <button
                type="button"
                onClick={handleCheckQuality}
                className="px-3.5 py-2.5 rounded-xl border border-border bg-canvas hover:bg-slate-100 text-navy text-xs font-semibold cursor-pointer"
              >
                Verify ECG Quality
              </button>
            </div>
          </form>
        </div>

        {/* Right: AI Data Quality Engine & Screening Classification */}
        <div className="lg:col-span-6 space-y-5">
          <div className="bg-surface rounded-2xl border border-border shadow-card p-4 sm:p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-navy flex items-center gap-2">
                <Activity className="w-4 h-4 text-action" />
                2. AI Data Quality Verification (Outcome 3)
              </h2>
              {qualityReport && (
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                    qualityReport.quality_label === 'GOOD'
                      ? 'bg-status-success-bg text-status-success'
                      : qualityReport.quality_label === 'NEEDS_REVIEW'
                      ? 'bg-status-warning-bg text-status-warning'
                      : 'bg-status-critical-bg text-status-critical'
                  }`}
                >
                  {qualityReport.quality_label}
                </span>
              )}
            </div>

            {qualityReport ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="p-3 rounded-xl bg-canvas border border-border">
                  <span className="text-[10px] text-navy-muted block">ECG Signal</span>
                  <span className="font-bold text-navy">{qualityReport.quality_label}</span>
                </div>
                <div className="p-3 rounded-xl bg-canvas border border-border">
                  <span className="text-[10px] text-navy-muted block">Detected Reason</span>
                  <span className="font-semibold text-navy">{qualityReport.reason}</span>
                </div>
                <div className="p-3 rounded-xl bg-canvas border border-border">
                  <span className="text-[10px] text-navy-muted block">AI Action</span>
                  <span className="font-bold text-action">{qualityReport.ai_action}</span>
                </div>
              </div>
            ) : (
              <p className="text-xs text-navy-secondary">
                Checking sensor signal quality...
              </p>
            )}
          </div>

          {lastResult && (
            <div className="bg-surface rounded-2xl border border-border shadow-card p-6 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] font-mono text-navy-muted uppercase">
                    Session {lastResult.session.session_id} · Duration {lastResult.session.automated_duration_sec}s
                  </span>
                  <h3 className="text-base font-extrabold text-navy mt-0.5 flex items-center gap-2">
                    {lastResult.analysis.screening_level === 'NORMAL' ? (
                      <CheckCircle2 className="w-5 h-5 text-status-success" />
                    ) : lastResult.analysis.screening_level === 'URGENT_EVALUATION' ? (
                      <ShieldAlert className="w-5 h-5 text-status-critical" />
                    ) : (
                      <AlertTriangle className="w-5 h-5 text-status-warning" />
                    )}
                    {lastResult.analysis.screening_label}
                  </h3>
                </div>

                <button
                  type="button"
                  onClick={() => handleDownloadPdf(lastResult.report.report_id)}
                  className="px-3.5 py-2 rounded-xl bg-action hover:bg-action-hover text-white text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PDF Report
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="p-3 rounded-xl bg-canvas border border-border min-w-0">
                  <span className="text-[10px] text-navy-muted flex items-center gap-1">
                    <HeartPulse className="w-3 h-3 text-action shrink-0" /> BPM
                  </span>
                  <span className="text-base sm:text-lg font-extrabold font-mono text-navy block truncate">
                    {lastResult.analysis.bpm ?? 'Unavailable'}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-canvas border border-border">
                  <span className="text-[10px] text-navy-muted flex items-center gap-1">
                    <Clock className="w-3 h-3 text-action" /> Auto Time
                  </span>
                  <span className="text-lg font-extrabold font-mono text-navy">
                    {lastResult.session.automated_duration_sec}s
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-canvas border border-border">
                  <span className="text-[10px] text-navy-muted block">Time Saved</span>
                  <span className="text-lg font-extrabold font-mono text-status-success">
                    {lastResult.session.time_saved_percent}%
                  </span>
                </div>
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="font-bold text-navy">AI Observations</div>
                <ul className="list-disc list-inside text-navy-secondary space-y-1">
                  {lastResult.analysis.observations.map((obs, idx) => (
                    <li key={idx}>{obs}</li>
                  ))}
                </ul>
                <p className="text-[11px] text-navy-muted pt-1">
                  {lastResult.analysis.recommendation} ({lastResult.analysis.screening_disclaimer})
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
