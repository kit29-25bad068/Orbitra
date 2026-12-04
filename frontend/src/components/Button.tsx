import React from 'react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'darkSecondary';
}

const VARIANT_CLASSES: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'bg-blue-700 text-white hover:bg-blue-800 border-blue-800',
  secondary: 'bg-white text-slate-900 hover:bg-slate-100 border-slate-300',
  darkSecondary: 'bg-slate-800 text-white hover:bg-slate-700 border-slate-600',
  danger: 'bg-red-700 text-white hover:bg-red-800 border-red-800'
};

/**
 * Accessible Button adhering to WCAG 2.1 AA touch-target baseline (>= 44x44px).
 */
export function Button({
  variant = 'primary',
  className = '',
  type = 'button',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${VARIANT_CLASSES[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
