import React from 'react';

export interface DataCardProps {
  label: string;
  value: string | number;
  sublabel?: string;
  accent?: 'blue' | 'emerald' | 'amber' | 'rose' | 'indigo' | 'slate';
}

const ACCENT_BORDER: Record<NonNullable<DataCardProps['accent']>, string> = {
  blue: 'border-l-4 border-l-blue-600',
  emerald: 'border-l-4 border-l-emerald-600',
  amber: 'border-l-4 border-l-amber-500',
  rose: 'border-l-4 border-l-rose-600',
  indigo: 'border-l-4 border-l-indigo-600',
  slate: 'border-l-4 border-l-slate-600'
};

export function DataCard({ label, value, sublabel, accent = 'blue' }: DataCardProps) {
  return (
    <div
      className={`rounded-xl border border-slate-200 bg-white p-4 shadow-sm ${ACCENT_BORDER[accent]}`}
    >
      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-slate-900">{value}</p>
      {sublabel && <p className="mt-1 text-xs text-slate-600">{sublabel}</p>}
    </div>
  );
}
