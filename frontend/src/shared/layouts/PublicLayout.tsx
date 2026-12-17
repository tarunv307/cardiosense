import React from 'react';
import { Activity, Menu, Moon, Sun, X } from 'lucide-react';
import { AuthUserProfile } from '../../types/ecg';

export type PublicRoutePath =
  | '/'
  | '/about'
  | '/products'
  | '/products/cardiosense-ecg'
  | '/features'
  | '/how-it-works'
  | '/technology'
  | '/docs'
  | '/support'
  | '/contact'
  | '/login'
  | '/register';

interface PublicLayoutProps {
  currentPath: PublicRoutePath;
  onNavigatePath: (path: PublicRoutePath) => void;
  onEnterDashboard: () => void;
  user: AuthUserProfile | null;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  children: React.ReactNode;
}

const PUBLIC_NAV_LINKS: { path: PublicRoutePath; label: string }[] = [
  { path: '/', label: 'Home' },
  { path: '/products', label: 'Products' },
  { path: '/features', label: 'Features' },
  { path: '/how-it-works', label: 'How It Works' },
  { path: '/technology', label: 'Technology' },
  { path: '/docs', label: 'Docs' },
  { path: '/support', label: 'Support' },
  { path: '/about', label: 'About' },
  { path: '/contact', label: 'Contact' },
];

export const PublicLayout: React.FC<PublicLayoutProps> = ({
  currentPath,
  onNavigatePath,
  onEnterDashboard,
  user,
  theme,
  onToggleTheme,
  children,
}) => {
  const [mobileOpen, setMobileOpen] = React.useState(false);

  const handleLink = (e: React.MouseEvent, path: PublicRoutePath) => {
    e.preventDefault();
    setMobileOpen(false);
    onNavigatePath(path);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F8FC] text-[#0F1E36] dark:bg-[#09111E] dark:text-slate-100">
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/90 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/90">
        <div className="mx-auto flex h-14 sm:h-16 max-w-7xl items-center justify-between gap-2 px-3 sm:px-6">
          <a
            href="/"
            onClick={(e) => handleLink(e, '/')}
            className="flex items-center gap-2 text-left min-w-0"
          >
            <span className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl bg-[#1542A1] text-white shadow-sm">
              <Activity className="h-4 w-4 sm:h-5 sm:w-5" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-bold tracking-tight text-slate-900 dark:text-white">
                CardioSense AI
              </div>
              <div className="hidden sm:block truncate text-[10px] font-medium uppercase tracking-wider text-blue-700 dark:text-blue-400">
                Hardware ECG Ecosystem
              </div>
            </div>
          </a>

          <nav aria-label="Primary website navigation" className="hidden items-center gap-1 lg:flex">
            {PUBLIC_NAV_LINKS.map((item) => {
              const active =
                currentPath === item.path ||
                (item.path === '/products' && currentPath.startsWith('/products/'));
              return (
                <a
                  key={item.path}
                  href={item.path}
                  onClick={(e) => handleLink(e, item.path)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-blue-50 text-[#1542A1] dark:bg-blue-950/70 dark:text-blue-300'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                  }`}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {user ? (
              <button
                type="button"
                onClick={onEnterDashboard}
                className="rounded-lg bg-[#1542A1] px-2.5 sm:px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-800 whitespace-nowrap"
              >
                <span className="sm:hidden">Dashboard</span>
                <span className="hidden sm:inline">Open Dashboard</span>
              </button>
            ) : (
              <div className="hidden items-center gap-2 sm:flex">
                <a
                  href="/login"
                  onClick={(e) => handleLink(e, '/login')}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Login
                </a>
                <a
                  href="/register"
                  onClick={(e) => handleLink(e, '/register')}
                  className="rounded-lg bg-[#1542A1] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-800"
                >
                  Register
                </a>
              </div>
            )}

            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-label="Toggle public menu"
              className="rounded-lg border border-slate-200 p-2 text-slate-700 lg:hidden dark:border-slate-700 dark:text-slate-200"
            >
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="border-t border-slate-200 bg-white px-4 py-3 lg:hidden dark:border-slate-800 dark:bg-slate-900">
            <div className="grid grid-cols-2 gap-1.5">
              {PUBLIC_NAV_LINKS.map((item) => (
                <a
                  key={item.path}
                  href={item.path}
                  onClick={(e) => handleLink(e, item.path)}
                  className="rounded-lg px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {item.label}
                </a>
              ))}
              {!user && (
                <>
                  <a
                    href="/login"
                    onClick={(e) => handleLink(e, '/login')}
                    className="rounded-lg px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-slate-800"
                  >
                    Login
                  </a>
                  <a
                    href="/register"
                    onClick={(e) => handleLink(e, '/register')}
                    className="rounded-lg bg-[#1542A1] px-3 py-2 text-center text-xs font-semibold text-white"
                  >
                    Register
                  </a>
                </>
              )}
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-slate-200 bg-white py-8 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 px-4 sm:flex-row sm:items-center sm:px-6">
          <div>
            <p className="font-semibold text-slate-800 dark:text-slate-200">
              CardioSense AI — Connected ECG &amp; Motion Screening Platform
            </p>
            <p className="mt-1">
              Real ESP32-C3 + AD8232 + MPU6050 hardware data only. Screening prototype — not for clinical diagnosis.
            </p>
          </div>
          <div className="flex flex-wrap gap-4">
            <a href="/products" onClick={(e) => handleLink(e, '/products')} className="hover:text-blue-600">
              Products
            </a>
            <a href="/docs" onClick={(e) => handleLink(e, '/docs')} className="hover:text-blue-600">
              Documentation
            </a>
            <a href="/support" onClick={(e) => handleLink(e, '/support')} className="hover:text-blue-600">
              Support
            </a>
            <a href="/contact" onClick={(e) => handleLink(e, '/contact')} className="hover:text-blue-600">
              Contact
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
};
