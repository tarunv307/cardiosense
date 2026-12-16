import React from 'react';
import { ArrowRight, Bluetooth, Cpu, ShieldCheck, Wifi } from 'lucide-react';
import { ProductCatalogItem } from '../../types/ecg';

interface ProductCardProps {
  product: ProductCatalogItem;
  onSelect?: (product: ProductCatalogItem) => void;
  actionLabel?: string;
}

export const ProductCard: React.FC<ProductCardProps> = ({
  product,
  onSelect,
  actionLabel = 'View Architecture',
}) => {
  const isProd = product.status === 'PRODUCTION_HARDWARE';

  return (
    <article className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition-shadow hover:shadow-md dark:border-slate-800 dark:bg-slate-900">
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
            <Cpu className="h-3.5 w-3.5" />
            {product.mcu}
          </span>
          <span
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
              isProd
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
            }`}
          >
            {isProd ? 'Hardware Ready' : 'Platform Roadmap'}
          </span>
        </div>

        <h3 className="text-lg font-bold text-slate-900 dark:text-white">{product.name}</h3>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">{product.tagline}</p>

        <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
          <div>
            <span className="font-semibold text-slate-800 dark:text-slate-200">Sensors:</span>{' '}
            {product.sensors.join(' • ')}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-800 dark:text-slate-200">Connectivity:</span>
            {product.connectivity.map((c) => (
              <span
                key={c}
                className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                {c.toLowerCase().includes('ble') ? (
                  <Bluetooth className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                ) : (
                  <Wifi className="h-3 w-3 text-sky-600 dark:text-sky-400" />
                )}
                {c}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4 dark:border-slate-800">
        <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
          <ShieldCheck className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
          <span>FW {product.latest_firmware_version}</span>
        </div>
        {onSelect && (
          <button
            type="button"
            onClick={() => onSelect(product)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1542A1] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-blue-800"
          >
            {actionLabel}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </article>
  );
};
