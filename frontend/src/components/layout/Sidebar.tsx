import React from 'react';
import {
  Activity,
  BarChart3,
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FileBarChart2,
  FolderClock,
  Heart,
  Layers,
  Moon,
  Radio,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  Sun,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { MainNavTab } from './TopNav';
import { ThemeMode } from '../../services/themeService';

interface SidebarProps {
  currentTab: MainNavTab;
  onSelectTab: (tab: MainNavTab) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  connectionStatus: string;
  verifiedCaretakersCount: number;
  totalCaretakersCount: number;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onOpenDeviceModal?: () => void;
  onOpenPublicSite?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentTab,
  onSelectTab,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  connectionStatus,
  verifiedCaretakersCount,
  totalCaretakersCount,
  theme,
  onToggleTheme,
  onOpenDeviceModal,
  onOpenPublicSite,
}) => {
  const activeTab: MainNavTab =
    currentTab === 'live' ? 'monitoring' : currentTab === 'history' ? 'recordings' : currentTab;

  const isConnected = connectionStatus === 'CONNECTED' || connectionStatus === 'STREAMING';

  const sections: {
    label: string;
    items: {
      id: MainNavTab;
      title: string;
      icon: React.ReactNode;
      badge?: string;
      pulse?: boolean;
    }[];
  }[] = [
    {
      label: 'Clinical Monitor',
      items: [
        { id: 'overview', title: 'Overview', icon: <Activity className="w-4 h-4 shrink-0" /> },
        { id: 'screening', title: 'Screening', icon: <Stethoscope className="w-4 h-4 shrink-0" /> },
        {
          id: 'monitoring',
          title: 'Live Monitoring',
          icon: <Radio className="w-4 h-4 shrink-0" />,
          pulse: isConnected,
        },
        { id: 'analysis', title: 'AI Analysis', icon: <Layers className="w-4 h-4 shrink-0" /> },
      ],
    },
    {
      label: 'Emergency & Care',
      items: [
        {
          id: 'caretakers',
          title: 'Caretakers',
          icon: <Users className="w-4 h-4 shrink-0" />,
          badge:
            totalCaretakersCount > 0
              ? `${verifiedCaretakersCount}/${totalCaretakersCount}`
              : undefined,
        },
        { id: 'alerts', title: 'Alert Center', icon: <ShieldAlert className="w-4 h-4 shrink-0" /> },
      ],
    },
    {
      label: 'Devices & Account',
      items: [
        { id: 'devices', title: 'Devices & Wi-Fi', icon: <Cpu className="w-4 h-4 shrink-0" /> },
        { id: 'settings', title: 'Account Settings', icon: <Settings className="w-4 h-4 shrink-0" /> },
      ],
    },
    {
      label: 'Data & Clinic',
      items: [
        { id: 'trends', title: 'Health Trends', icon: <TrendingUp className="w-4 h-4 shrink-0" /> },
        { id: 'clinic', title: 'Clinic Dashboard', icon: <BookOpenCheck className="w-4 h-4 shrink-0" /> },
        { id: 'recordings', title: 'Patient History', icon: <FolderClock className="w-4 h-4 shrink-0" /> },
        { id: 'analytics', title: 'HRV Analytics', icon: <BarChart3 className="w-4 h-4 shrink-0" /> },
        { id: 'evidence', title: 'Model Evaluation', icon: <Cpu className="w-4 h-4 shrink-0" /> },
        { id: 'reports', title: 'Health Reports', icon: <FileBarChart2 className="w-4 h-4 shrink-0" /> },
      ],
    },
  ];

  const handleSelect = (tab: MainNavTab) => {
    onSelectTab(tab);
    onCloseMobile();
  };

  const renderSidebarBody = (isMobileDrawer: boolean) => {
    const isNarrow = collapsed && !isMobileDrawer;
    return (
      <div className="flex flex-col h-full bg-surface text-navy select-none">
        {/* Top brand / collapse header */}
        <div
          className={`h-14 border-b border-border flex items-center ${
            isNarrow ? 'justify-center px-2' : 'justify-between px-4'
          } shrink-0`}
        >
          {!isNarrow && (
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-teal-light border border-teal/25 flex items-center justify-center text-teal shrink-0">
                <Heart className="w-3.5 h-3.5 fill-teal text-teal" />
              </div>
              <div className="truncate">
                <span className="text-xs font-extrabold tracking-tight text-navy">Workspace</span>
                <span className="text-[10px] text-navy-secondary block leading-none">
                  CardioSense AI
                </span>
              </div>
            </div>
          )}

          {isMobileDrawer ? (
            <button
              type="button"
              onClick={onCloseMobile}
              className="p-1.5 rounded-lg text-navy-secondary hover:text-navy hover:bg-slate-100 cursor-pointer"
              aria-label="Close navigation menu"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="p-1.5 rounded-lg text-navy-secondary hover:text-navy hover:bg-slate-100 cursor-pointer"
              title={isNarrow ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={isNarrow ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {isNarrow ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
          )}
        </div>

        {/* Navigation sections */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5" aria-label="Sidebar Navigation">
          {sections.map((section) => (
            <div key={section.label} className="space-y-1">
              {!isNarrow && (
                <div className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-navy-muted mb-1.5">
                  {section.label}
                </div>
              )}
              {section.items.map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelect(item.id)}
                    title={isNarrow ? item.title : undefined}
                    className={`w-full flex items-center ${
                      isNarrow ? 'justify-center px-2' : 'justify-between px-3'
                    } py-2.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                      isActive
                        ? 'bg-action text-white shadow-card'
                        : 'text-navy-secondary hover:text-navy hover:bg-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className="relative">
                        {item.icon}
                        {item.pulse && (
                          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-surface animate-pulse" />
                        )}
                      </span>
                      {!isNarrow && <span className="truncate">{item.title}</span>}
                    </span>

                    {!isNarrow && item.badge && (
                      <span
                        className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-teal-light text-action border border-teal/20'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Bottom controls: Sensor quick access & Theme toggle */}
        <div className="p-2.5 border-t border-border space-y-2 shrink-0">
          {onOpenDeviceModal && !isNarrow && (
            <button
              type="button"
              onClick={() => {
                onOpenDeviceModal();
                onCloseMobile();
              }}
              className="w-full px-3 py-2 rounded-xl border border-border bg-canvas hover:border-teal/40 text-left flex items-center justify-between text-xs transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 font-semibold text-navy">
                <ShieldCheck
                  className={`w-3.5 h-3.5 ${isConnected ? 'text-status-success' : 'text-navy-muted'}`}
                />
                Sensor Link
              </span>
              <span
                className={`text-[10px] font-mono font-semibold ${
                  isConnected ? 'text-status-success' : 'text-navy-secondary'
                }`}
              >
                {isConnected ? 'LIVE' : 'Unavailable'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            className={`w-full flex items-center ${
              isNarrow ? 'justify-center px-2' : 'justify-between px-3'
            } py-2 rounded-xl border border-border bg-canvas hover:bg-slate-100 text-xs font-semibold text-navy transition-colors cursor-pointer`}
            title={theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'}
          >
            <span className="flex items-center gap-2">
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400 shrink-0" />
              ) : (
                <Moon className="w-4 h-4 text-action shrink-0" />
              )}
              {!isNarrow && <span>{theme === 'dark' ? 'Dark Theme' : 'Light Theme'}</span>}
            </span>
            {!isNarrow && (
              <span className="text-[10px] font-mono text-navy-muted uppercase">
                {theme === 'dark' ? 'ON' : 'LIGHT'}
              </span>
            )}
          </button>

          {onOpenPublicSite && !isNarrow && (
            <button
              type="button"
              onClick={() => {
                onOpenPublicSite();
                onCloseMobile();
              }}
              className="w-full px-3 py-1.5 rounded-xl border border-border bg-canvas hover:bg-slate-100 text-left text-[11px] font-semibold text-navy-secondary hover:text-navy transition-colors cursor-pointer"
            >
              Visit Public Website →
            </button>
          )}

          {!isNarrow && (
            <div className="px-2 pt-1 flex items-center gap-1.5 text-[10px] text-navy-muted">
              <BookOpenCheck className="w-3 h-3 text-teal shrink-0" />
              <span>Real sensor &amp; verified SOS</span>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop persistent left sidebar */}
      <aside
        className={`hidden lg:block shrink-0 border-r border-border bg-surface sticky top-16 h-[calc(100vh-4rem)] transition-all duration-200 no-print ${
          collapsed ? 'w-[70px]' : 'w-60'
        }`}
      >
        {renderSidebarBody(false)}
      </aside>

      {/* Mobile slide-over sidebar drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-[110] lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-navy/50 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] h-full border-r border-border shadow-elevated z-10">
            {renderSidebarBody(true)}
          </aside>
        </div>
      )}
    </>
  );
};
