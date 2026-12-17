import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Clock,
  Edit3,
  HeartHandshake,
  KeyRound,
  Phone,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Star,
  Trash2,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  CaretakerListResponse,
  CaretakerRecord,
  CaretakerVerificationStatus,
  DeliveryStatus,
  SOSEventRecord,
  SOSStatus,
} from '../types/ecg';
import { api } from '../services/api';

const COUNTRY_CODES = [
  { code: '+91', label: '+91 (IN)' },
  { code: '+1', label: '+1 (US/CA)' },
  { code: '+44', label: '+44 (UK)' },
  { code: '+61', label: '+61 (AU)' },
  { code: '+65', label: '+65 (SG)' },
  { code: '+971', label: '+971 (AE)' },
  { code: '+49', label: '+49 (DE)' },
];

const RELATIONSHIPS = [
  'Spouse / Partner',
  'Parent',
  'Child',
  'Sibling',
  'Primary Caregiver',
  'Family Physician',
  'Other',
];

function VerificationBadge({ status }: { status: CaretakerVerificationStatus }) {
  if (status === 'VERIFIED') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-status-success-bg text-status-success">
        <CheckCircle2 className="w-3.5 h-3.5" />
        Verified
      </span>
    );
  }
  if (status === 'PENDING_CODE') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-teal-light text-action border border-teal/25">
        <KeyRound className="w-3.5 h-3.5" />
        Pending OTP Code
      </span>
    );
  }
  if (status === 'PROVIDER_UNAVAILABLE') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-status-warning-bg text-status-warning">
        <AlertTriangle className="w-3.5 h-3.5" />
        SMS Gateway Unavailable
      </span>
    );
  }
  if (status === 'FAILED') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-status-critical-bg text-status-critical">
        <XCircle className="w-3.5 h-3.5" />
        Verification Failed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 text-navy-secondary border border-border">
      <ShieldOff className="w-3.5 h-3.5" />
      Unverified
    </span>
  );
}

function DeliveryPill({ status }: { status: DeliveryStatus }) {
  if (status === 'SENT') {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-status-success-bg text-status-success">
        SENT
      </span>
    );
  }
  if (status === 'FAILED') {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-status-critical-bg text-status-critical">
        FAILED
      </span>
    );
  }
  if (status === 'SKIPPED_UNVERIFIED') {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-navy-secondary border border-border">
        SKIPPED (UNVERIFIED)
      </span>
    );
  }
  return (
    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-status-warning-bg text-status-warning">
      NOT DISPATCHED (NO PROVIDER)
    </span>
  );
}

function SOSStatusPill({ status }: { status: SOSStatus }) {
  if (status === 'DISPATCHED') {
    return (
      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-status-success-bg text-status-success">
        DISPATCHED
      </span>
    );
  }
  if (status === 'ESCALATED') {
    return (
      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-status-critical-bg text-status-critical">
        ESCALATED
      </span>
    );
  }
  if (status === 'CANCELLED') {
    return (
      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-navy-secondary border border-border">
        CANCELLED
      </span>
    );
  }
  return (
    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-status-warning-bg text-status-warning">
      {status}
    </span>
  );
}

interface CaretakersPageProps {
  deviceId: string;
}

