import React, { useState, useEffect, useCallback } from 'react';
import { TopNav, MainNavTab } from './components/layout/TopNav';
import { Sidebar } from './components/layout/Sidebar';
import { DeviceModal } from './components/layout/DeviceModal';
import { UploadModal } from './components/common/UploadModal';
import { FallAlertModal } from './components/common/FallAlertModal';
import { AuthGateCard } from './components/auth/AuthGateCard';

import { LandingPage } from './pages/LandingPage';
import { LiveMonitoringPage } from './pages/LiveMonitoringPage';
import { HistoryPage } from './pages/HistoryPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { AlertsPage } from './pages/AlertsPage';
import { ReportsPage } from './pages/ReportsPage';
import { EvidenceCenterPage } from './pages/EvidenceCenterPage';
import { CaretakersPage } from './pages/CaretakersPage';
import { ScreeningPage } from './pages/ScreeningPage';
import { HealthTrendsPage } from './pages/HealthTrendsPage';
import { ClinicDashboardPage } from './pages/ClinicDashboardPage';
import { DevicesPage } from './pages/DevicesPage';
import { SettingsPage } from './pages/SettingsPage';
import { PublicSitePages } from './pages/public/PublicSitePages';
import { PublicRoutePath } from './shared/layouts/PublicLayout';

import {
  RecordingMetadata,
  CompleteAnalysisResult,
  DataSourceType,
  HardwareDeviceStatus,
  FirebaseSyncStatus,
  FallEvent,
} from './types/ecg';
import { api } from './services/api';
import { firebaseAuth, FirebaseAuthState } from './services/firebaseAuth';
import { pwaService, PWAState } from './services/pwaService';
import { themeService, ThemeMode } from './services/themeService';
import { PWABanner } from './components/common/PWABanner';

const PROTECTED_TABS: MainNavTab[] = [
  'screening',
  'monitoring',
  'live',
  'analysis',
  'trends',
  'devices',
  'settings',
  'caretakers',
  'clinic',
  'analytics',
  'recordings',
  'history',
  'alerts',
  'reports',
];

const VALID_TABS: MainNavTab[] = [
  'overview',
  'screening',
  'monitoring',
  'analysis',
  'trends',
  'devices',
  'settings',
  'caretakers',
  'clinic',
  'analytics',
  'recordings',
  'alerts',
  'evidence',
  'reports',
  'live',
  'history',
];

const PUBLIC_ROUTE_PATHS: PublicRoutePath[] = [
  '/',
  '/about',
  '/products',
  '/products/cardiosense-ecg',
  '/features',
  '/how-it-works',
  '/technology',
  '/docs',
  '/support',
  '/contact',
  '/login',
  '/register',
];

function getInitialPublicPath(): PublicRoutePath | null {
  if (typeof window === 'undefined') return '/';
  const params = new URLSearchParams(window.location.search);
  if (params.has('tab')) return null;
  const pathname = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
  if ((PUBLIC_ROUTE_PATHS as string[]).includes(pathname)) {
    return pathname as PublicRoutePath;
  }
  return null;
}

function getInitialTabFromUrl(): MainNavTab {
  if (typeof window === 'undefined') return 'overview';
  const tabParam = new URLSearchParams(window.location.search).get('tab');
  if (tabParam && (VALID_TABS as string[]).includes(tabParam)) {
    return tabParam as MainNavTab;
  }
  return 'overview';
}

