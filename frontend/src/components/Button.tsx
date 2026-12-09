import React from 'react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'darkSecondary';
}

const VARIANT_CLASSES: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'bg-[#6257D9] text-white hover:bg-[#5247C7] border-[#5247C7] shadow-sm',
  secondary: 'bg-white text-[#25263A] hover:bg-[#F4F2FA] border-[#EAE8F1]',
  darkSecondary: 'bg-[#25263A] text-white hover:bg-[#31334D] border-[#31334D]',
  danger: 'bg-[#D94B55] text-white hover:bg-[#C13A44] border-[#C13A44] shadow-sm'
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
