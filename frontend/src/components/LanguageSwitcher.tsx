import React from 'react';
import { LOCALE_METADATA, SUPPORTED_LOCALES, useI18n } from '../i18n/I18nProvider.js';
import type { SupportedLocale } from '@orbitra/shared';

export function LanguageSwitcher() {
  const { locale, setLocale, t } = useI18n();

  return (
    <div className="flex items-center gap-2">
      <label htmlFor="orbitra-language-select" className="text-sm font-semibold text-slate-100">
        {t('nav.languageLabel')}
      </label>
      <select
        id="orbitra-language-select"
        aria-label={t('nav.languageLabel')}
        value={locale}
        onChange={(e) => setLocale(e.target.value as SupportedLocale)}
        className="min-h-[44px] rounded-md border border-slate-600 bg-slate-800 px-3 py-1.5 text-sm font-medium text-white"
      >
        {SUPPORTED_LOCALES.map((code) => {
          const meta = LOCALE_METADATA[code];
          return (
            <option key={code} value={code}>
              {meta.nativeName} ({meta.englishName})
            </option>
          );
        })}
      </select>
    </div>
  );
}
