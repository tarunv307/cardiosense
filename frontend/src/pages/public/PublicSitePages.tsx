import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bell,
  Bluetooth,
  BookOpen,
  CheckCircle2,
  Cpu,
  Download,
  FileText,
  HelpCircle,
  HeartPulse,
  Lock,
  Radio,
  Shield,
  Smartphone,
  Wifi,
} from 'lucide-react';
import { api } from '../../services/api';
import { FirmwareReleaseInfo, ProductCatalogItem } from '../../types/ecg';
import { PublicLayout, PublicRoutePath } from '../../shared/layouts/PublicLayout';
import { ProductCard } from '../../shared/components/ProductCard';
import { AuthPanel } from '../../shared/authentication/AuthPanel';
import { FieldInput } from '../../shared/forms/FieldInput';
import { AuthUserProfile } from '../../types/ecg';

interface PublicSitePagesProps {
  routePath: PublicRoutePath;
  onNavigatePath: (path: PublicRoutePath) => void;
  onEnterDashboard: () => void;
  user: AuthUserProfile | null;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

const DEFAULT_FALLBACK_PRODUCTS: ProductCatalogItem[] = [
  {
    product_id: 'prod_cardiosense_ecg_v1',
    slug: 'cardiosense-ecg',
    name: 'CardioSense AI Patch (ESP32-C3 + AD8232 + MPU6050)',
    tagline: 'Real-time single-lead ECG acquisition, BPM extraction, AI signal quality gating, and fall detection.',
    status: 'PRODUCTION_HARDWARE',
    category: 'Cardiovascular & Fall Screening',
    sensors: ['AD8232 Single-Lead ECG (250 Hz)', 'MPU6050 6-Axis IMU (50 Hz)'],
    connectivity: ['Web Bluetooth BLE GATT', 'Wi-Fi HTTPS Telemetry', 'Firebase Realtime Database'],
    mcu: 'ESP32-C3 DevKit',
    latest_firmware_version: '3.1.0',
    hardware_version: 'ESP32-C3-AD8232-MPU6050-r1',
    ble_service_uuid: '4fafc201-1fb5-459e-8fcc-c5c9c331914b',
    summary:
      'Hardware-connected cardiac screening unit streaming raw 250 Hz AD8232 samples over BLE or Wi-Fi with Pan-Tompkins BPM extraction and 15-second SOS fall confirmation.',
    safety_note: 'Screening prototype only — not a medical diagnostic device.',
  },
];

export const PublicSitePages: React.FC<PublicSitePagesProps> = ({
  routePath,
  onNavigatePath,
  onEnterDashboard,
  user,
  theme,
  onToggleTheme,
}) => {
  const [products, setProducts] = useState<ProductCatalogItem[]>(DEFAULT_FALLBACK_PRODUCTS);
  const [firmwareReleases, setFirmwareReleases] = useState<FirmwareReleaseInfo[]>([]);
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactSubject, setContactSubject] = useState('');
  const [contactMessage, setContactMessage] = useState('');
  const [contactBusy, setContactBusy] = useState(false);
  const [contactResult, setContactResult] = useState<{ note: string; inquiry_id: string } | null>(null);
  const [contactError, setContactError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getPublicProducts()
      .then((list) => {
        if (active && Array.isArray(list) && list.length > 0) setProducts(list);
      })
      .catch(() => {});
    api
      .getFirmwareReleases()
      .then((list) => {
        if (active && Array.isArray(list)) setFirmwareReleases(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const titles: Record<PublicRoutePath, string> = {
      '/': 'CardioSense AI — Connected ECG & Fall Monitoring Ecosystem',
      '/about': 'About CardioSense AI — Hardware-First Architecture',
      '/products': 'Products — CardioSense Hardware Ecosystem',
      '/products/cardiosense-ecg': 'CardioSense AI Patch — Product Details & Specs',
      '/features': 'Features — Real-Time ECG, Quality AI & SOS Alerts',
      '/how-it-works': 'How It Works — ESP32-C3 to PWA Data Pipeline',
      '/technology': 'Technology Stack — ESP32-C3, Pan-Tompkins & Firebase',
      '/docs': 'Documentation — Wiring, Firmware & API Guide',
      '/support': 'Support — Browser Compatibility & Troubleshooting',
      '/contact': 'Contact — CardioSense Engineering Team',
      '/login': 'Login — CardioSense AI',
      '/register': 'Register — CardioSense AI',
    };
    document.title = titles[routePath] || titles['/'];
  }, [routePath]);

  const submitContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactError(null);
    setContactResult(null);
    setContactBusy(true);
    try {
      const res = await api.submitContactInquiry({
        name: contactName,
        email: contactEmail,
        subject: contactSubject || 'CardioSense Platform Inquiry',
        message: contactMessage,
      });
      setContactResult({ note: res.note, inquiry_id: res.inquiry_id });
      setContactMessage('');
    } catch (err: any) {
      setContactError(err?.message || 'Failed to submit inquiry.');
    } finally {
      setContactBusy(false);
    }
  };

  const primaryProduct = products[0] || DEFAULT_FALLBACK_PRODUCTS[0];
  const latestFw = firmwareReleases[0];

  return (
    <PublicLayout
      currentPath={routePath}
      onNavigatePath={onNavigatePath}
      onEnterDashboard={onEnterDashboard}
      user={user}
      theme={theme}
      onToggleTheme={onToggleTheme}
    >
      {routePath === '/' && (
        <div>
          <section className="relative overflow-hidden border-b border-slate-200 bg-gradient-to-br from-[#0F2A68] via-[#1542A1] to-[#0284C7] py-16 text-white sm:py-24">
            <div className="mx-auto max-w-7xl px-4 sm:px-6">
              <div className="grid items-center gap-10 lg:grid-cols-12">
                <div className="lg:col-span-7">
                  <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur-sm">
                    <Radio className="h-3.5 w-3.5 text-emerald-300" />
                    Real ESP32-C3 + AD8232 + MPU6050 Hardware Platform
                  </span>
                  <h1 className="mt-4 text-3xl font-extrabold tracking-tight sm:text-5xl">
                    Connected Cardiovascular Screening &amp; Instant Fall Response.
                  </h1>
                  <p className="mt-4 max-w-2xl text-base text-blue-100 sm:text-lg">
                    A unified Public Website, Installable PWA, Web Bluetooth BLE Device Provisioner, FastAPI Backend,
                    and UID-isolated Firebase Cloud Platform — powered exclusively by real sensor hardware.
                  </p>
                  <div className="mt-7 flex flex-wrap gap-3">
                    {user ? (
                      <button
                        type="button"
                        onClick={onEnterDashboard}
                        className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-[#1542A1] shadow-md transition hover:bg-blue-50"
                      >
                        Open Live Dashboard
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => onNavigatePath('/register')}
                          className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-[#1542A1] shadow-md transition hover:bg-blue-50"
                        >
                          Create Account
                          <ArrowRight className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigatePath('/products/cardiosense-ecg')}
                          className="inline-flex items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-5 py-3 text-sm font-semibold text-white backdrop-blur-sm transition hover:bg-white/20"
                        >
                          Explore Hardware Specs
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="lg:col-span-5">
                  <div className="rounded-2xl border border-white/20 bg-white/10 p-6 backdrop-blur-md">
                    <h2 className="text-sm font-bold uppercase tracking-wider text-blue-100">
                      Zero Simulated Health Metrics
                    </h2>
                    <ul className="mt-4 space-y-3 text-sm text-white/95">
                      <li className="flex items-start gap-2.5">
                        <Activity className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                        <span>250 Hz AD8232 single-lead ECG with lead-off electrode detection</span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <HeartPulse className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                        <span>Pan-Tompkins R-peak BPM — displays Unavailable if disconnected</span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Bluetooth className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
                        <span>Browser Web Bluetooth live streaming &amp; BLE Wi-Fi provisioning</span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Bell className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                        <span>MPU6050 fall detection with 15-second cancelable SOS caretaker alert</span>
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Universal Product Catalog</h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                  Shared backend APIs, authentication, and Firebase device ownership across hardware modules.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigatePath('/products')}
                className="text-sm font-semibold text-[#1542A1] hover:underline dark:text-blue-400"
              >
                Compare all products →
              </button>
            </div>
            <div className="mt-6 grid gap-6 md:grid-cols-2">
              {products.map((item) => (
                <ProductCard
                  key={item.product_id}
                  product={item}
                  actionLabel={item.status === 'PRODUCTION_HARDWARE' ? 'View Hardware Details' : 'View Roadmap'}
                  onSelect={() =>
                    onNavigatePath(item.slug === 'cardiosense-ecg' ? '/products/cardiosense-ecg' : '/products')
                  }
                />
              ))}
            </div>
          </section>
        </div>
      )}

      {routePath === '/products' && (
        <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6">
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Hardware &amp; Ecosystem Products</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
            Every product connects to the unified <code>/api/v1/*</code> REST &amp; telemetry contract, browser PWA,
            and UID-scoped Firebase Realtime Database rules.
          </p>
          <div className="mt-8 grid gap-6 md:grid-cols-2">
            {products.map((item) => (
              <ProductCard
                key={item.product_id}
                product={item}
                onSelect={() =>
                  onNavigatePath(item.slug === 'cardiosense-ecg' ? '/products/cardiosense-ecg' : '/how-it-works')
                }
              />
            ))}
          </div>
        </section>
      )}

      {routePath === '/products/cardiosense-ecg' && (
        <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Verified Hardware Architecture • FW {primaryProduct.latest_firmware_version}
          </span>
          <h1 className="mt-3 text-3xl font-bold text-slate-900 dark:text-white">{primaryProduct.name}</h1>
          <p className="mt-2 text-base text-slate-600 dark:text-slate-300">{primaryProduct.summary}</p>

          <div className="mt-8 grid gap-6 sm:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Pin Mapping &amp; Sensors
              </h2>
              <ul className="mt-3 space-y-2 text-sm text-slate-700 dark:text-slate-200">
                <li>AD8232 Output → ESP32-C3 GPIO 0 (ADC1_CH0 @ 250 Hz)</li>
                <li>AD8232 LO+ / LO- → GPIO 1 &amp; GPIO 3 (Hardware Lead-Off)</li>
                <li>MPU6050 I2C 400 kHz → SDA GPIO 6, SCL GPIO 7 (50 Hz)</li>
                <li>Optional LiPo Divider (disabled by default) → GPIO 4</li>
              </ul>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Connectivity &amp; Safety
              </h2>
              <ul className="mt-3 space-y-2 text-sm text-slate-700 dark:text-slate-200">
                <li>BLE Service UUID: <code className="text-xs">{primaryProduct.ble_service_uuid}</code></li>
                <li>Wi-Fi Provisioning GATT: <code className="text-xs">{latestFw?.ble_wifi_prov_uuid || 'beb5483f-36e1-4688-b7f5-ea07361b26a8'}</code></li>
                <li>TLS Root CA validation on Wi-Fi HTTPS uploads</li>
                <li>Note: {primaryProduct.safety_note}</li>
              </ul>
            </div>
          </div>

          <div className="mt-8 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => onNavigatePath(user ? '/products' : '/register')}
              className="rounded-xl bg-[#1542A1] px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800"
            >
              {user ? 'Manage in Dashboard' : 'Register to Pair Device'}
            </button>
            <button
              type="button"
              onClick={() => onNavigatePath('/docs')}
              className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              Read Setup Documentation
            </button>
          </div>
        </section>
      )}

      {routePath === '/features' && (
        <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Platform Capabilities</h1>
          <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {[
              {
                icon: <Activity className="h-5 w-5 text-[#1542A1]" />,
                title: 'AI Signal Quality Gating',
                desc: 'Detects electrode detachment, excessive motion noise, baseline wander, and missing sequence packets before analyzing BPM.',
              },
              {
                icon: <FileText className="h-5 w-5 text-emerald-600" />,
                title: 'Automated PDF Screening Reports',
                desc: 'Generates downloadable digital health reports with screening session ID, signal quality, BPM trends, and clinician recommendations.',
              },
              {
                icon: <Bell className="h-5 w-5 text-amber-600" />,
                title: 'Verified Caretaker SOS Alerts',
                desc: '15-second interactive confirmation countdown on fall events with verified phone caretakers and escalation audit logs.',
              },
              {
                icon: <Bluetooth className="h-5 w-5 text-blue-600" />,
                title: 'Browser BLE + Wi-Fi Provisioning',
                desc: 'Discover, pair, read live notifications, and write 2.4 GHz Wi-Fi credentials directly from desktop/Android Chrome.',
              },
              {
                icon: <Smartphone className="h-5 w-5 text-indigo-600" />,
                title: 'Installable Offline-Aware PWA',
                desc: 'Home-screen install support, cached UI shell, offline fallback page, and strict separation of Offline vs Live data.',
              },
              {
                icon: <Lock className="h-5 w-5 text-slate-700 dark:text-slate-300" />,
                title: 'RBAC & UID Security',
                desc: 'User, Caretaker, and Admin role checks, device ownership locking, sliding-window API rate limits, and audit trails.',
              },
            ].map((feat) => (
              <div
                key={feat.title}
                className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800">
                  {feat.icon}
                </div>
                <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-white">{feat.title}</h2>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{feat.desc}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {routePath === '/how-it-works' && (
        <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white">How CardioSense Works</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            Unified hardware-to-cloud telemetry without native mobile app fragmentation.
          </p>
          <div className="mt-8 space-y-4">
            {[
              {
                step: '1. Hardware Acquisition (250 Hz ECG / 50 Hz IMU)',
                detail:
                  'ESP32-C3 samples the AD8232 analog front-end via deterministic FreeRTOS timing and reads MPU6050 acceleration/gyroscope frames over I2C.',
              },
              {
                step: '2. Nearby Web Bluetooth or Wi-Fi HTTPS Upload',
                detail:
                  'Pair directly inside Chrome/Edge via Web Bluetooth (BLE Live) or provision Wi-Fi over BLE so the ESP32-C3 streams encrypted batches to FastAPI /api/v1/telemetry/ingest.',
              },
              {
                step: '3. Signal Quality, Pan-Tompkins BPM & Fall Detection',
                detail:
                  'Poor-quality or electrode-off windows are rejected automatically. Clean beats feed BPM and trend screening; severe impact + stillness triggers a 15-second SOS check.',
              },
              {
                step: '4. UID-Isolated Firebase Cloud Sync & PWA Dashboard',
                detail:
                  'Sessions, devices, caretakers, settings, audit logs, and downloadable PDF reports sync under users/{uid}/* protected by Firebase security rules.',
              },
            ].map((s) => (
              <div
                key={s.step}
                className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
              >
                <h2 className="text-base font-bold text-[#1542A1] dark:text-blue-400">{s.step}</h2>
                <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">{s.detail}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {routePath === '/technology' && (
        <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Core Engineering Stack</h1>
          <div className="mt-8 grid gap-6 sm:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <Cpu className="h-6 w-6 text-[#1542A1]" />
              <h2 className="mt-3 text-lg font-bold text-slate-900 dark:text-white">Embedded Signal DSP (C++)</h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                Modular C++ classes (<code>EcgFilter</code>, <code>RPeakDetector</code>,{' '}
                <code>HeartRateCalculator</code>) running in millivolt units with non-blocking FreeRTOS upload queues
                and certificate-pinned TLS HTTPS.
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <Shield className="h-6 w-6 text-emerald-600" />
              <h2 className="mt-3 text-lg font-bold text-slate-900 dark:text-white">FastAPI + Firebase RTDB</h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                Versioned <code>/api/v1/*</code> REST endpoints, server-side rate limiting, Role-Based Access Control
                (User, Caretaker, Admin), and offline-buffered Firebase Realtime Database synchronization.
              </p>
            </div>
          </div>
        </section>
      )}

      {routePath === '/docs' && (
        <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#1542A1]">
            <BookOpen className="h-4 w-4" />
            Hardware &amp; API Reference
          </div>
          <h1 className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">Documentation</h1>
          <div className="mt-6 space-y-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">Unified /api/v1/* Endpoints</h2>
              <pre className="mt-3 overflow-x-auto rounded-xl bg-slate-950 p-4 text-xs text-slate-200">
{`GET  /api/v1/products              # Public product catalog
GET  /api/v1/firmware/releases     # Public firmware metadata
GET  /api/v1/devices               # Authenticated user's registered devices
POST /api/v1/devices               # Register & claim hardware device
POST /api/v1/devices/pair          # Mark BLE / Wi-Fi pairing state
POST /api/v1/connectivity/wifi-provision # Record BLE Wi-Fi provisioning
POST /api/v1/telemetry/ingest      # Device or user telemetry ingestion
GET  /api/v1/monitoring/live       # Live BPM & signal quality snapshot
GET  /api/v1/settings/account      # Account settings & RBAC role
GET  /api/v1/users/audit-logs      # UID-scoped security audit history`}
              </pre>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-white">
                <Download className="h-5 w-5 text-[#1542A1]" />
                Latest Verified Firmware ({latestFw?.version || '3.1.0'})
              </h2>
              <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-600 dark:text-slate-300">
                {(latestFw?.features || ['250 Hz FreeRTOS ECG sampling', 'BLE Wi-Fi provisioning characteristic']).map(
                  (f) => (
                    <li key={f}>{f}</li>
                  )
                )}
              </ul>
            </div>
          </div>
        </section>
      )}

      {routePath === '/support' && (
        <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#1542A1]">
            <HelpCircle className="h-4 w-4" />
            Browser &amp; PWA Compatibility
          </div>
          <h1 className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">Support &amp; Compatibility Guide</h1>
          <div className="mt-6 overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full min-w-[540px] text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 dark:bg-slate-800/60 dark:text-slate-300">
                <tr>
                  <th className="px-5 py-3">Platform / Browser</th>
                  <th className="px-5 py-3">PWA Install</th>
                  <th className="px-5 py-3">Web Bluetooth BLE</th>
                  <th className="px-5 py-3">Wi-Fi Cloud Mode</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700 dark:divide-slate-800 dark:text-slate-300">
                <tr>
                  <td className="px-5 py-3 font-semibold">Desktop Chrome / Edge</td>
                  <td className="px-5 py-3 text-emerald-600">Supported</td>
                  <td className="px-5 py-3 text-emerald-600">Supported (BLE + Wi-Fi Prov)</td>
                  <td className="px-5 py-3 text-emerald-600">Supported</td>
                </tr>
                <tr>
                  <td className="px-5 py-3 font-semibold">Android Chrome</td>
                  <td className="px-5 py-3 text-emerald-600">Supported</td>
                  <td className="px-5 py-3 text-emerald-600">Supported (BLE + Wi-Fi Prov)</td>
                  <td className="px-5 py-3 text-emerald-600">Supported</td>
                </tr>
                <tr>
                  <td className="px-5 py-3 font-semibold">iOS Safari</td>
                  <td className="px-5 py-3 text-emerald-600">Add to Home Screen</td>
                  <td className="px-5 py-3 text-amber-600">Unsupported (Use Wi-Fi mode)</td>
                  <td className="px-5 py-3 text-emerald-600">Supported</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}

      {routePath === '/about' && (
        <section className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white">About CardioSense AI</h1>
          <p className="mt-4 text-base leading-relaxed text-slate-600 dark:text-slate-300">
            CardioSense AI was built around a strict engineering principle: cardiovascular monitoring software must
            never invent, interpolate, or mock patient health readings. When real ESP32-C3 hardware is disconnected,
            values explicitly show <strong>Unavailable</strong>; when browsing offline, the PWA clearly labels
            previously cached data as <strong>Offline Data</strong> rather than live sensor telemetry.
          </p>
        </section>
      )}

      {routePath === '/contact' && (
        <section className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Contact Support</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            Reach the CardioSense engineering team regarding hardware setup, firmware builds, or deployments.
          </p>
          <form
            onSubmit={submitContact}
            className="mt-6 space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900"
          >
            {contactError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {contactError}
              </div>
            )}
            {contactResult && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                <p className="font-semibold">Recorded ({contactResult.inquiry_id})</p>
                <p className="mt-0.5">{contactResult.note}</p>
              </div>
            )}
            <FieldInput
              label="Your Name"
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              required
            />
            <FieldInput
              label="Email Address"
              type="email"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              required
            />
            <FieldInput
              label="Subject"
              value={contactSubject}
              onChange={(e) => setContactSubject(e.target.value)}
            />
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">Message</label>
              <textarea
                rows={4}
                required
                value={contactMessage}
                onChange={(e) => setContactMessage(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <button
              type="submit"
              disabled={contactBusy}
              className="rounded-xl bg-[#1542A1] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:opacity-50"
            >
              {contactBusy ? 'Submitting...' : 'Send Inquiry'}
            </button>
          </form>
        </section>
      )}

      {(routePath === '/login' || routePath === '/register') && (
        <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6">
          <AuthPanel
            initialMode={routePath === '/register' ? 'register' : 'login'}
            onSuccess={onEnterDashboard}
            onSwitchMode={(m) => onNavigatePath(m === 'register' ? '/register' : '/login')}
          />
        </section>
      )}
    </PublicLayout>
  );
};
