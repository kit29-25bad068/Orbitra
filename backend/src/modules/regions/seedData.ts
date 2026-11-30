export interface GeoLicenseVerificationResult {
  licenseType: string;
  isProductionApproved: boolean;
  reason: string;
}

const APPROVED_OPEN_LICENSES = new Set(['ODBL', 'CC-BY-4.0', 'GODL-INDIA', 'PUBLIC_DOMAIN']);

/**
 * Constraint E / RSK-INT-05 Guardrail:
 * Operational GIS datasets MUST pass explicit license & source verification before production seeding.
 */
export function validateGeoSeedLicense(licenseType: string): GeoLicenseVerificationResult {
  const normalized = licenseType.trim().toUpperCase();
  if (APPROVED_OPEN_LICENSES.has(normalized)) {
    return {
      licenseType,
      isProductionApproved: true,
      reason: 'License verified in approved open-data registry.'
    };
  }
  return {
    licenseType,
    isProductionApproved: false,
    reason: 'DEV_PLACEHOLDER_ONLY: Tamil Nadu GIS GeoJSON licensing unverified (Constraint E / RSK-INT-05).'
  };
}

export const DEV_PLACEHOLDER_TN_SEED = {
  region: {
    id: '11111111-1111-4111-8111-111111111101',
    code: 'TN',
    nameEn: 'Tamil Nadu',
    nameTranslations: {
      en: 'Tamil Nadu',
      ta: 'தமிழ்நாடு',
      hi: 'तमिलनाडु',
      te: 'తమిళనాడు',
      ml: 'തമിഴ്നാട്',
      kn: 'ತಮಿಳುನಾಡು'
    }
  },
  district: {
    id: '22222222-2222-4222-8222-222222222101',
    code: 'TN-CHN-DEMO',
    nameEn: 'Chennai (Demo District)',
    nameTranslations: {
      en: 'Chennai (Demo District)',
      ta: 'சென்னை (மாதிரி மாவட்டம்)',
      hi: 'चेन्नई (डेमो जिला)',
      te: 'చెన్నై (డెమో జిల్లా)',
      ml: 'ചെന്നൈ (ഡെമോ ജില്ല)',
      kn: 'ಚೆನ್ನೈ (ಡೆಮೋ ಜಿಲ್ಲೆ)'
    }
  },
  localities: [
    {
      id: '33333333-3333-4333-8333-333333333101',
      code: 'TN-CHN-ADYAR',
      nameEn: 'Adyar',
      nameTranslations: { en: 'Adyar', ta: 'அடையாறு' }
    },
    {
      id: '33333333-3333-4333-8333-333333333102',
      code: 'TN-CHN-MYL',
      nameEn: 'Mylapore',
      nameTranslations: { en: 'Mylapore', ta: 'மயிலாப்பூர்' }
    },
    {
      id: '33333333-3333-4333-8333-333333333103',
      code: 'TN-CHN-TND',
      nameEn: 'Tondiarpet',
      nameTranslations: { en: 'Tondiarpet', ta: 'தண்டையார்பேட்டை' }
    }
  ],
  demoBoundary: {
    wktPolygon: 'POLYGON((80.18 12.95, 80.32 12.95, 80.32 13.15, 80.18 13.15, 80.18 12.95))',
    sourceName: 'ORBITRA_SYNTHETIC_BBOX_DEV_ONLY',
    licenseType: 'PENDING_LICENSING_DO_NOT_USE_PROD'
  }
} as const;
