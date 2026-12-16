import React from 'react';

interface FieldInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
}

export const FieldInput: React.FC<FieldInputProps> = ({ label, hint, id, className = '', ...rest }) => {
  const inputId = id || `field-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  return (
    <div>
      <label htmlFor={inputId} className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
        {label}
      </label>
      <input
        id={inputId}
        className={`mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white ${className}`}
        {...rest}
      />
      {hint && <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
};