export const CaretakersPage: React.FC<CaretakersPageProps> = ({ deviceId }) => {
  const [data, setData] = useState<CaretakerListResponse | null>(null);
  const [sosHistory, setSosHistory] = useState<SOSEventRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Add / Edit Caretaker Modal State
  const [isFormOpen, setIsFormOpen] = useState<boolean>(false);
  const [editingCaretaker, setEditingCaretaker] = useState<CaretakerRecord | null>(null);
  const [formName, setFormName] = useState<string>('');
  const [formCountryCode, setFormCountryCode] = useState<string>('+91');
  const [formPhone, setFormPhone] = useState<string>('');
  const [formRelationship, setFormRelationship] = useState<string>('Spouse / Partner');
  const [formIsPrimary, setFormIsPrimary] = useState<boolean>(false);
  const [formSubmitting, setFormSubmitting] = useState<boolean>(false);

  // Phone Verification OTP State
  const [verifyingCaretaker, setVerifyingCaretaker] = useState<CaretakerRecord | null>(null);
  const [otpInput, setOtpInput] = useState<string>('');
  const [verifyFeedback, setVerifyFeedback] = useState<string | null>(null);
  const [verifyBusy, setVerifyBusy] = useState<boolean>(false);

  // Manual SOS confirmation & note
  const [sosConfirmOpen, setSosConfirmOpen] = useState<boolean>(false);
  const [sosNote, setSosNote] = useState<string>('');
  const [sosBusy, setSosBusy] = useState<boolean>(false);

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const [ctRes, sosRes] = await Promise.all([api.getCaretakers(), api.getSosHistory()]);
      setData(ctRes);
      setSosHistory(sosRes);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load caretakers and SOS status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const caretakers = data?.caretakers || [];
  const verifiedCaretakers = caretakers.filter((c) => c.verification_status === 'VERIFIED');
  const sosRecipients = caretakers.filter(
    (c) => c.verification_status === 'VERIFIED' && c.sos_enabled
  );

  const openAddModal = () => {
    setEditingCaretaker(null);
    setFormName('');
    setFormCountryCode('+91');
    setFormPhone('');
    setFormRelationship('Spouse / Partner');
    setFormIsPrimary(caretakers.length === 0);
    setErrorMsg(null);
    setIsFormOpen(true);
  };

  const openEditModal = (ct: CaretakerRecord) => {
    setEditingCaretaker(ct);
    setFormName(ct.name);
    setFormCountryCode(ct.country_code || '+91');
    setFormPhone(ct.phone_number);
    setFormRelationship(ct.relationship);
    setFormIsPrimary(ct.is_primary);
    setErrorMsg(null);
    setIsFormOpen(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setFormSubmitting(true);
      setErrorMsg(null);
      if (editingCaretaker) {
        await api.updateCaretaker(editingCaretaker.caretaker_id, {
          name: formName,
          country_code: formCountryCode,
          phone_number: formPhone,
          relationship: formRelationship,
          is_primary: formIsPrimary,
        });
        setStatusMsg(`Updated caretaker "${formName}".`);
      } else {
        await api.createCaretaker({
          name: formName,
          country_code: formCountryCode,
          phone_number: formPhone,
          relationship: formRelationship,
          is_primary: formIsPrimary,
        });
        setStatusMsg(`Added "${formName}". Verify their phone number to enable SOS alerts.`);
      }
      setIsFormOpen(false);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save caretaker.');
    } finally {
      setFormSubmitting(false);
    }
  };

  const handleDelete = async (ct: CaretakerRecord) => {
    try {
      setErrorMsg(null);
      await api.deleteCaretaker(ct.caretaker_id);
      setStatusMsg(`Removed caretaker "${ct.name}".`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to remove caretaker.');
    }
  };

  const handleSetPrimary = async (ct: CaretakerRecord) => {
    try {
      setErrorMsg(null);
      await api.updateCaretaker(ct.caretaker_id, { is_primary: true });
      setStatusMsg(`Set "${ct.name}" as Primary Caretaker.`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to set primary caretaker.');
    }
  };

  const handleToggleSosRecipient = async (ct: CaretakerRecord) => {
    try {
      setErrorMsg(null);
      await api.updateCaretaker(ct.caretaker_id, { sos_enabled: !ct.sos_enabled });
      setStatusMsg(
        !ct.sos_enabled
          ? `Enabled SOS notifications for "${ct.name}".`
          : `Paused SOS notifications for "${ct.name}".`
      );
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not toggle SOS recipient status.');
    }
  };

  const openVerifyModal = (ct: CaretakerRecord) => {
    setVerifyingCaretaker(ct);
    setOtpInput('');
    setVerifyFeedback(ct.verification_note || null);
  };

  const handleSendOtp = async () => {
    if (!verifyingCaretaker) return;
    try {
      setVerifyBusy(true);
      const res = await api.verifyCaretakerPhone({
        caretaker_id: verifyingCaretaker.caretaker_id,
        action: 'send',
      });
      setVerifyingCaretaker(res.caretaker);
      setVerifyFeedback(res.message);
      await loadAll();
    } catch (err: any) {
      setVerifyFeedback(err?.message || 'Failed to send verification code.');
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleConfirmOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyingCaretaker) return;
    try {
      setVerifyBusy(true);
      const res = await api.verifyCaretakerPhone({
        caretaker_id: verifyingCaretaker.caretaker_id,
        action: 'confirm',
        otp_code: otpInput,
        enable_sos_on_verify: true,
      });
      setStatusMsg(`Verified phone ${res.caretaker.phone_e164} for "${res.caretaker.name}".`);
      setVerifyingCaretaker(null);
      await loadAll();
    } catch (err: any) {
      setVerifyFeedback(err?.message || 'Verification code invalid or expired.');
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleTriggerSos = async () => {
    try {
      setSosBusy(true);
      setErrorMsg(null);
      const res = await api.triggerSos({
        device_id: deviceId,
        trigger_source: 'MANUAL',
        note: sosNote || 'Manual SOS alert initiated from CardioSense Caretakers panel',
      });
      setSosConfirmOpen(false);
      setSosNote('');
      setStatusMsg(`SOS ${res.sos_id} recorded (${res.status}).`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to trigger SOS alert.');
    } finally {
      setSosBusy(false);
    }
  };

  const handleCancelSos = async (sosId: string, fallId?: string | null) => {
    try {
      setSosBusy(true);
      await api.cancelSos({
        sos_id: sosId,
        fall_id: fallId || undefined,
        reason: 'Cancelled by user from Caretakers SOS panel',
      });
      setStatusMsg(`SOS ${sosId} marked CANCELLED.`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to cancel SOS alert.');
    } finally {
      setSosBusy(false);
    }
  };

  const handleEscalateSos = async (sosId: string) => {
    try {
      setSosBusy(true);
      const res = await api.escalateSos({
        sos_id: sosId,
        note: 'Escalated to all verified SOS recipients',
      });
      setStatusMsg(`SOS ${res.sos_id} escalated across verified caretakers.`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to escalate SOS alert.');
    } finally {
      setSosBusy(false);
    }
  };

  return (
    <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6 text-left">
      {/* Header Row */}
      <div className="bg-surface rounded-2xl border border-border shadow-card p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-teal-light text-action border border-teal/20 text-[11px] font-bold">
            <HeartHandshake className="w-3.5 h-3.5" />
            Emergency Care Network &amp; SOS Routing
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-navy tracking-tight">
            Caretakers &amp; Verified SOS Recipients
          </h1>
          <p className="text-xs sm:text-sm text-navy-secondary max-w-2xl">
            Manage multiple emergency contacts scoped to your Firebase account. Confirmed MPU6050 fall events automatically route SOS alerts exclusively to caretakers with verified phone numbers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={loadAll}
            className="px-3 py-2 rounded-xl border border-border bg-canvas hover:bg-slate-100 text-navy-secondary hover:text-navy text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={() => setSosConfirmOpen(true)}
            disabled={sosRecipients.length === 0}
            className="px-3.5 py-2 rounded-xl border border-status-critical/40 bg-status-critical-bg hover:bg-status-critical hover:text-white disabled:opacity-45 disabled:cursor-not-allowed text-status-critical text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
            title={
              sosRecipients.length === 0
                ? 'Verify at least one caretaker phone and enable SOS first'
                : 'Send manual SOS alert to verified recipients'
            }
          >
            <BellRing className="w-3.5 h-3.5" />
            Trigger SOS
          </button>

          <button
            type="button"
            onClick={openAddModal}
            className="px-4 py-2 rounded-xl bg-action hover:bg-action-hover text-white text-xs font-bold flex items-center gap-1.5 shadow-card transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Caretaker
          </button>
        </div>
      </div>

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-surface rounded-xl border border-border p-4 shadow-subtle">
          <span className="text-[11px] font-semibold text-navy-secondary flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-action" />
            Registered Caretakers
          </span>
          <div className="text-2xl font-extrabold font-mono text-navy mt-1">{caretakers.length}</div>
          <span className="text-[11px] text-navy-muted">Account UID scoped</span>
        </div>

        <div className="bg-surface rounded-xl border border-border p-4 shadow-subtle">
          <span className="text-[11px] font-semibold text-navy-secondary flex items-center gap-1.5">
            <UserCheck className="w-3.5 h-3.5 text-status-success" />
            Verified Phones
          </span>
          <div className="text-2xl font-extrabold font-mono text-status-success mt-1">
            {verifiedCaretakers.length}
          </div>
          <span className="text-[11px] text-navy-muted">OTP confirmed contacts</span>
        </div>

        <div className="bg-surface rounded-xl border border-border p-4 shadow-subtle">
          <span className="text-[11px] font-semibold text-navy-secondary flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 text-action" />
            Active SOS Recipients
          </span>
          <div className="text-2xl font-extrabold font-mono text-navy mt-1">
            {sosRecipients.length}
          </div>
          <span className="text-[11px] text-navy-muted">Notified on fall confirmation</span>
        </div>

        <div className="bg-surface rounded-xl border border-border p-4 shadow-subtle">
          <span className="text-[11px] font-semibold text-navy-secondary flex items-center gap-1.5">
            <Phone className="w-3.5 h-3.5 text-teal" />
            SMS / SOS Gateway
          </span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                data?.sms_provider_configured
                  ? 'bg-status-success-bg text-status-success'
                  : 'bg-status-warning-bg text-status-warning'
              }`}
            >
              {data?.sms_provider_configured ? 'OTP SMS Configured' : 'OTP Not Configured'}
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                data?.sos_gateway_configured
                  ? 'bg-status-success-bg text-status-success'
                  : 'bg-status-warning-bg text-status-warning'
              }`}
            >
              {data?.sos_gateway_configured ? 'SOS Dispatch Ready' : 'SOS Gateway Missing'}
            </span>
          </div>
        </div>
      </div>

      {/* Honest Gateway Notice */}
      {data && (!data.sms_provider_configured || !data.sos_gateway_configured) && (
        <div className="bg-status-warning-bg border border-status-warning/30 rounded-2xl p-4 text-xs text-navy flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 text-status-warning shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-bold text-status-warning">
              Real SMS / Webhook Gateway Required for Live OTP &amp; SOS Dispatch
            </div>
            <p className="text-navy-secondary leading-relaxed">
              CardioSense never simulates fake phone verification or fake SMS delivery. To send real OTP codes and SOS texts, set{' '}
              <code>TWILIO_ACCOUNT_SID</code>, <code>TWILIO_AUTH_TOKEN</code>, and{' '}
              <code>TWILIO_FROM_NUMBER</code> (or <code>CAREGIVER_OTP_WEBHOOK_URL</code> /{' '}
              <code>EMERGENCY_WEBHOOK_URL</code>) in your backend / Render environment variables.
            </p>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="bg-status-critical-bg border border-status-critical/30 rounded-xl px-4 py-3 text-xs text-status-critical flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {statusMsg && (
        <div className="bg-teal-light border border-teal/30 rounded-xl px-4 py-3 text-xs text-navy flex items-center justify-between gap-2">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Caretaker List */}
      <section className="bg-surface rounded-2xl border border-border shadow-card overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-navy">Configured Caretakers</h2>
            <p className="text-[11px] text-navy-secondary">
              Primary caretaker is prioritized first during emergency fall escalation.
            </p>
          </div>
          <span className="text-[11px] font-mono text-navy-muted">{caretakers.length} total</span>
        </div>

        {loading && !data ? (
          <div className="p-10 text-center text-xs text-navy-secondary">Loading caretaker registry...</div>
        ) : caretakers.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-teal-light border border-teal/20 flex items-center justify-center text-action mx-auto">
              <Users className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-navy">No Caretakers Added Yet</h3>
              <p className="text-xs text-navy-secondary max-w-md mx-auto">
                Add a family member, caregiver, or physician with their country code and phone number, then complete verification to enable automated fall SOS notifications.
              </p>
            </div>
            <button
              type="button"
              onClick={openAddModal}
              className="px-4 py-2 rounded-xl bg-action hover:bg-action-hover text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Your First Caretaker
            </button>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {caretakers.map((ct) => {
              const isVerified = ct.verification_status === 'VERIFIED';
              return (
                <div
                  key={ct.caretaker_id}
                  className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50 transition-colors"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-navy">{ct.name}</span>
                      <span className="px-2 py-0.5 rounded-md bg-canvas border border-border text-[11px] font-medium text-navy-secondary">
                        {ct.relationship}
                      </span>
                      {ct.is_primary && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-teal-light text-action border border-teal/30 text-[10px] font-bold">
                          <Star className="w-3 h-3 fill-action" />
                          Primary
                        </span>
                      )}
                      <VerificationBadge status={ct.verification_status} />
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-navy-secondary font-mono">
                      <span className="inline-flex items-center gap-1 text-navy font-semibold">
                        <Phone className="w-3.5 h-3.5 text-action" />
                        {ct.phone_e164}
                      </span>
                      {ct.verified_at && (
                        <span className="text-[11px] text-status-success">
                          Verified {new Date(ct.verified_at).toLocaleDateString()}
                        </span>
                      )}
                    </div>

                    {ct.verification_note && (
                      <p className="text-[11px] text-navy-muted">{ct.verification_note}</p>
                    )}
                  </div>

                  {/* Actions & SOS Toggle */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <label
                      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold ${
                        isVerified
                          ? 'border-border bg-canvas text-navy cursor-pointer'
                          : 'border-border/60 bg-canvas/60 text-navy-muted cursor-not-allowed opacity-70'
                      }`}
                      title={
                        isVerified
                          ? 'Include in confirmed SOS alerts'
                          : 'Phone verification required before enabling SOS alerts'
                      }
                    >
                      <input
                        type="checkbox"
                        checked={ct.sos_enabled}
                        disabled={!isVerified}
                        onChange={() => handleToggleSosRecipient(ct)}
                        className="rounded border-border text-action focus:ring-action"
                      />
                      SOS Recipient
                    </label>

                    {!isVerified && (
                      <button
                        type="button"
                        onClick={() => openVerifyModal(ct)}
                        className="px-3 py-1.5 rounded-xl bg-teal-light hover:bg-action hover:text-white text-action border border-teal/30 text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Verify Phone
                      </button>
                    )}

                    {!ct.is_primary && (
                      <button
                        type="button"
                        onClick={() => handleSetPrimary(ct)}
                        className="px-2.5 py-1.5 rounded-xl border border-border bg-canvas hover:bg-slate-100 text-xs font-semibold text-navy-secondary hover:text-navy transition-colors cursor-pointer"
                      >
                        Set Primary
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openEditModal(ct)}
                      className="p-2 rounded-xl border border-border bg-canvas hover:bg-slate-100 text-navy-secondary hover:text-navy transition-colors cursor-pointer"
                      aria-label={`Edit ${ct.name}`}
                      title="Edit caretaker"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDelete(ct)}
                      className="p-2 rounded-xl border border-border bg-canvas hover:bg-status-critical-bg hover:border-status-critical/40 text-navy-secondary hover:text-status-critical transition-colors cursor-pointer"
                      aria-label={`Remove ${ct.name}`}
                      title="Remove caretaker"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SOS Notification & Delivery Status Log */}
      <section className="bg-surface rounded-2xl border border-border shadow-card overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-navy">SOS Alert &amp; Notification Delivery Log</h2>
            <p className="text-[11px] text-navy-secondary">
              Real-time delivery status per verified caretaker across fall-confirmed and manual SOS triggers.
            </p>
          </div>
          <span className="text-[11px] font-mono text-navy-muted">{sosHistory.length} events</span>
        </div>

        {sosHistory.length === 0 ? (
          <div className="p-8 text-center text-xs text-navy-secondary">
            No SOS alerts triggered yet. When an MPU6050 fall confirmation completes or you trigger an SOS alert, recipient delivery statuses appear here.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {sosHistory.map((ev) => (
              <div key={ev.sos_id} className="p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-navy">{ev.sos_id}</span>
                    <SOSStatusPill status={ev.status} />
                    <span className="px-2 py-0.5 rounded bg-canvas border border-border text-[10px] font-mono text-navy-secondary">
                      {ev.trigger_source}
                    </span>
                    {ev.fall_id && (
                      <span className="text-[11px] font-mono text-navy-muted">
                        Fall: {ev.fall_id}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-mono text-navy-muted flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(ev.created_at).toLocaleString()}
                    </span>

                    {ev.status !== 'CANCELLED' && (
                      <>
                        <button
                          type="button"
                          disabled={sosBusy}
                          onClick={() => handleEscalateSos(ev.sos_id)}
                          className="px-2.5 py-1 rounded-lg bg-status-critical-bg hover:bg-status-critical hover:text-white text-status-critical text-[11px] font-bold transition-colors cursor-pointer"
                        >
                          Escalate
                        </button>
                        <button
                          type="button"
                          disabled={sosBusy}
                          onClick={() => handleCancelSos(ev.sos_id, ev.fall_id)}
                          className="px-2.5 py-1 rounded-lg border border-border bg-canvas hover:bg-slate-100 text-navy-secondary text-[11px] font-semibold transition-colors cursor-pointer"
                        >
                          Cancel
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {ev.note && <p className="text-xs text-navy-secondary">{ev.note}</p>}

                {ev.receipts.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {ev.receipts.map((rc) => (
                      <div
                        key={`${ev.sos_id}-${rc.caretaker_id}`}
                        className="p-3 rounded-xl bg-canvas border border-border flex items-start justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-navy flex items-center gap-1.5">
                            {rc.name}
                            {rc.is_primary && (
                              <span className="text-[9px] px-1.5 py-0.2 rounded bg-teal-light text-action font-bold">
                                Primary
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-navy-secondary">
                            {rc.phone_e164} · {rc.relationship}
                          </div>
                          <div className="text-[11px] text-navy-muted mt-0.5 break-words">
                            {rc.detail}
                          </div>
                        </div>
                        <DeliveryPill status={rc.delivery_status} />
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-status-warning">
                    No verified SOS-enabled caretaker recipients were targeted for this event.
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Add / Edit Caretaker Modal */}
      {isFormOpen && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-navy/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-surface rounded-2xl border border-border shadow-elevated overflow-hidden">
            <div className="px-5 py-4 border-b border-border flex items-center justify-between">
              <h3 className="text-sm font-bold text-navy">
                {editingCaretaker ? 'Edit Caretaker' : 'Add Caretaker'}
              </h3>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="p-1 rounded-lg text-navy-secondary hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveForm} className="p-5 space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-navy mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="e.g. Dr. Priya Sharma or Arjun V"
                  className="w-full px-3 py-2 rounded-xl border border-border bg-canvas text-navy focus:outline-none focus:ring-2 focus:ring-teal/30"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-navy mb-1">Country Code</label>
                  <select
                    value={COUNTRY_CODES.some((c) => c.code === formCountryCode) ? formCountryCode : 'CUSTOM'}
                    onChange={(e) => {
                      if (e.target.value !== 'CUSTOM') setFormCountryCode(e.target.value);
                    }}
                    className="w-full px-2.5 py-2 rounded-xl border border-border bg-canvas text-navy focus:outline-none focus:ring-2 focus:ring-teal/30"
                  >
                    {COUNTRY_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                    <option value="CUSTOM">Custom (+...)</option>
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <label className="block font-semibold text-navy mb-1">Phone Number</label>
                  <input
                    type="tel"
                    required
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    placeholder="9876543210"
                    className="w-full px-3 py-2 rounded-xl border border-border bg-canvas text-navy font-mono focus:outline-none focus:ring-2 focus:ring-teal/30"
                  />
                </div>
              </div>

              {!COUNTRY_CODES.some((c) => c.code === formCountryCode) && (
                <div>
                  <label className="block font-semibold text-navy mb-1">Custom Country Code</label>
                  <input
                    type="text"
                    required
                    value={formCountryCode}
                    onChange={(e) => setFormCountryCode(e.target.value)}
                    placeholder="+81"
                    className="w-full px-3 py-2 rounded-xl border border-border bg-canvas text-navy font-mono"
                  />
                </div>
              )}

              <div>
                <label className="block font-semibold text-navy mb-1">Relationship</label>
                <select
                  value={formRelationship}
                  onChange={(e) => setFormRelationship(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-border bg-canvas text-navy focus:outline-none focus:ring-2 focus:ring-teal/30"
                >
                  {RELATIONSHIPS.map((rel) => (
                    <option key={rel} value={rel}>
                      {rel}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formIsPrimary}
                  onChange={(e) => setFormIsPrimary(e.target.checked)}
                  className="rounded border-border text-action focus:ring-action"
                />
                <span className="font-semibold text-navy">Designate as Primary Caretaker</span>
              </label>

              <p className="text-[11px] text-navy-muted">
                {editingCaretaker
                  ? 'Changing the phone number resets verification status to Unverified.'
                  : 'New caretakers start as Unverified until phone verification is completed.'}
              </p>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="px-3.5 py-2 rounded-xl border border-border text-navy-secondary font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formSubmitting}
                  className="px-4 py-2 rounded-xl bg-action hover:bg-action-hover disabled:opacity-60 text-white font-bold cursor-pointer"
                >
                  {formSubmitting ? 'Saving...' : editingCaretaker ? 'Save Changes' : 'Add Caretaker'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Verify Phone OTP Modal */}
      {verifyingCaretaker && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-navy/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-surface rounded-2xl border border-border shadow-elevated overflow-hidden">
            <div className="px-5 py-4 border-b border-border flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-navy">Verify Caretaker Phone</h3>
                <p className="text-[11px] text-navy-secondary font-mono">
                  {verifyingCaretaker.name} · {verifyingCaretaker.phone_e164}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVerifyingCaretaker(null)}
                className="p-1 rounded-lg text-navy-secondary hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <button
                type="button"
                disabled={verifyBusy}
                onClick={handleSendOtp}
                className="w-full py-2.5 px-4 rounded-xl bg-teal-light hover:bg-action hover:text-white text-action border border-teal/30 font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                {verifyBusy ? 'Requesting OTP...' : 'Send 6-Digit SMS Verification Code'}
              </button>

              {verifyFeedback && (
                <div className="p-3 rounded-xl bg-canvas border border-border text-[11px] text-navy-secondary leading-relaxed">
                  {verifyFeedback}
                </div>
              )}

              <form onSubmit={handleConfirmOtp} className="space-y-3">
                <div>
                  <label className="block font-semibold text-navy mb-1">Enter 6-Digit OTP</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="\d{6}"
                    maxLength={6}
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value)}
                    placeholder="6-digit SMS code"
                    className="w-full px-3 py-2.5 rounded-xl border border-border bg-canvas text-navy font-mono text-center text-sm tracking-[0.35em]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={verifyBusy || otpInput.trim().length !== 6}
                  className="w-full py-2.5 px-4 rounded-xl bg-action hover:bg-action-hover disabled:opacity-50 text-white font-bold cursor-pointer"
                >
                  Confirm Verification &amp; Enable SOS
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Manual SOS Confirmation Modal */}
      {sosConfirmOpen && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-navy/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-surface rounded-2xl border-2 border-status-critical shadow-elevated overflow-hidden">
            <div className="px-5 py-4 bg-status-critical text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BellRing className="w-4 h-4" />
                <h3 className="text-sm font-bold">Confirm Manual SOS Dispatch</h3>
              </div>
              <button
                type="button"
                onClick={() => setSosConfirmOpen(false)}
                className="p-1 rounded-lg hover:bg-white/20 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <p className="text-navy leading-relaxed">
                This will dispatch an emergency SOS notification to your{' '}
                <strong>{sosRecipients.length} verified SOS recipient(s)</strong> (prioritizing your primary caretaker).
              </p>
              <div>
                <label className="block font-semibold text-navy mb-1">Optional Note</label>
                <input
                  type="text"
                  value={sosNote}
                  onChange={(e) => setSosNote(e.target.value)}
                  placeholder="e.g. Feeling dizzy, requesting check-in"
                  className="w-full px-3 py-2 rounded-xl border border-border bg-canvas text-navy"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => setSosConfirmOpen(false)}
                  className="px-3.5 py-2 rounded-xl border border-border text-navy-secondary font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={sosBusy}
                  onClick={handleTriggerSos}
                  className="px-4 py-2 rounded-xl bg-status-critical text-white font-bold cursor-pointer"
                >
                  {sosBusy ? 'Dispatching...' : 'Send SOS Alert Now'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
