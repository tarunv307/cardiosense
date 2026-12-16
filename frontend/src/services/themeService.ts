export type ThemeMode = 'light' | 'dark';

type Listener = (theme: ThemeMode) => void;

const STORAGE_KEY = 'cardiosense_theme';

class ThemeService {
  private listeners = new Set<Listener>();
  private theme: ThemeMode;

  constructor() {
    this.theme = this.resolveInitialTheme();
    this.applyDomClass(this.theme);
  }

  private resolveInitialTheme(): ThemeMode {
    if (typeof window === 'undefined') return 'light';
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored === 'dark' || stored === 'light') {
        return stored;
      }
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        return 'dark';
      }
    } catch {
      // Ignore storage access failures
    }
    return 'light';
  }

  private applyDomClass(theme: ThemeMode) {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#091220' : '#1542A1');
    }
  }

  getTheme = (): ThemeMode => {
    return this.theme;
  };

  setTheme = (next: ThemeMode): void => {
    this.theme = next;
    this.applyDomClass(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage failures
    }
    this.listeners.forEach((cb) => cb(next));
  };

  toggleTheme = (): void => {
    this.setTheme(this.theme === 'dark' ? 'light' : 'dark');
  };

  subscribe = (cb: Listener): (() => void) => {
    this.listeners.add(cb);
    cb(this.theme);
    return () => this.listeners.delete(cb);
  };
}

export const themeService = new ThemeService();