export function App() {
  const [publicPath, setPublicPath] = useState<PublicRoutePath | null>(getInitialPublicPath);
  const [currentTab, setCurrentTab] = useState<MainNavTab>(getInitialTabFromUrl);
  const [pwaState, setPwaState] = useState<PWAState>(() => pwaService.getState());
  const [theme, setTheme] = useState<ThemeMode>(() => themeService.getTheme());
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState<boolean>(false);
  const [verifiedCaretakersCount, setVerifiedCaretakersCount] = useState<number>(0);
  const [totalCaretakersCount, setTotalCaretakersCount] = useState<number>(0);

  useEffect(() => {
    const unsubPwa = pwaService.subscribe(setPwaState);
    const unsubTheme = themeService.subscribe(setTheme);
    const handlePop = () => {
      setPublicPath(getInitialPublicPath());
      setCurrentTab(getInitialTabFromUrl());
    };
    window.addEventListener('popstate', handlePop);
    return () => {
      unsubPwa();
      unsubTheme();
      window.removeEventListener('popstate', handlePop);
    };
  }, []);
  const [recordings, setRecordings] = useState<RecordingMetadata[]>([]);
  const [selectedRecordingId, setSelectedRecordingId] = useState<string>('');
  const [analysis, setAnalysis] = useState<CompleteAnalysisResult | null>(null);
  const [isLoadingAnalysis, setIsLoadingAnalysis] = useState<boolean>(false);

  // Firebase Auth State (Google Sign-In)
  const [authState, setAuthState] = useState<FirebaseAuthState>(() => firebaseAuth.getState());
  const [authRequired, setAuthRequired] = useState<boolean>(true);
  const [projectMismatchWarning, setProjectMismatchWarning] = useState<string | null>(null);

  // Hardware & Cloud Sync State (never fakes CONNECTED)
  const [deviceId, setDeviceId] = useState<string>(
    import.meta.env.VITE_DEFAULT_DEVICE_ID || 'esp32c3-patch-01'
  );
  const [connectionStatus, setConnectionStatus] = useState<string>('DISCONNECTED');
  const [dataSource, setDataSource] = useState<DataSourceType>('DISCONNECTED');
  const [hardwareStatus, setHardwareStatus] = useState<HardwareDeviceStatus | null>(null);
  const [firebaseStatus, setFirebaseStatus] = useState<FirebaseSyncStatus | null>(null);
  const [activeFallEvent, setActiveFallEvent] = useState<FallEvent | null>(null);

  // Demo mode strictly gated by backend config (disabled in production)
  const [enableDemoMode, setEnableDemoMode] = useState<boolean>(false);
  const [streamMode, setStreamMode] = useState<'live' | 'demo'>('live');
  const [selectedScenario, setSelectedScenario] = useState<string>('rec_normal_01');

  const [isDeviceModalOpen, setIsDeviceModalOpen] = useState<boolean>(false);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState<boolean>(false);

  const isAuthenticatedOrBypassed = !authRequired || Boolean(authState.user);

  useEffect(() => {
    return firebaseAuth.subscribe(setAuthState);
  }, []);

  const loadRecordings = useCallback(async () => {
    if (!isAuthenticatedOrBypassed) return;
    try {
      const data = await api.getRecordings();
      setRecordings(data);
      if (data.length > 0 && (!selectedRecordingId || !data.some((r) => r.id === selectedRecordingId))) {
        setSelectedRecordingId(data[0].id);
      } else if (data.length === 0) {
        setSelectedRecordingId('');
        setAnalysis(null);
      }
    } catch (err) {
      console.error('Failed to load recordings', err);
    }
  }, [selectedRecordingId, isAuthenticatedOrBypassed]);

  const loadAnalysis = async (recId: string) => {
    if (!recId || !isAuthenticatedOrBypassed) {
      setAnalysis(null);
      setIsLoadingAnalysis(false);
      return;
    }
    try {
      setIsLoadingAnalysis(true);
      const data = await api.getAnalysis(recId);
      setAnalysis(data);
    } catch (err) {
      console.error(`Failed to load analysis for ${recId}`, err);
    } finally {
      setIsLoadingAnalysis(false);
    }
  };

  const refreshHardwareAndCloudStatus = useCallback(async () => {
    if (!isAuthenticatedOrBypassed) return;
    try {
      const [hw, fb, ctRes] = await Promise.all([
        api.getHardwareStatus(deviceId),
        api.getFirebaseStatus(),
        api.getCaretakers().catch(() => null),
      ]);
      setHardwareStatus(hw);
      setFirebaseStatus(fb);
      if (ctRes) {
        setTotalCaretakersCount(ctRes.caretakers.length);
        setVerifiedCaretakersCount(
          ctRes.caretakers.filter((c) => c.verification_status === 'VERIFIED').length
        );
      }
      if (streamMode !== 'demo') {
        setConnectionStatus(hw.connection_status);
        setDataSource(hw.data_source);
      }
      if (hw.active_fall_event) {
        setActiveFallEvent(hw.active_fall_event);
      }
    } catch {
      // Backend offline or unauthenticated
    }
  }, [deviceId, streamMode, isAuthenticatedOrBypassed]);

  useEffect(() => {
    api
      .getSystemConfig()
      .then((cfg) => {
        setEnableDemoMode(cfg.enable_demo_mode);
        setAuthRequired(cfg.auth_required);
        setProjectMismatchWarning(cfg.project_id_mismatch_warning || null);
        if (cfg.default_device_id && !import.meta.env.VITE_DEFAULT_DEVICE_ID) {
          setDeviceId(cfg.default_device_id);
        }
      })
      .catch(() => {});
  }, []);

  // Sync Firebase UID profile, claim device, and hydrate records when user authenticates
  useEffect(() => {
    if (!isAuthenticatedOrBypassed) {
      setRecordings([]);
      setAnalysis(null);
      setHardwareStatus(null);
      setConnectionStatus('DISCONNECTED');
      setDataSource('DISCONNECTED');
      return;
    }

    const syncSession = async () => {
      try {
        await api.getAuthProfile();
        await api.claimDevice(deviceId).catch(() => {});
      } catch {
        // Ignore if local bench mode or offline
      }
      await loadRecordings();
      await refreshHardwareAndCloudStatus();
    };
    syncSession();
  }, [authState.user?.uid, authRequired, deviceId]);

  useEffect(() => {
    if (!isAuthenticatedOrBypassed) return;
    const interval = window.setInterval(() => {
      refreshHardwareAndCloudStatus();
    }, 3000);
    return () => clearInterval(interval);
  }, [refreshHardwareAndCloudStatus, isAuthenticatedOrBypassed]);

  // Automatic Firebase offline buffer flush when browser comes back online
  useEffect(() => {
    const handleOnline = () => {
      if (!isAuthenticatedOrBypassed) return;
      api
        .syncFirebaseNow()
        .then(() => {
          refreshHardwareAndCloudStatus();
          loadRecordings();
        })
        .catch(() => {});
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [refreshHardwareAndCloudStatus, loadRecordings, isAuthenticatedOrBypassed]);

  useEffect(() => {
    if (selectedRecordingId && isAuthenticatedOrBypassed) {
      loadAnalysis(selectedRecordingId);
    }
  }, [selectedRecordingId, isAuthenticatedOrBypassed]);

  const handleSelectRecording = (id: string) => {
    setSelectedRecordingId(id);
  };

  const handleUploadSuccess = (result: CompleteAnalysisResult) => {
    loadRecordings();
    setSelectedRecordingId(result.recording_id);
    setAnalysis(result);
    setCurrentTab('recordings');
  };

  const handleSessionSaved = (result: CompleteAnalysisResult) => {
    loadRecordings();
    setSelectedRecordingId(result.recording_id);
    setAnalysis(result);
  };

  const handleReRunAnalysis = async () => {
    if (!selectedRecordingId) return;
    try {
      setIsLoadingAnalysis(true);
      const res = await api.triggerAnalysis(selectedRecordingId);
      setAnalysis(res);
    } catch (err) {
      console.error('Failed to re-run analysis', err);
    } finally {
      setIsLoadingAnalysis(false);
    }
  };

  const handleSignIn = async () => {
    await firebaseAuth.signInWithGoogle();
  };

  const handleSignOut = async () => {
    await firebaseAuth.logout();
    setCurrentTab('overview');
  };

  const isRouteBlockedByAuth = PROTECTED_TABS.includes(currentTab) && !isAuthenticatedOrBypassed;

  const navigatePublicPath = useCallback((path: PublicRoutePath) => {
    setPublicPath(path);
    if (typeof window !== 'undefined' && window.location.pathname !== path) {
      window.history.pushState({}, '', path);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const enterDashboard = useCallback(() => {
    setPublicPath(null);
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', '/dashboard');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  if (publicPath !== null && !((publicPath === '/login' || publicPath === '/register') && authState.user)) {
    return (
      <PublicSitePages
        routePath={publicPath}
        onNavigatePath={navigatePublicPath}
        onEnterDashboard={enterDashboard}
        user={authState.user}
        theme={theme}
        onToggleTheme={themeService.toggleTheme}
      />
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-navy flex flex-col font-sans antialiased text-left">
      <TopNav
        currentTab={currentTab}
        onSelectTab={setCurrentTab}
        connectionStatus={connectionStatus}
        dataSource={dataSource}
        firebaseSyncState={firebaseStatus?.sync_state}
        deviceId={deviceId}
        authUser={authState.user}
        authConfigured={authState.configured}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
        onOpenDeviceModal={() => setIsDeviceModalOpen(true)}
        onOpenUpload={() => setIsUploadModalOpen(true)}
        canInstallApp={pwaState.canInstallPrompt && !pwaState.isStandalone}
        onInstallApp={() => {
          void pwaService.promptInstall();
        }}
        onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
        onOpenPublicSite={() => navigatePublicPath('/')}
        theme={theme}
        onToggleTheme={themeService.toggleTheme}
      />

      <PWABanner pwaState={pwaState} />

      <div className="flex-1 w-full flex min-w-0">
        <Sidebar
          currentTab={currentTab}
          onSelectTab={setCurrentTab}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          mobileOpen={mobileSidebarOpen}
          onCloseMobile={() => setMobileSidebarOpen(false)}
          connectionStatus={connectionStatus}
          verifiedCaretakersCount={verifiedCaretakersCount}
          totalCaretakersCount={totalCaretakersCount}
          theme={theme}
          onToggleTheme={themeService.toggleTheme}
          onOpenDeviceModal={() => setIsDeviceModalOpen(true)}
          onOpenPublicSite={() => navigatePublicPath('/')}
        />

        <main className="flex-1 w-full min-w-0 overflow-x-hidden pb-20 lg:pb-8">
        {currentTab === 'overview' && (
          <LandingPage
            onNavigate={setCurrentTab}
            onOpenUpload={() => setIsUploadModalOpen(true)}
            onOpenDeviceModal={() => setIsDeviceModalOpen(true)}
            hardwareStatus={hardwareStatus}
            firebaseStatus={firebaseStatus}
          />
        )}

        {currentTab === 'evidence' && <EvidenceCenterPage />}

        {isRouteBlockedByAuth ? (
          authState.loading ? (
            <div className="w-full py-20 text-center">
              <div className="w-8 h-8 border-2 border-teal border-t-transparent rounded-full animate-spin mx-auto mb-3" />
              <p className="text-xs text-navy-secondary">Verifying Firebase Authentication session...</p>
            </div>
          ) : (
            <AuthGateCard
              authState={authState}
              projectIdMismatchWarning={projectMismatchWarning}
            />
          )
        ) : (
          <>
            {(currentTab === 'monitoring' || currentTab === 'live') && (
              <LiveMonitoringPage
                deviceId={deviceId}
                connectionStatus={connectionStatus}
                onSetConnectionStatus={setConnectionStatus}
                dataSource={dataSource}
                onSetDataSource={setDataSource}
                hardwareStatus={hardwareStatus}
                firebaseStatus={firebaseStatus}
                enableDemoMode={enableDemoMode}
                streamMode={streamMode}
                selectedScenario={selectedScenario}
                onNavigate={setCurrentTab}
                onOpenDeviceModal={() => setIsDeviceModalOpen(true)}
                onFallEventUpdate={setActiveFallEvent}
                onSessionSaved={handleSessionSaved}
              />
            )}

            {currentTab === 'analysis' && (
              <HistoryPage
                recordings={recordings}
                selectedRecordingId={selectedRecordingId}
                onSelectRecording={handleSelectRecording}
                analysis={analysis}
                isLoadingAnalysis={isLoadingAnalysis}
                onOpenUpload={() => setIsUploadModalOpen(true)}
                onRefreshRecordings={loadRecordings}
                onReRunAnalysis={handleReRunAnalysis}
                onNavigate={setCurrentTab}
                defaultView="inspector"
              />
            )}

            {currentTab === 'screening' && (
              <ScreeningPage
                deviceId={deviceId}
                hardwareStatus={hardwareStatus}
                recordings={recordings}
                onNavigate={setCurrentTab}
                onOpenDeviceModal={() => setIsDeviceModalOpen(true)}
                onRefreshRecordings={loadRecordings}
              />
            )}

            {currentTab === 'trends' && <HealthTrendsPage onNavigate={setCurrentTab} />}

            {currentTab === 'devices' && (
              <DevicesPage
                activeDeviceId={deviceId}
                onSelectActiveDevice={setDeviceId}
              />
            )}

            {currentTab === 'settings' && (
              <SettingsPage
                theme={theme}
                onChangeTheme={(next) => {
                  if (theme !== next) themeService.toggleTheme();
                }}
              />
            )}

            {currentTab === 'clinic' && <ClinicDashboardPage onNavigate={setCurrentTab} />}

            {currentTab === 'caretakers' && (
              <CaretakersPage deviceId={deviceId} />
            )}

            {currentTab === 'analytics' && (
              <AnalyticsPage
                analysis={analysis}
                isLoading={isLoadingAnalysis}
                onNavigate={setCurrentTab}
              />
            )}

            {(currentTab === 'recordings' || currentTab === 'history') && (
              <HistoryPage
                recordings={recordings}
                selectedRecordingId={selectedRecordingId}
                onSelectRecording={handleSelectRecording}
                analysis={analysis}
                isLoadingAnalysis={isLoadingAnalysis}
                onOpenUpload={() => setIsUploadModalOpen(true)}
                onRefreshRecordings={loadRecordings}
                onReRunAnalysis={handleReRunAnalysis}
                onNavigate={setCurrentTab}
                defaultView="table"
              />
            )}

            {currentTab === 'alerts' && (
              <AlertsPage
                onNavigate={setCurrentTab}
                onSelectRecording={handleSelectRecording}
                deviceId={deviceId}
              />
            )}

            {currentTab === 'reports' && (
              <ReportsPage
                analysis={analysis}
                isLoading={isLoadingAnalysis}
                recordings={recordings}
                selectedRecordingId={selectedRecordingId}
                onSelectRecording={handleSelectRecording}
              />
            )}
          </>
        )}
        </main>
      </div>

      <DeviceModal
        isOpen={isDeviceModalOpen}
        onClose={() => setIsDeviceModalOpen(false)}
        deviceId={deviceId}
        onChangeDeviceId={setDeviceId}
        connectionStatus={connectionStatus}
        hardwareStatus={hardwareStatus}
        firebaseStatus={firebaseStatus}
        enableDemoMode={enableDemoMode}
        streamMode={streamMode}
        onChangeStreamMode={setStreamMode}
        selectedScenario={selectedScenario}
        onSelectScenario={setSelectedScenario}
        onRefreshStatus={refreshHardwareAndCloudStatus}
      />

      <UploadModal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        onUploadSuccess={handleUploadSuccess}
        enableDemoMode={enableDemoMode}
      />

      <FallAlertModal
        fallEvent={activeFallEvent}
        onUpdated={(updated) => setActiveFallEvent(updated)}
        onViewCaretakers={() => setCurrentTab('caretakers')}
      />
    </div>
  );
}

export default App;
