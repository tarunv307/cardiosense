import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CheckCircle2, Clock, Download, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import { ScreeningTimeAnalyticsResponse } from '../types/ecg';
import { api } from '../services/api';
import { MainNavTab } from '../components/layout/TopNav';

interface ClinicDashboardPageProps {
  onNavigate: (tab: MainNavTab) => void;
}

export const ClinicDashboardPage: React.FC<ClinicDashboardPageProps> = ({ onNavigate }) => {
  const [analytics, setAnalytics] = useState<ScreeningTimeAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAnalytics = async () => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const res = await api.getScreeningAnalytics();
      setAnalytics(res);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load screening analytics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnalytics();
  }, []);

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
      setErrorMsg(err?.message || 'PDF download failed.');
    }
  };

  const completedSessions = (analytics?.sessions || []).filter((s) => s.status === 'COMPLETED');
  const chartData = completedSessions.slice(0, 8).map((s) => ({
    name: s.patient_name.slice(0, 12),
    automatedSec: s.automated_duration_sec ?? 0,
    manualBenchmarkSec: s.manual_benchmark_sec,
  }));

  return (
    <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6 text-left">
      <div className="bg-surface rounded-2xl border border-border shadow-card p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-teal-light text-action border border-teal/20 text-[11px] font-bold">
            <Clock className="w-3.5 h-3.5" />
            Outcome 7 · Clinic Screening &amp; Time Study
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-navy mt-1">
            Clinic Screening Management &amp; Time Analytics
          </h1>
          <p className="text-xs sm:text-sm text-navy-secondary">
            Tracks real measured automated screening duration vs. clinician manual benchmark across completed patient sessions.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadAnalytics}
            className="px-3.5 py-2 rounded-xl border border-border bg-canvas hover:bg-slate-100 text-navy text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => onNavigate('screening')}
            className="px-4 py-2 rounded-xl bg-action hover:bg-action-hover text-white text-xs font-bold cursor-pointer"
          >
            New Screening
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-status-critical-bg border border-status-critical/30 text-xs text-status-critical">
          {errorMsg}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-surface rounded-xl border border-border p-4 shadow-subtle">
          <span className="text-[11px] text-navy-secondary flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-action" /> Completed Screenings
          </span>
          <div className="text-2xl font-extrabold font-mono text-navy mt-1">
            {analytics?.total_completed_sessions ?? 0}
          </div>
        </div>

        <div className="bg-surface rounded-xl border border-border p-4 shadow-subtle">
          <span className="text-[11px] text-navy-secondary block">Avg Automated Duration</span>
          <div className="text-2xl font-extrabold font-mono text-action mt-1">
            {analytics?.avg_automated_duration_sec != null
              ? `${analytics.avg_automated_duration_sec}s`
              : 'Unavailable'}
          </div>
        </div>

        <div className="bg-surface rounded-xl border border-border p-4 shadow-subtle">
          <span className="text-[11px] text-navy-secondary block">Manual Reference Benchmark</span>
          <div className="text-2xl font-extrabold font-mono text-navy mt-1">
            {analytics?.manual_benchmark_sec ?? 180}s
          </div>
        </div>

        <div className="bg-surface rounded-xl border border-border p-4 shadow-subtle">
          <span className="text-[11px] text-navy-secondary block">Measured Time Saved</span>
          <div className="text-2xl font-extrabold font-mono text-status-success mt-1">
            {analytics?.avg_time_saved_percent != null
              ? `${analytics.avg_time_saved_percent}%`
              : 'Unavailable'}
          </div>
        </div>
      </div>

      {analytics?.note && (
        <div className="p-3.5 rounded-xl bg-teal-light border border-teal/20 text-xs text-navy">
          {analytics.note}
        </div>
      )}

      {/* Comparison Chart */}
      {chartData.length > 0 && (
        <div className="bg-surface rounded-2xl border border-border shadow-card p-5 space-y-3">
          <h2 className="text-sm font-bold text-navy">
            Automated vs. Manual Benchmark Duration (Seconds)
          </h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="automatedSec" name="Automated Duration (s)" fill="#176B45" radius={[6, 6, 0, 0]} />
                <Bar dataKey="manualBenchmarkSec" name="Manual Benchmark (s)" fill="#687C9E" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Session Management Table */}
      <div className="bg-surface rounded-2xl border border-border shadow-card overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex items-center justify-between">
          <h2 className="text-sm font-bold text-navy">Patient Screening Sessions</h2>
          <span className="text-[11px] font-mono text-navy-muted">
            {analytics?.sessions.length ?? 0} total
          </span>
        </div>

        {!analytics || analytics.sessions.length === 0 ? (
          <div className="p-8 text-center text-xs text-navy-secondary">
            No patient screening sessions recorded yet. Use the Screening workspace to start and stop a measured session.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-canvas text-navy-secondary">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold">Patient</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Session ID</th>
                  <th className="px-4 py-2.5 text-left font-semibold">BPM</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Classification</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Duration / Saved</th>
                  <th className="px-4 py-2.5 text-right font-semibold">PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {analytics.sessions.map((s) => (
                  <tr key={s.session_id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <div className="font-bold text-navy">{s.patient_name}</div>
                      <div className="text-[10px] text-navy-muted font-mono">
                        {s.patient_id || 'No ID'} · {s.device_id}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-navy-secondary">{s.session_id}</td>
                    <td className="px-4 py-2.5 font-mono font-bold text-navy">
                      {s.bpm ?? 'Unavailable'}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-action">
                      {s.screening_level || s.status}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-navy-secondary">
                      {s.automated_duration_sec != null
                        ? `${s.automated_duration_sec}s (${s.time_saved_percent}% saved)`
                        : 'In progress'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {s.report_id && (
                        <button
                          type="button"
                          onClick={() => handleDownloadPdf(s.report_id!)}
                          className="px-2.5 py-1 rounded-lg bg-teal-light hover:bg-action hover:text-white text-action text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          PDF
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Transparent PS-01 Evaluation & Scope Matrix */}
      <div className="bg-surface rounded-2xl border border-border shadow-card p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-navy">
          <ShieldCheck className="w-4 h-4 text-action" />
          PS-01 Official Outcome Alignment (Software Readiness vs. Physical Validation)
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs text-navy-secondary">
          <div className="p-3 rounded-xl bg-canvas border border-border flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-status-success shrink-0 mt-0.5" />
            <span>
              <strong className="text-navy">Software Modules Ready:</strong> C++ ECG processing (`EcgFilter`, `RPeakDetector`, `HeartRateCalculator`), AI Data Quality gating, 3-level screening classification, Trend comparison, PDF export, and Screening-time measurement.
            </span>
          </div>
          <div className="p-3 rounded-xl bg-canvas border border-border flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-action shrink-0 mt-0.5" />
            <span>
              <strong className="text-navy">Hardware &amp; Clinical Scope Disclosure:</strong> Uses ECG + MPU6050 only (no SpO2/temperature sensor); outputs screening support rather than disease diagnosis. Live prototype proof requires physical ESP32-C3 + AD8232 testing.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
