import React from 'react';
import { LOCALE_METADATA, SUPPORTED_LOCALES, useI18n } from '../i18n/I18nProvider.js';
import type { SupportedLocale } from '@orbitra/shared';

export function LanguageSwitcher() {
  const { locale, setLocale, t } = useI18n();

  return (
    <div className="flex items-center gap-2">
      <label htmlFor="orbitra-language-select" className="text-xs font-semibold text-[#77798B]">
        {t('nav.languageLabel')}
      </label>
      <select
        id="orbitra-language-select"
        aria-label={t('nav.languageLabel')}
        value={locale}
        onChange={(e) => setLocale(e.target.value as SupportedLocale)}
        className="min-h-[40px] rounded-xl border border-[#EAE8F1] bg-[#F4F2FA] px-3 py-1.5 text-xs font-semibold text-[#25263A] hover:border-[#6257D9]/40 sm:text-sm"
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
