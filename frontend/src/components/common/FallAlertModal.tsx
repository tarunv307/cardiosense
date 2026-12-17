import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, PhoneCall, ShieldAlert, X } from 'lucide-react';
import { FallEvent } from '../../types/ecg';
import { api } from '../../services/api';

interface FallAlertModalProps {
  fallEvent: FallEvent | null;
  onUpdated: (updated: FallEvent | null) => void;
  onViewCaretakers?: () => void;
}

export const FallAlertModal: React.FC<FallAlertModalProps> = ({
  fallEvent,
  onUpdated,
  onViewCaretakers,
}) => {
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (!fallEvent) return;
    setSecondsLeft(fallEvent.seconds_remaining);

    if (fallEvent.status !== 'PENDING_CONFIRMATION') return;

    const timer = window.setInterval(() => {
      const detectedMs = new Date(fallEvent.detected_at).getTime();
      const elapsedSec = Math.floor((Date.now() - detectedMs) / 1000);
      const rem = Math.max(0, fallEvent.countdown_seconds - elapsedSec);
      setSecondsLeft(rem);

      if (rem === 0) {
        api
          .confirmFallAlert(fallEvent.fall_id)
          .then((updated) => onUpdated(updated))
          .catch(() => {});
      }
    }, 500);

    return () => clearInterval(timer);
  }, [fallEvent?.fall_id, fallEvent?.status, fallEvent?.detected_at, fallEvent?.countdown_seconds]);

  if (!fallEvent || fallEvent.status === 'CANCELLED' || fallEvent.status === 'MONITORING') {
    return null;
  }

  const isPending = fallEvent.status === 'PENDING_CONFIRMATION';
  const isConfirmed = fallEvent.status === 'CONFIRMED_EMERGENCY';

  const handleCancel = async () => {
    try {
      setIsSubmitting(true);
      const updated = await api.cancelFallAlert(fallEvent.fall_id);
      onUpdated(updated);
    } catch (err) {
      console.error('Failed to cancel fall alert', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmNow = async () => {
    try {
      setIsSubmitting(true);
      const updated = await api.confirmFallAlert(fallEvent.fall_id);
      onUpdated(updated);
    } catch (err) {
      console.error('Failed to confirm fall alert', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDismiss = async () => {
    try {
      await api.dismissFallOverlay(fallEvent.device_id);
    } finally {
      onUpdated(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-navy/60 backdrop-blur-sm p-4">
      <div
        className={`w-full max-w-md rounded-2xl border-2 bg-surface shadow-elevated overflow-hidden animate-in fade-in zoom-in-95 duration-200 ${
          isConfirmed ? 'border-status-critical' : 'border-status-warning'
        }`}
      >
        <div
          className={`px-6 py-4 flex items-center justify-between text-white ${
            isConfirmed ? 'bg-status-critical' : 'bg-status-warning'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {isConfirmed ? (
              <PhoneCall className="w-5 h-5 animate-pulse" />
            ) : (
              <ShieldAlert className="w-5 h-5 animate-bounce" />
            )}
            <div>
              <h3 className="text-sm font-extrabold uppercase tracking-wide">
                {isConfirmed ? 'Emergency Fall Alert Dispatched' : 'Potential Fall Detected (MPU6050)'}
              </h3>
              <p className="text-[11px] opacity-90 font-mono">Device: {fallEvent.device_id}</p>
            </div>
          </div>

          {isConfirmed && (
            <button
              onClick={handleDismiss}
              className="p-1 rounded-lg hover:bg-white/20 transition-colors"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="p-6 space-y-5 text-left">
          {isPending ? (
            <div className="flex items-center gap-4 p-4 rounded-xl bg-status-warning-bg border border-status-warning/30">
              <div className="w-16 h-16 rounded-full bg-white border-4 border-status-warning flex items-center justify-center shrink-0">
                <span className="text-2xl font-extrabold font-mono text-status-warning">{secondsLeft}s</span>
              </div>
              <div className="text-xs space-y-1">
                <p className="font-bold text-navy text-sm">Are you okay?</p>
                <p className="text-navy-secondary leading-relaxed">
                  An emergency notification will be automatically sent in{' '}
                  <strong className="text-status-warning">{secondsLeft} seconds</strong> unless you cancel.
                </p>
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-status-critical-bg border border-status-critical/30 text-xs space-y-1.5">
              <div className="font-bold text-status-critical flex items-center gap-1.5 text-sm">
                <AlertTriangle className="w-4 h-4" />
                Emergency Workflow Triggered
              </div>
              <p className="text-navy leading-relaxed">
                {fallEvent.emergency_dispatch_detail ||
                  'Emergency alert has been logged and dispatched to configured contacts.'}
              </p>
            </div>
          )}

          {/* Sensor Evidence from MPU6050 */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="p-3 rounded-xl bg-canvas border border-border">
              <span className="text-[10px] text-navy-secondary block">Peak Impact</span>
              <span className="font-bold font-mono text-navy">{fallEvent.impact_g.toFixed(2)} g</span>
            </div>
            <div className="p-3 rounded-xl bg-canvas border border-border">
              <span className="text-[10px] text-navy-secondary block">Angular Spike</span>
              <span className="font-bold font-mono text-navy">
                {fallEvent.angular_velocity_dps.toFixed(0)} &deg;/s
              </span>
            </div>
            <div className="p-3 rounded-xl bg-canvas border border-border">
              <span className="text-[10px] text-navy-secondary block">Detected At</span>
              <span className="font-bold font-mono text-navy">
                {new Date(fallEvent.detected_at).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </span>
            </div>
          </div>

          {isPending ? (
            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleCancel}
                className="flex-1 py-2.5 px-4 rounded-xl bg-status-success hover:opacity-90 text-white text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-xs disabled:opacity-60"
              >
                <CheckCircle2 className="w-4 h-4" />
                I&apos;m OK — Cancel Alert
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleConfirmNow}
                className="py-2.5 px-4 rounded-xl bg-status-critical hover:opacity-90 text-white text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-xs disabled:opacity-60"
              >
                <PhoneCall className="w-4 h-4" />
                Send Alert Now
              </button>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row gap-2.5">
              {onViewCaretakers && (
                <button
                  type="button"
                  onClick={() => {
                    onUpdated(null);
                    onViewCaretakers();
                  }}
                  className="flex-1 py-2.5 px-4 rounded-xl border border-teal/30 bg-teal-light hover:bg-action hover:text-white text-action text-xs font-bold transition-colors cursor-pointer"
                >
                  View Caretaker SOS Status
                </button>
              )}
              <button
                type="button"
                onClick={handleDismiss}
                className="flex-1 py-2.5 px-4 rounded-xl bg-action hover:bg-action-hover text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Acknowledge &amp; Dismiss
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
