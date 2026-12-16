import React from 'react';
import { Bluetooth, Cloud, Database, Wifi, WifiOff } from 'lucide-react';

export type TelemetrySourceKind =
  | 'BLE Live'
  | 'Wi-Fi Cloud Sync'
  | 'Historical Data'
  | 'Offline Data'
  | 'Demo / Simulated Data'
  | 'Disconnected / Unavailable';

export const DataSourceBadge: React.FC<{ source: TelemetrySourceKind }> = ({ source }) => {
  const styles: Record<TelemetrySourceKind, { cls: string; icon: React.ReactNode }> = {
    'BLE Live': {
      cls: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-900',
      icon: <Bluetooth className="h-3.5 w-3.5" />,
    },
    'Wi-Fi Cloud Sync': {
      cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900',
      icon: <Wifi className="h-3.5 w-3.5" />,
    },
    'Historical Data': {
      cls: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-900',
      icon: <Database className="h-3.5 w-3.5" />,
    },
    'Offline Data': {
      cls: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900',
      icon: <Cloud className="h-3.5 w-3.5" />,
    },
    'Demo / Simulated Data': {
      cls: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-900',
      icon: <Database className="h-3.5 w-3.5" />,
    },
    'Disconnected / Unavailable': {
      cls: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
      icon: <WifiOff className="h-3.5 w-3.5" />,
    },
  };

  const entry = styles[source] || styles['Disconnected / Unavailable'];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${entry.cls}`}
    >
      {entry.icon}
      {source}
    </span>
  );
};
