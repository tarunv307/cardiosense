import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import {
  getAuth,
  Auth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut,
  onAuthStateChanged,
  onIdTokenChanged,
  setPersistence,
  browserLocalPersistence,
  User,
} from 'firebase/auth';
import { AuthUserProfile } from '../types/ecg';

export interface FirebaseAuthState {
  configured: boolean;
  loading: boolean;
  user: AuthUserProfile | null;
  error: string | null;
}

// Public Firebase Web SDK client configuration (browser-safe identifiers; overridable via VITE_FIREBASE_* env vars).
// Server-side Admin SDK service account credentials and FIREBASE_AUTH_TOKEN must NEVER be placed here.
const apiKey = (
  import.meta.env.VITE_FIREBASE_API_KEY ||
  'AIzaSyC8-MZjmKlNS-TIQhyWqrHyYnT0ps4iE0o'
).trim();
const projectId = (import.meta.env.VITE_FIREBASE_PROJECT_ID || 'cardiosense-67c9a').trim();
const authDomain = (
  import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ||
  `${projectId}.firebaseapp.com`
).trim();
const databaseURL = (
  import.meta.env.VITE_FIREBASE_DATABASE_URL ||
  'https://cardiosense-67c9a-default-rtdb.firebaseio.com'
).trim();
const storageBucket = (
  import.meta.env.VITE_FIREBASE_STORAGE_BUCKET ||
  'cardiosense-67c9a.firebasestorage.app'
).trim();
const messagingSenderId = (
  import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID ||
  '993370318202'
).trim();
const appId = (
  import.meta.env.VITE_FIREBASE_APP_ID ||
  '1:993370318202:web:b95cd0a0d5402f4505e2c3'
).trim();
const measurementId = (
  import.meta.env.VITE_FIREBASE_MEASUREMENT_ID ||
  'G-MN0YNTH09J'
).trim();

const isConfigured = Boolean(apiKey && projectId);

let firebaseApp: FirebaseApp | null = null;
let firebaseAuthInstance: Auth | null = null;

if (isConfigured) {
  const existing = getApps();
  firebaseApp =
    existing.length > 0
      ? existing[0]
      : initializeApp({
          apiKey,
          authDomain,
          databaseURL,
          projectId,
          storageBucket,
          messagingSenderId,
          appId,
          ...(measurementId ? { measurementId } : {}),
        });
  firebaseAuthInstance = getAuth(firebaseApp);
  setPersistence(firebaseAuthInstance, browserLocalPersistence).catch(() => {});
}

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

function mapUser(u: User | null): AuthUserProfile | null {
  if (!u) return null;
  return {
    uid: u.uid,
    email: u.email,
    displayName: u.displayName,
    photoURL: u.photoURL,
  };
}

function formatAuthError(err: any): string {
  const code = err?.code || '';
  if (code === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return `Domain "${host}" is not authorized in Firebase Authentication. Add it in Firebase Console -> Authentication -> Settings -> Authorized domains.`;
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Google Sign-In popup was closed before completing authentication.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while contacting Firebase Authentication. Check your internet connection.';
  }
  if (code === 'auth/invalid-api-key') {
    return 'Invalid VITE_FIREBASE_API_KEY. Verify the Web API Key in Firebase Console -> Project Settings.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid email or password. Please double-check your credentials.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (code === 'auth/weak-password') {
    return 'Password should be at least 6 characters long.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Email/Password sign-in is disabled in Firebase Console. Enable Email/Password provider or use Google Sign-In.';
  }
  return err?.message || 'Authentication failed.';
}

type Listener = (state: FirebaseAuthState) => void;

class CardioAuthService {
  private listeners = new Set<Listener>();
  private state: FirebaseAuthState = {
    configured: isConfigured,
    loading: isConfigured,
    user: null,
    error: null,
  };
  private currentUserObj: User | null = null;

  constructor() {
    if (firebaseAuthInstance) {
      getRedirectResult(firebaseAuthInstance).catch((err) => {
        if (err) {
          this.updateState({ error: formatAuthError(err) });
        }
      });

      onAuthStateChanged(firebaseAuthInstance, (user) => {
        this.currentUserObj = user;
        this.updateState({
          loading: false,
          user: mapUser(user),
        });
      });

      onIdTokenChanged(firebaseAuthInstance, (user) => {
        this.currentUserObj = user;
      });
    }
  }

  private updateState(patch: Partial<FirebaseAuthState>) {
    this.state = { ...this.state, ...patch };
    const snap = this.getState();
    this.listeners.forEach((cb) => cb(snap));
  }

  getState(): FirebaseAuthState {
    return { ...this.state };
  }

  subscribe(cb: Listener): () => void {
    this.listeners.add(cb);
    cb(this.getState());
    return () => this.listeners.delete(cb);
  }

  async getIdToken(forceRefresh = false): Promise<string | null> {
    if (!this.currentUserObj) return null;
    try {
      return await this.currentUserObj.getIdToken(forceRefresh);
    } catch {
      return null;
    }
  }

  async signInWithGoogle(): Promise<boolean> {
    if (!firebaseAuthInstance) {
      this.updateState({
        error:
          'Firebase Web Auth is not configured. Set VITE_FIREBASE_API_KEY and VITE_FIREBASE_PROJECT_ID in environment variables.',
      });
      return false;
    }

    this.updateState({ error: null, loading: true });
    try {
      const cred = await signInWithPopup(firebaseAuthInstance, googleProvider);
      this.currentUserObj = cred.user;
      this.updateState({
        loading: false,
        user: mapUser(cred.user),
        error: null,
      });
      return true;
    } catch (err: any) {
      if (err?.code === 'auth/popup-blocked') {
        await signInWithRedirect(firebaseAuthInstance, googleProvider);
        return true;
      }
      this.updateState({
        loading: false,
        error: formatAuthError(err),
      });
      return false;
    }
  }

  async signInWithEmail(email: string, password: string): Promise<boolean> {
    if (!firebaseAuthInstance) {
      this.updateState({ error: 'Firebase Web Auth is not configured.' });
      return false;
    }
    this.updateState({ error: null, loading: true });
    try {
      const cred = await signInWithEmailAndPassword(firebaseAuthInstance, email.trim(), password);
      this.currentUserObj = cred.user;
      this.updateState({
        loading: false,
        user: mapUser(cred.user),
        error: null,
      });
      return true;
    } catch (err: any) {
      this.updateState({
        loading: false,
        error: formatAuthError(err),
      });
      return false;
    }
  }

  async registerWithEmail(displayName: string, email: string, password: string): Promise<boolean> {
    if (!firebaseAuthInstance) {
      this.updateState({ error: 'Firebase Web Auth is not configured.' });
      return false;
    }
    this.updateState({ error: null, loading: true });
    try {
      const cred = await createUserWithEmailAndPassword(firebaseAuthInstance, email.trim(), password);
      if (displayName.trim()) {
        await updateProfile(cred.user, { displayName: displayName.trim() });
      }
      this.currentUserObj = cred.user;
      this.updateState({
        loading: false,
        user: {
          uid: cred.user.uid,
          email: cred.user.email,
          displayName: displayName.trim() || cred.user.displayName,
          photoURL: cred.user.photoURL,
        },
        error: null,
      });
      return true;
    } catch (err: any) {
      this.updateState({
        loading: false,
        error: formatAuthError(err),
      });
      return false;
    }
  }

  async logout(): Promise<void> {
    if (!firebaseAuthInstance) return;
    await signOut(firebaseAuthInstance);
    this.currentUserObj = null;
    this.updateState({ user: null, error: null });
  }
}

export const firebaseAuth = new CardioAuthService();
