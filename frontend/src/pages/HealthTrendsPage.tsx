import React, { useEffect, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  BarChart,
  Bar,
} from 'recharts';
import { Activity, AlertTriangle, ArrowDownRight, ArrowUpRight, RefreshCw, TrendingUp } from 'lucide-react';
import { HealthTrendsResponse } from '../types/ecg';
import { api } from '../services/api';
import { MainNavTab } from '../components/layout/TopNav';

interface HealthTrendsPageProps {
  onNavigate: (tab: MainNavTab) => void;
}

export const HealthTrendsPage: React.FC<HealthTrendsPageProps> = ({ onNavigate }) => {
  const [trends, setTrends] = useState<HealthTrendsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchTrends = async () => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const res = await api.getHealthTrends();
      setTrends(res);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load health trends.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTrends();
  }, []);

  if (loading && !trends) {
    return (
      <div className="w-full max-w-7xl mx-auto px-4 py-16 text-center text-xs text-navy-secondary">
        Loading longitudinal BPM and signal-quality trends...
      </div>
    );
  }

  const cmp = trends?.comparison;
  const deltaPositive = (cmp?.delta_bpm ?? 0) > 0;

  return (
    <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6 text-left">
      <div className="bg-surface rounded-2xl border border-border shadow-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-teal-light text-action border border-teal/20 text-[11px] font-bold">
            <TrendingUp className="w-3.5 h-3.5" />
            Outcome 4 · Longitudinal ECG &amp; BPM Trends
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-navy mt-1">
            Health Trend Analysis &amp; Change Detection
          </h1>
          <p className="text-xs sm:text-sm text-navy-secondary">
            Compares your previous vs. current measured ECG BPM, daily/weekly averages, and signal-quality history from saved sessions.
          </p>
        </div>

        <button
          type="button"
          onClick={fetchTrends}
          className="px-3.5 py-2 rounded-xl border border-border bg-canvas hover:bg-slate-100 text-navy text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Trends
        </button>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-status-critical-bg border border-status-critical/30 text-xs text-status-critical">
          {errorMsg}
        </div>
      )}

      {/* Previous vs Current BPM Comparison Card */}
      <div className="bg-surface rounded-2xl border border-border shadow-card p-6 grid grid-cols-1 md:grid-cols-4 gap-4 items-center">
        <div className="p-4 rounded-xl bg-canvas border border-border">
          <span className="text-[11px] text-navy-secondary block">Previous BPM</span>
          <span className="text-2xl font-extrabold font-mono text-navy">
            {cmp?.previous_bpm != null ? `${cmp.previous_bpm}` : 'Unavailable'}
          </span>
        </div>

        <div className="p-4 rounded-xl bg-canvas border border-border">
          <span className="text-[11px] text-navy-secondary block">Current BPM</span>
          <span className="text-2xl font-extrabold font-mono text-action">
            {cmp?.current_bpm != null ? `${cmp.current_bpm}` : 'Unavailable'}
          </span>
        </div>

        <div className="p-4 rounded-xl bg-canvas border border-border">
          <span className="text-[11px] text-navy-secondary block">Session Change</span>
          <span
            className={`text-xl font-extrabold font-mono flex items-center gap-1 ${
              cmp?.significant_change_detected ? 'text-status-warning' : 'text-navy'
            }`}
          >
            {cmp?.delta_bpm != null ? (
              <>
                {deltaPositive ? <ArrowUpRight className="w-4 h-4" /> : <ArrowDownRight className="w-4 h-4" />}
                {cmp.delta_bpm > 0 ? `+${cmp.delta_bpm}` : cmp.delta_bpm} BPM ({cmp.percent_change}%)
              </>
            ) : (
              'Unavailable'
            )}
          </span>
        </div>

        <div className="space-y-1 text-xs">
          <div className="font-bold text-navy flex items-center gap-1.5">
            {cmp?.significant_change_detected ? (
              <AlertTriangle className="w-4 h-4 text-status-warning" />
            ) : (
              <Activity className="w-4 h-4 text-action" />
            )}
            Observation
          </div>
          <p className="text-navy-secondary leading-relaxed">{cmp?.observation}</p>
          <p className="text-[11px] text-navy-muted">{cmp?.recommendation}</p>
        </div>
      </div>

      {/* Charts */}
      {!trends || trends.total_sessions_analyzed === 0 ? (
        <div className="bg-surface rounded-2xl border border-dashed border-border p-10 text-center space-y-3">
          <h2 className="text-sm font-bold text-navy">No Recorded Sessions for Trend Charts Yet</h2>
          <p className="text-xs text-navy-secondary max-w-md mx-auto">
            Complete at least one screening or upload a real ECG file to populate Daily/Weekly BPM and Quality trends.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('screening')}
            className="px-4 py-2 rounded-xl bg-action text-white text-xs font-bold cursor-pointer"
          >
            Start Timed Screening
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-surface rounded-2xl border border-border shadow-card p-5 space-y-3">
              <h2 className="text-sm font-bold text-navy">Daily BPM Average</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trends.daily_trends}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Line type="monotone" dataKey="avg_bpm" name="Avg BPM" stroke="#1E60E2" strokeWidth={2.5} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-surface rounded-2xl border border-border shadow-card p-5 space-y-3">
              <h2 className="text-sm font-bold text-navy">Weekly Signal Quality &amp; Heart Rate</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={trends.weekly_trends}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
                    <XAxis dataKey="week" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="avg_bpm" name="Weekly Avg BPM" fill="#1542A1" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="avg_sqi" name="Weekly Avg SQI" fill="#176B45" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="bg-surface rounded-2xl border border-border shadow-card overflow-hidden">
            <div className="px-4 sm:px-5 py-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-navy">Measurement Quality &amp; BPM History</h2>
              <span className="text-[11px] font-mono text-navy-muted">
                {trends.quality_history.length} sessions
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-canvas text-navy-secondary">
                  <tr>
                    <th className="px-4 py-2.5 text-left font-semibold">Timestamp</th>
                    <th className="px-4 py-2.5 text-left font-semibold">Session</th>
                    <th className="px-4 py-2.5 text-left font-semibold">BPM</th>
                    <th className="px-4 py-2.5 text-left font-semibold">SQI</th>
                    <th className="px-4 py-2.5 text-left font-semibold">Screening</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {trends.quality_history.map((pt) => (
                    <tr key={pt.session_id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono text-navy-secondary">
                        {new Date(pt.timestamp).toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-navy">{pt.name}</td>
                      <td className="px-4 py-2.5 font-mono font-bold text-navy">
                        {pt.bpm ?? 'Unavailable'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-navy">
                        {pt.sqi_score}/100 ({pt.quality_status})
                      </td>
                      <td className="px-4 py-2.5 font-mono text-action">{pt.screening_category}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
