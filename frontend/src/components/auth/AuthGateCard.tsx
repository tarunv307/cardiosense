import React from 'react';
import { Lock, ShieldCheck, AlertTriangle, LogIn, ExternalLink } from 'lucide-react';
import { FirebaseAuthState, firebaseAuth } from '../../services/firebaseAuth';

interface AuthGateCardProps {
  authState: FirebaseAuthState;
  projectIdMismatchWarning?: string | null;
}

export const AuthGateCard: React.FC<AuthGateCardProps> = ({
  authState,
  projectIdMismatchWarning,
}) => {
  return (
    <div className="w-full max-w-lg mx-auto px-4 py-14 text-left">
      <div className="bg-surface rounded-2xl border border-border border-t-4 border-t-action shadow-elevated p-7 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-teal-light border border-teal/20 flex items-center justify-center text-action shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-navy tracking-tight">
              Sign In to Access Protected Telemetry
            </h2>
            <p className="text-xs text-navy-secondary">
              Authenticate with Google to isolate your ESP32-C3 hardware stream, ECG recordings, and fall alerts to your Firebase UID.
            </p>
          </div>
        </div>

        {!authState.configured ? (
          <div className="p-4 rounded-xl bg-status-warning-bg border border-status-warning/30 text-xs space-y-2">
            <div className="font-bold text-status-warning flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" />
              Frontend Firebase Web Config Required
            </div>
            <p className="text-navy leading-relaxed">
              Google Sign-In requires your public Firebase Web App config in environment variables:
            </p>
            <ul className="list-disc list-inside font-mono text-[11px] text-navy space-y-0.5">
              <li>VITE_FIREBASE_API_KEY</li>
              <li>VITE_FIREBASE_AUTH_DOMAIN</li>
              <li>VITE_FIREBASE_PROJECT_ID (e.g. cardiosense-67c9a)</li>
              <li>VITE_FIREBASE_APP_ID</li>
            </ul>
            <p className="text-[11px] text-navy-secondary">
              Copy these from Firebase Console &rarr; Project Settings &rarr; Your Apps &rarr; Web App and set them in Render / <code>.env</code> before building.
            </p>
          </div>
        ) : (
          <button
            type="button"
            disabled={authState.loading}
            onClick={() => firebaseAuth.signInWithGoogle()}
            className="w-full py-3 px-4 rounded-xl bg-action hover:bg-action-hover disabled:opacity-60 text-white text-sm font-semibold transition-all shadow-card flex items-center justify-center gap-2.5 cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            {authState.loading ? 'Signing in with Google...' : 'Continue with Google'}
          </button>
        )}

        {authState.error && (
          <div className="p-3.5 rounded-xl bg-status-critical-bg border border-status-critical/30 text-xs text-status-critical space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Authentication Error
            </div>
            <p className="leading-relaxed">{authState.error}</p>
          </div>
        )}

        {projectIdMismatchWarning && (
          <div className="p-3 rounded-xl bg-status-warning-bg border border-status-warning/30 text-[11px] text-status-warning">
            <strong>Project ID Notice:</strong> {projectIdMismatchWarning}
          </div>
        )}

        <div className="pt-3 border-t border-border text-[11px] text-navy-secondary space-y-1.5">
          <div className="flex items-center gap-1.5 text-navy font-semibold">
            <ShieldCheck className="w-3.5 h-3.5 text-status-success" />
            Authorized Domains &amp; UID Isolation
          </div>
          <p className="leading-relaxed">
            Ensure <code>cardiosense-fx0k.onrender.com</code> and <code>localhost</code> are listed under Firebase Console &rarr; Authentication &rarr; Settings &rarr; Authorized domains.
          </p>
        </div>
      </div>
    </div>
  );
};
