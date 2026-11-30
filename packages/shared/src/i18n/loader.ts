import {
  enMessages,
  hiMessages,
  knMessages,
  mlMessages,
  taMessages,
  teMessages
} from './locales.js';
import {
  LOCALE_METADATA,
  SUPPORTED_LOCALES,
  type Phase2TranslationKeys,
  type SupportedLocale,
  type TranslationKey
} from './types.js';

export const LOCALE_BUNDLES: Record<SupportedLocale, Phase2TranslationKeys> = {
  ta: taMessages,
  en: enMessages,
  hi: hiMessages,
  te: teMessages,
  ml: mlMessages,
  kn: knMessages
};

export function normalizeLocale(input: string | null | undefined, fallback: SupportedLocale = 'ta'): SupportedLocale {
  if (!input) return fallback;
  const base = input.toLowerCase().split(/[-_]/)[0];
  return (SUPPORTED_LOCALES as readonly string[]).includes(base ?? '')
    ? (base as SupportedLocale)
    : fallback;
}

export function translate(locale: SupportedLocale, key: TranslationKey): string {
  return LOCALE_BUNDLES[locale]?.[key] ?? LOCALE_BUNDLES.en[key] ?? key;
}

export function auditLocaleCompleteness(): { locale: SupportedLocale; missingKeys: TranslationKey[] }[] {
  const referenceKeys = Object.keys(enMessages) as TranslationKey[];
  return SUPPORTED_LOCALES.map((locale) => {
    const bundle = LOCALE_BUNDLES[locale];
    const missingKeys = referenceKeys.filter(
      (k) => typeof bundle[k] !== 'string' || bundle[k].trim().length === 0
    );
    return { locale, missingKeys };
  });
}

export { LOCALE_METADATA, SUPPORTED_LOCALES };
export type { Phase2TranslationKeys, SupportedLocale, TranslationKey };
