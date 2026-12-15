import React, { useState } from 'react';
import { Download, RefreshCw, Share, WifiOff, X } from 'lucide-react';
import { PWAState, pwaService } from '../../services/pwaService';

interface PWABannerProps {
  pwaState: PWAState;
}

export const PWABanner: React.FC<PWABannerProps> = ({ pwaState }) => {
  const [dismissedInstall, setDismissedInstall] = useState<boolean>(() => {
    try {
      return localStorage.getItem('cardiosense_pwa_install_dismissed') === '1';
    } catch {
      return false;
    }
  });

  const handleDismissInstall = () => {
    setDismissedInstall(true);
    try {
      localStorage.setItem('cardiosense_pwa_install_dismissed', '1');
    } catch {
      // Ignore storage errors
    }
  };

  return (
    <div className="no-print space-y-2">
      {/* 1. Offline Status Banner */}
      {!pwaState.isOnline && (
        <div className="bg-status-warning-bg border-b border-status-warning/30 px-4 py-2.5 text-xs text-status-warning">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>
                Offline Mode — Network connection unavailable. Firebase cloud sync is paused and remote telemetry is Unavailable.
              </span>
            </div>
            <span className="font-mono text-[11px] opacity-90">Cached UI Shell Active</span>
          </div>
        </div>
      )}

      {/* 2. Service Worker Update Available Banner */}
      {pwaState.updateAvailable && (
        <div className="bg-teal-light border-b border-teal/30 px-4 py-2.5 text-xs text-navy">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-semibold">
              <RefreshCw className="w-4 h-4 text-action shrink-0" />
              <span>A new version of CardioSense is ready.</span>
            </div>
            <button
              type="button"
              onClick={() => pwaService.applyUpdate()}
              className="px-3 py-1 rounded-lg bg-action hover:bg-action-hover text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              Update Now
            </button>
          </div>
        </div>
      )}

      {/* 3. Android / Desktop Install Prompt or iOS Add-to-Home-Screen Tip */}
      {!pwaState.isStandalone && !dismissedInstall && (pwaState.canInstallPrompt || pwaState.isIOSSafari) && (
        <div className="bg-surface border-b border-border px-4 py-2 text-xs text-navy">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
            {pwaState.canInstallPrompt ? (
              <>
                <div className="flex items-center gap-2">
                  <Download className="w-4 h-4 text-action shrink-0" />
                  <span>
                    <strong>Install CardioSense App:</strong> Add to your device for standalone launch and faster access.
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => pwaService.promptInstall()}
                    className="px-3 py-1 rounded-lg bg-action hover:bg-action-hover text-white font-semibold transition-colors cursor-pointer"
                  >
                    Install App
                  </button>
                  <button
                    type="button"
                    onClick={handleDismissInstall}
                    className="p-1 rounded-lg text-navy-secondary hover:bg-slate-100"
                    aria-label="Dismiss install banner"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 text-[11px] sm:text-xs">
                  <Share className="w-4 h-4 text-action shrink-0" />
                  <span>
                    <strong>Add to Home Screen (iOS Safari):</strong> Tap <strong>Share</strong> then{' '}
                    <strong>Add to Home Screen</strong>. Note: iOS Safari uses Wi-Fi/Firebase Cloud Sync (Web Bluetooth BLE is unsupported on iOS Safari).
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleDismissInstall}
                  className="p-1 rounded-lg text-navy-secondary hover:bg-slate-100 shrink-0"
                  aria-label="Dismiss iOS install tip"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
