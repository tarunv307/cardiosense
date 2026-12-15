export interface PWAState {
  isSupported: boolean;
  isStandalone: boolean;
  isOnline: boolean;
  isIOSSafari: boolean;
  canInstallPrompt: boolean;
  updateAvailable: boolean;
  bleSupported: boolean;
  browserPlatformLabel: string;
}

type Listener = (state: PWAState) => void;

class CardioPWAService {
  private deferredPrompt: any = null;
  private waitingWorker: ServiceWorker | null = null;
  private refreshing = false;
  private listeners = new Set<Listener>();
  private state: PWAState;

  constructor() {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|Chrome|Android/.test(ua);
    const isStandalone =
      typeof window !== 'undefined' &&
      (window.matchMedia('(display-mode: standalone)').matches ||
        Boolean((window.navigator as any).standalone));

    const bleSupported =
      typeof navigator !== 'undefined' && 'bluetooth' in navigator && !isIOS;

    let browserPlatformLabel = 'Desktop Browser';
    if (isIOS) {
      browserPlatformLabel = isSafari ? 'iOS Safari' : 'iOS Browser';
    } else if (/Android/i.test(ua)) {
      browserPlatformLabel = 'Android Chrome';
    } else if (/Edg\//i.test(ua)) {
      browserPlatformLabel = 'Desktop Edge';
    } else if (/Chrome/i.test(ua)) {
      browserPlatformLabel = 'Desktop Chrome';
    }

    this.state = {
      isSupported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
      isStandalone,
      isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
      isIOSSafari: isIOS && isSafari,
      canInstallPrompt: false,
      updateAvailable: false,
      bleSupported,
      browserPlatformLabel,
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('beforeinstallprompt', (e: Event) => {
        e.preventDefault();
        this.deferredPrompt = e;
        this.emit({ canInstallPrompt: true });
      });

      window.addEventListener('appinstalled', () => {
        this.deferredPrompt = null;
        this.emit({ canInstallPrompt: false, isStandalone: true });
      });

      window.addEventListener('online', () => this.emit({ isOnline: true }));
      window.addEventListener('offline', () => this.emit({ isOnline: false }));
    }
  }

  private emit(patch: Partial<PWAState>) {
    this.state = { ...this.state, ...patch };
    const snap = this.getState();
    this.listeners.forEach((cb) => cb(snap));
  }

  getState = (): PWAState => {
    return { ...this.state };
  };

  subscribe = (cb: Listener): (() => void) => {
    this.listeners.add(cb);
    cb(this.getState());
    return () => this.listeners.delete(cb);
  };

  async registerServiceWorker(): Promise<void> {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    // Register in production or localhost HTTPS/HTTP
    if (import.meta.env.DEV && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      return;
    }

    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });

      if (reg.waiting) {
        this.waitingWorker = reg.waiting;
        this.emit({ updateAvailable: true });
      }

      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        if (!newWorker) return;
        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            this.waitingWorker = newWorker;
            this.emit({ updateAvailable: true });
          }
        });
      });

      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (this.refreshing) return;
        this.refreshing = true;
        window.location.reload();
      });
    } catch (err) {
      console.warn('Service worker registration failed:', err);
    }
  }

  promptInstall = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!this.deferredPrompt) return 'unavailable';
    try {
      this.deferredPrompt.prompt();
      const result = await this.deferredPrompt.userChoice;
      if (result?.outcome === 'accepted') {
        this.deferredPrompt = null;
        this.emit({ canInstallPrompt: false });
        return 'accepted';
      }
      return 'dismissed';
    } catch {
      return 'unavailable';
    }
  };

  applyUpdate = (): void => {
    if (this.waitingWorker) {
      this.waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    } else {
      window.location.reload();
    }
  };
}

export const pwaService = new CardioPWAService();
