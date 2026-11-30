import React from 'react';

export interface AlertBannerProps {
  tone: 'info' | 'warning' | 'error';
  title: string;
  description: string;
}

const TONE_MAP: Record<AlertBannerProps['tone'], string> = {
  info: 'border-blue-400 bg-blue-50 text-blue-950',
  warning: 'border-amber-500 bg-amber-50 text-amber-950',
  error: 'border-red-500 bg-red-50 text-red-950'
};

export function AlertBanner({ tone, title, description }: AlertBannerProps) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'region'}
      aria-label={title}
      className={`rounded-lg border px-4 py-3 text-sm ${TONE_MAP[tone]}`}
    >
      <p className="font-bold">{title}</p>
      <p className="mt-1">{description}</p>
    </div>
  );
}
