import React, { useEffect, useState } from 'react';
import { Lock, LogIn, Mail, ShieldCheck, UserPlus } from 'lucide-react';
import { firebaseAuth } from '../../services/firebaseAuth';
import { FieldInput } from '../forms/FieldInput';

export { AuthGateCard } from '../../components/auth/AuthGateCard';

interface AuthPanelProps {
  initialMode?: 'login' | 'register';
  onSuccess?: () => void;
  onSwitchMode?: (mode: 'login' | 'register') => void;
}

export const AuthPanel: React.FC<AuthPanelProps> = ({
  initialMode = 'login',
  onSuccess,
  onSwitchMode,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [authState, setAuthState] = useState(() => firebaseAuth.getState());
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    return firebaseAuth.subscribe(setAuthState);
  }, []);

  useEffect(() => {
    if (authState.user && onSuccess) {
      onSuccess();
    }
  }, [authState.user, onSuccess]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (!email.trim() || !password) {
      setLocalError('Please enter both email and password.');
      return;
    }
    if (mode === 'register') {
      if (password.length < 6) {
        setLocalError('Password must be at least 6 characters.');
        return;
      }
      const ok = await firebaseAuth.registerWithEmail(displayName, email, password);
      if (ok && onSuccess) onSuccess();
    } else {
      const ok = await firebaseAuth.signInWithEmail(email, password);
      if (ok && onSuccess) onSuccess();
    }
  };

  const toggleMode = (next: 'login' | 'register') => {
    setMode(next);
    setLocalError(null);
    if (onSwitchMode) onSwitchMode(next);
  };

  const errorBanner = localError || authState.error;

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-8">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-[11px] font-semibold text-[#1542A1] dark:bg-blue-950/70 dark:text-blue-300">
          <ShieldCheck className="h-3.5 w-3.5" />
          Firebase Auth • UID Protected
        </span>
        <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs dark:bg-slate-800">
          <button
            type="button"
            onClick={() => toggleMode('login')}
            className={`rounded-md px-2.5 py-1 font-semibold transition ${
              mode === 'login'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Login
          </button>
          <button
            type="button"
            onClick={() => toggleMode('register')}
            className={`rounded-md px-2.5 py-1 font-semibold transition ${
              mode === 'register'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Register
          </button>
        </div>
      </div>

      <h1 className="mt-4 text-xl font-bold text-slate-900 dark:text-white">
        {mode === 'login' ? 'Sign in to CardioSense' : 'Create your CardioSense account'}
      </h1>
      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
        Access your hardware devices, live ECG telemetry, caretakers, SOS alerts, and digital reports.
      </p>

      {errorBanner && (
        <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {errorBanner}
        </div>
      )}

      <button
        type="button"
        disabled={authState.loading}
        onClick={() => firebaseAuth.signInWithGoogle()}
        className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 shadow-sm transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:hover:bg-slate-800"
      >
        <LogIn className="h-4 w-4 text-[#1542A1]" />
        Continue with Google
      </button>

      <div className="my-5 flex items-center gap-3 text-[11px] uppercase tracking-wider text-slate-400">
        <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
        <span>or email &amp; password</span>
        <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
      </div>

      <form onSubmit={handleSubmit} className="space-y-3.5">
        {mode === 'register' && (
          <FieldInput
            label="Full Name"
            placeholder="e.g. Tarun V"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        )}
        <FieldInput
          label="Email Address"
          type="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <FieldInput
          label="Password"
          type="password"
          placeholder="Minimum 6 characters"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />

        <button
          type="submit"
          disabled={authState.loading}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1542A1] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-800 disabled:opacity-50"
        >
          {mode === 'login' ? (
            <>
              <Lock className="h-4 w-4" />
              Sign In
            </>
          ) : (
            <>
              <UserPlus className="h-4 w-4" />
              Create Account
            </>
          )}
        </button>
      </form>

      <p className="mt-4 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
        <Mail className="h-3.5 w-3.5 shrink-0" />
        Every user record is strictly isolated under Firebase UID security rules.
      </p>
    </div>
  );
};
