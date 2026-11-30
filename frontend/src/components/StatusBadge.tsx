import React from 'react';

export type StatusBadgeVariant =
  | 'SIMULATED'
  | 'LOCAL_ONLY'
  | 'SERVER_CONFIRMED'
  | 'OFFICIAL_ORIGINAL'
  | 'REVIEWED_SIMPLIFIED'
  | 'TRANSLATED'
  | 'OK'
  | 'DEGRADED'
  | 'DOWN';

const BADGE_STYLE: Record<StatusBadgeVariant, { classes: string; symbol: string }> = {
  SIMULATED: { classes: 'bg-purple-100 text-purple-900 border-purple-400', symbol: '!' },
  LOCAL_ONLY: { classes: 'bg-amber-100 text-amber-950 border-amber-500', symbol: '◷' },
  SERVER_CONFIRMED: { classes: 'bg-emerald-100 text-emerald-900 border-emerald-500', symbol: '✓' },
  OFFICIAL_ORIGINAL: { classes: 'bg-blue-100 text-blue-950 border-blue-400', symbol: '★' },
  REVIEWED_SIMPLIFIED: { classes: 'bg-teal-100 text-teal-950 border-teal-400', symbol: '✓' },
  TRANSLATED: { classes: 'bg-slate-100 text-slate-900 border-slate-400', symbol: '文' },
  OK: { classes: 'bg-emerald-100 text-emerald-900 border-emerald-500', symbol: '●' },
  DEGRADED: { classes: 'bg-amber-100 text-amber-950 border-amber-500', symbol: '▲' },
  DOWN: { classes: 'bg-red-100 text-red-900 border-red-500', symbol: '■' }
};

export interface StatusBadgeProps {
  variant: StatusBadgeVariant;
  label: string;
}

/**
 * Accessible high-contrast status/provenance badge (never conveys meaning by color alone).
 */
export function StatusBadge({ variant, label }: StatusBadgeProps) {
  const style = BADGE_STYLE[variant];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-bold tracking-wide ${style.classes}`}
      data-testid={`badge-${variant}`}
    >
      <span aria-hidden="true">{style.symbol}</span>
      <span>{label}</span>
    </span>
  );
}
