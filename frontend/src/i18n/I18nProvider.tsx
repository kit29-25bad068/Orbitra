import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  LOCALE_METADATA,
  SUPPORTED_LOCALES,
  normalizeLocale,
  translate,
  type SupportedLocale,
  type TranslationKey
} from '@orbitra/shared';

interface I18nContextValue {
  locale: SupportedLocale;
  setLocale: (next: SupportedLocale) => void;
  t: (key: TranslationKey) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export interface I18nProviderProps {
  initialLocale?: SupportedLocale;
  children: React.ReactNode;
}

export function I18nProvider({ initialLocale = 'ta', children }: I18nProviderProps) {
  const [locale, setLocale] = useState<SupportedLocale>(() => {
    const stored =
      typeof window !== 'undefined' ? window.localStorage.getItem('orbitra_locale') : null;
    return normalizeLocale(stored, initialLocale);
  });

  useEffect(() => {
    document.documentElement.lang = locale;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('orbitra_locale', locale);
    }
  }, [locale]);

  const value: I18nContextValue = {
    locale,
    setLocale,
    t: (key: TranslationKey) => translate(locale, key)
  };

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used inside I18nProvider');
  }
  return ctx;
}

export { LOCALE_METADATA, SUPPORTED_LOCALES };
