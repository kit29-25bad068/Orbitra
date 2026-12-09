import React from 'react';

export interface BarChartDatum {
  label: string;
  value: number;
  colorClass?: string;
}

export interface BarChartProps {
  title: string;
  data: BarChartDatum[];
  emptyMessage?: string;
  loading?: boolean;
}

export function BarChart({
  title,
  data,
  emptyMessage = 'No data available.',
  loading = false
}: BarChartProps) {
  const maxVal = Math.max(1, ...data.map((d) => d.value));

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <h3 className="text-sm font-bold text-slate-900">{title}</h3>
      {loading ? (
        <div className="mt-4 space-y-2.5" aria-busy="true">
          <div className="h-5 w-full animate-pulse rounded bg-slate-100" />
          <div className="h-5 w-4/5 animate-pulse rounded bg-slate-100" />
          <div className="h-5 w-3/5 animate-pulse rounded bg-slate-100" />
        </div>
      ) : data.length === 0 ? (
        <p className="mt-4 text-xs text-slate-500">{emptyMessage}</p>
      ) : (
        <div className="mt-4 space-y-3" role="img" aria-label={title}>
          {data.map((item) => {
            const pct = Math.round((item.value / maxVal) * 100);
            return (
              <div key={item.label} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">{item.label}</span>
                  <span className="font-bold text-slate-900">{item.value}</span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full transition-all ${item.colorClass ?? 'bg-blue-600'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export interface DonutChartDatum {
  label: string;
  value: number;
  color: string;
}

export interface DonutChartProps {
  title: string;
  data: DonutChartDatum[];
  emptyMessage?: string;
  loading?: boolean;
}

export function DonutChart({
  title,
  data,
  emptyMessage = 'No data available.',
  loading = false
}: DonutChartProps) {
  const total = data.reduce((sum, d) => sum + d.value, 0);
  const radius = 36;
  const circumference = 2 * Math.PI * radius;

  let cumulative = 0;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <h3 className="text-sm font-bold text-slate-900">{title}</h3>
      {loading ? (
        <div className="mt-4 flex items-center gap-4" aria-busy="true">
          <div className="h-24 w-24 animate-pulse rounded-full bg-slate-100" />
          <div className="flex-1 space-y-2">
            <div className="h-4 w-3/4 animate-pulse rounded bg-slate-100" />
            <div className="h-4 w-1/2 animate-pulse rounded bg-slate-100" />
          </div>
        </div>
      ) : total === 0 ? (
        <p className="mt-4 text-xs text-slate-500">{emptyMessage}</p>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-6">
          <svg
            width="96"
            height="96"
            viewBox="0 0 96 96"
            role="img"
            aria-label={title}
            className="shrink-0"
          >
            <circle
              cx="48"
              cy="48"
              r={radius}
              fill="transparent"
              stroke="#e2e8f0"
              strokeWidth="12"
            />
            {data.map((slice) => {
              const frac = slice.value / total;
              const dash = frac * circumference;
              const offset = -cumulative * circumference;
              cumulative += frac;
              return (
                <circle
                  key={slice.label}
                  cx="48"
                  cy="48"
                  r={radius}
                  fill="transparent"
                  stroke={slice.color}
                  strokeWidth="12"
                  strokeDasharray={`${dash} ${circumference}`}
                  strokeDashoffset={offset}
                  transform="rotate(-90 48 48)"
                />
              );
            })}
            <text
              x="48"
              y="52"
              textAnchor="middle"
              className="fill-slate-900 text-sm font-bold"
            >
              {total}
            </text>
          </svg>

          <ul className="min-w-[140px] flex-1 space-y-1.5 text-xs">
            {data.map((slice) => (
              <li key={slice.label} className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-slate-700">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: slice.color }}
                  />
                  {slice.label}
                </span>
                <span className="font-bold text-slate-900">{slice.value}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
