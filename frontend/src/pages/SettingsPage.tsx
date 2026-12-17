import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCircle2, History, ShieldCheck, User } from 'lucide-react';
import { api } from '../services/api';
import { AccountSettingsRecord, AuditLogEntry } from '../types/ecg';
import { FieldInput } from '../shared/forms/FieldInput';

interface SettingsPageProps {
  theme: 'light' | 'dark';
  onChangeTheme: (next: 'light' | 'dark') => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({ theme, onChangeTheme }) => {
  const [settings, setSettings] = useState<AccountSettingsRecord | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [displayName, setDisplayName] = useState('');
  const [defaultDeviceId, setDefaultDeviceId] = useState('esp32c3-patch-01');
  const [notifyFalls, setNotifyFalls] = useState(true);
  const [notifyQuality, setNotifyQuality] = useState(true);
  const [notifyRhythm, setNotifyRhythm] = useState(true);
  const [emergencyNote, setEmergencyNote] = useState('');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [acct, logs] = await Promise.all([api.getAccountSettings(), api.getAuditLogs(30)]);
      setSettings(acct);
      setAuditLogs(logs);
      setDisplayName(acct.display_name || '');
      setDefaultDeviceId(acct.default_device_id || 'esp32c3-patch-01');
      setNotifyFalls(Boolean(acct.notify_fall_alerts));
      setNotifyQuality(Boolean(acct.notify_quality_warnings));
      setNotifyRhythm(Boolean(acct.notify_rhythm_alerts));
      setEmergencyNote(acct.emergency_contact_note || '');
    } catch (err: any) {
      setError(err?.message || 'Unable to load account settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedBanner(false);
    setError(null);
    try {
      const updated = await api.updateAccountSettings({
        display_name: displayName,
        theme,
        default_device_id: defaultDeviceId,
        notify_fall_alerts: notifyFalls,
        notify_quality_warnings: notifyQuality,
        notify_rhythm_alerts: notifyRhythm,
        emergency_contact_note: emergencyNote,
      });
      setSettings(updated);
      setSavedBanner(true);
      const logs = await api.getAuditLogs(30);
      setAuditLogs(logs);
    } catch (err: any) {
      setError(err?.message || 'Failed to save account settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="w-full max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-5 sm:space-y-6 text-left">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">Account Settings &amp; Security Audit</h1>
        <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
          Manage your profile, role permissions, alert preferences, theme, and UID security audit logs.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}
      {savedBanner && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4" />
          <span>Account settings synced to backend &amp; Firebase RTDB.</span>
        </div>
      )}

      {loading ? (
        <p className="text-xs text-slate-500">Loading settings...</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleSave}
            className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm lg:col-span-7 dark:border-slate-800 dark:bg-slate-900 min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <User className="h-5 w-5 text-[#1542A1]" />
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Profile &amp; Access Role</h2>
                  <p className="text-xs text-slate-500">{settings?.email || settings?.uid}</p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-[#1542A1] dark:bg-blue-950/60 dark:text-blue-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                Role: {settings?.role || 'USER'}
              </span>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <FieldInput
                label="Display Name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
              />
              <FieldInput
                label="Default Hardware Device ID"
                value={defaultDeviceId}
                onChange={(e) => setDefaultDeviceId(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                Interface Theme
              </label>
              <div className="mt-1.5 flex gap-2">
                {(['light', 'dark'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => onChangeTheme(t)}
                    className={`rounded-lg px-4 py-1.5 text-xs font-semibold capitalize transition ${
                      theme === t
                        ? 'bg-[#1542A1] text-white'
                        : 'border border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                    }`}
                  >
                    {t} mode
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 border-t border-slate-100 pt-4 dark:border-slate-800">
              <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
                <Bell className="h-3.5 w-3.5" />
                Notification Preferences
              </h3>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={notifyFalls}
                  onChange={(e) => setNotifyFalls(e.target.checked)}
                />
                Fall detection &amp; SOS escalation notifications
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={notifyQuality}
                  onChange={(e) => setNotifyQuality(e.target.checked)}
                />
                Signal quality &amp; lead-off warnings
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={notifyRhythm}
                  onChange={(e) => setNotifyRhythm(e.target.checked)}
                />
                Screening review alerts
              </label>
            </div>

            <FieldInput
              label="Emergency Responder Note"
              placeholder="Optional instructions included on PDF screening summary"
              value={emergencyNote}
              onChange={(e) => setEmergencyNote(e.target.value)}
            />

            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[#1542A1] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-blue-800 disabled:opacity-50"
            >
              {saving ? 'Saving Settings...' : 'Save Account Settings'}
            </button>
          </form>

          {/* UID Security Audit Log */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm lg:col-span-5 dark:border-slate-800 dark:bg-slate-900 min-w-0">
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <History className="h-4 w-4 text-[#1542A1]" />
              Account Security &amp; Audit Log
            </h2>
            {auditLogs.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">No audit entries recorded yet for this account.</p>
            ) : (
              <ul className="mt-4 max-h-96 space-y-2.5 overflow-y-auto pr-1">
                {auditLogs.map((entry) => (
                  <li
                    key={entry.audit_id}
                    className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/60"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-bold text-[#1542A1] dark:text-blue-400">{entry.action}</span>
                      <span className="text-[10px] text-slate-400">
                        {new Date(entry.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-600 dark:text-slate-300">{entry.detail}</p>
                    <p className="mt-0.5 text-[10px] text-slate-400">{entry.resource}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
