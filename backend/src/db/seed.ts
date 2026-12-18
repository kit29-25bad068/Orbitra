import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_DEFINITIONS,
  PRIMARY_ROLES,
  SUPPORTED_LOCALES
} from '@orbitra/shared';
import {
  DEV_PLACEHOLDER_TN_SEED,
  TAMIL_NADU_ALL_DISTRICTS_SEED,
  validateGeoSeedLicense
} from '../modules/regions/index.js';
import type { SqlExecutorClient } from './migrate.js';

const ROLE_DESCRIPTIONS: Record<(typeof PRIMARY_ROLES)[number], string> = {
  CITIZEN: 'Guest emergency information, distress intake & tracking (no account registration in MVP per DEC-04)',
  VOLUNTEER: 'Self-registered community responder gated on VERIFIED lifecycle state (DEC-10)',
  COORDINATOR: 'Region-scoped emergency command lead (DEC-05, DEC-06)',
  FIELD_RESPONDER: 'Assignment-scoped field response personnel',
  ADMINISTRATOR: 'Platform configuration, staff/role provisioning, region/language governance, and audit oversight'
};

export async function seedRbacAndPlatformConfig(client: SqlExecutorClient): Promise<{
  rolesSeeded: number;
  permissionsSeeded: number;
  configsSeeded: number;
}> {
  await client.query('BEGIN');
  try {
    for (const roleCode of PRIMARY_ROLES) {
      await client.query(
        `INSERT INTO roles (code, description)
         VALUES ($1::primary_role_code, $2)
         ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description`,
        [roleCode, ROLE_DESCRIPTIONS[roleCode]]
      );
    }

    for (const perm of PERMISSION_DEFINITIONS) {
      await client.query(
        `INSERT INTO permissions (code, module, description)
         VALUES ($1, $2, $3)
         ON CONFLICT (code) DO UPDATE SET module = EXCLUDED.module, description = EXCLUDED.description`,
        [perm.code, perm.module, perm.description]
      );
    }

    for (const roleCode of PRIMARY_ROLES) {
      const codes = DEFAULT_ROLE_PERMISSIONS[roleCode];
      for (const permCode of codes) {
        await client.query(
          `INSERT INTO role_permissions (role_id, permission_id)
           SELECT r.id, p.id FROM roles r, permissions p
           WHERE r.code = $1::primary_role_code AND p.code = $2
           ON CONFLICT (role_id, permission_id) DO NOTHING`,
          [roleCode, permCode]
        );
      }
    }

    const defaultConfigs: Array<[string, unknown, string]> = [
      ['AI_ENABLED', false, 'BOOLEAN'],
      ['SMS_ENABLED', false, 'BOOLEAN'],
      ['SHELTER_STALE_HOURS', 6, 'INTEGER'],
      ['PII_RETENTION_DAYS', 90, 'INTEGER'],
      ['UNLINKED_ABANDONED_DAYS', 180, 'INTEGER'],
      ['IDEMPOTENCY_TTL_HOURS', 48, 'INTEGER'],
      ['SSE_RETENTION_HOURS', 24, 'INTEGER'],
      ['SUPPORTED_LANGUAGES', [...SUPPORTED_LOCALES], 'JSON']
    ];

    for (const [key, val, valueType] of defaultConfigs) {
      await client.query(
        `INSERT INTO system_configurations (config_key, config_value_json, value_type, is_sensitive, updated_by)
         VALUES ($1, $2::jsonb, $3::system_config_value_type, FALSE, NULL)
         ON CONFLICT (config_key) DO NOTHING`,
        [key, JSON.stringify(val), valueType]
      );
    }

    await client.query('COMMIT');
    return {
      rolesSeeded: PRIMARY_ROLES.length,
      permissionsSeeded: PERMISSION_DEFINITIONS.length,
      configsSeeded: defaultConfigs.length
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

/**
 * Idempotent Tamil Nadu demo region seed (Phase 2 Task #7).
 * IMPORTANT (Constraint E / RSK-INT-05):
 * Boundary polygon is an explicit synthetic dev placeholder (`PENDING_LICENSING_DO_NOT_USE_PROD`).
 * Real government/OSM GIS boundary datasets require license verification before operational use.
 */
export async function seedTamilNaduDemoGeography(
  client: SqlExecutorClient,
  opts?: { skipSyntheticBoundary?: boolean }
): Promise<{
  regionCode: string;
  districtCode: string;
  districtCount: number;
  localityCount: number;
  boundaryLicenseVerified: boolean;
}> {
  const { region, district, demoBoundary } = DEV_PLACEHOLDER_TN_SEED;
  const licenseCheck = validateGeoSeedLicense(demoBoundary.licenseType);

  await client.query('BEGIN');
  try {
    await client.query(
      `INSERT INTO regions (id, code, name_en, name_translations, is_active)
       VALUES ($1, $2, $3, $4::jsonb, TRUE)
       ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en, name_translations = EXCLUDED.name_translations`,
      [region.id, region.code, region.nameEn, JSON.stringify(region.nameTranslations)]
    );

    let totalLocalities = 0;
    for (const d of TAMIL_NADU_ALL_DISTRICTS_SEED) {
      await client.query(
        `INSERT INTO districts (id, region_id, code, name_en, name_translations, is_active)
         VALUES ($1, $2, $3, $4, $5::jsonb, TRUE)
         ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en, name_translations = EXCLUDED.name_translations`,
        [
          d.id,
          region.id,
          d.code,
          d.nameEn,
          JSON.stringify({ en: d.nameEn, ta: d.nameTa })
        ]
      );

      for (const loc of d.localities) {
        await client.query(
          `INSERT INTO localities (id, region_id, district_id, code, name_en, name_translations, is_active)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, TRUE)
           ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en, name_translations = EXCLUDED.name_translations`,
          [
            loc.id,
            region.id,
            d.id,
            loc.code,
            loc.nameEn,
            JSON.stringify({ en: loc.nameEn, ...(loc.nameTa ? { ta: loc.nameTa } : {}) })
          ]
        );
        totalLocalities += 1;
      }
    }

    const skipSyntheticBoundary =
      opts?.skipSyntheticBoundary === true ||
      process.env['NODE_ENV'] === 'production' ||
      process.env['NODE_ENV'] === 'staging';

    if (!skipSyntheticBoundary) {
      await client.query(
        `INSERT INTO geographic_boundaries (entity_type, district_id, boundary_geom, source_name, license_type)
         VALUES ('DISTRICT', $1, ST_Multi(ST_GeomFromText($2, 4326)), $3, $4)
         ON CONFLICT (district_id) WHERE district_id IS NOT NULL
         DO UPDATE SET source_name = EXCLUDED.source_name, license_type = EXCLUDED.license_type, updated_at = now()`,
        [district.id, demoBoundary.wktPolygon, demoBoundary.sourceName, demoBoundary.licenseType]
      );
    }

    await client.query('COMMIT');
    return {
      regionCode: region.code,
      districtCode: district.code,
      districtCount: TAMIL_NADU_ALL_DISTRICTS_SEED.length,
      localityCount: totalLocalities,
      boundaryLicenseVerified: licenseCheck.isProductionApproved
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

export const PHASE4_SEED_IDS = {
  curatorUserId: '00000000-0000-4000-8000-000000000010',
  floodGuideId: '44444444-4444-4444-8444-444444444101',
  cycloneGuideId: '44444444-4444-4444-8444-444444444102',
  openShelterId: '55555555-5555-4555-8555-555555555101',
  unverifiedShelterId: '55555555-5555-4555-8555-555555555102'
} as const;

/**
 * Idempotent Phase 4 Preparedness Guides, Emergency Checklists, Contacts & Shelters Seed (RDM-06).
 * Preserves Batch 03 CHECK constraints without activating any privileged user account.
 */
export async function seedPreparednessAndShelters(client: SqlExecutorClient): Promise<{
  guidesSeeded: number;
  contactsSeeded: number;
  sheltersSeeded: number;
}> {
  const { region, district, localities } = DEV_PLACEHOLDER_TN_SEED;
  await client.query('BEGIN');
  try {
    await client.query(
      `INSERT INTO users (id, email, phone, password_hash, full_name, account_status)
       VALUES ($1, 'seed-curator@orbitra.invalid', NULL, 'DEACTIVATED_SEED_ACCOUNT', 'ORBITRA Seed Curator', 'DEACTIVATED')
       ON CONFLICT (id) DO NOTHING`,
      [PHASE4_SEED_IDS.curatorUserId]
    );

    const guides = [
      {
        id: PHASE4_SEED_IDS.floodGuideId,
        slug: 'flood-preparedness',
        hazardType: 'FLOOD',
        titleTranslations: {
          en: 'Urban & Monsoon Flood Preparedness',
          ta: 'நகர்ப்புற மற்றும் பருவமழை வெள்ள முன்னெச்சரிக்கை',
          hi: 'शहरी और मानसून बाढ़ तैयारी',
          te: 'పట్టణ మరియు వర్షాకాల వరద సన్నద్ధత',
          ml: 'നഗര-മൺസൂൺ വെള്ളപ്പൊക്ക തയ്യാറെടുപ്പ്',
          kn: 'ನಗರ ಮತ್ತು ಮುಂಗಾರು ಪ್ರವಾಹ ಸಿದ್ಧತೆ'
        },
        bodyTranslations: {
          en: 'Move essential documents to waterproof bags, switch off main electrical breakers if water enters ground floors, avoid walking through moving floodwater, and keep safe drinking water for 72 hours.',
          ta: 'முக்கிய ஆவணங்களை நீர்ப்புகா பையில் வைக்கவும். வீட்டில் தண்ணீர் புகுந்தால் மின்சார மெயின் சுவிட்சை அணைக்கவும். ஓடும் வெள்ள நீரில் நடப்பதைத் தவிர்க்கவும்.',
          hi: 'महत्वपूर्ण दस्तावेज़ वॉटरप्रूफ बैग में रखें, पानी भरने पर मुख्य बिजली बंद करें, और बहते पानी में चलने से बचें।',
          te: 'ముఖ్య పత్రాలను వాటర్‌ప్రూఫ్ బ్యాగ్‌లో ఉంచండి, ఇంట్లోకి నీరు వస్తే విద్యుత్ మెయిన్ ఆపండి, ప్రవహించే వరద నీటిలో నడవవద్దు.',
          ml: 'പ്രധാന രേഖകൾ വാട്ടർപ്രൂഫ് ബാഗിൽ സൂക്ഷിക്കുക. വീട്ടിൽ വെള്ളം കയറിയാൽ മെയിൻ സ്വിച്ച് ഓഫ് ചെയ്യുക.',
          kn: 'ಪ್ರಮುಖ ದಾಖಲೆಗಳನ್ನು ಜಲನಿರೋಧಕ ಚೀಲದಲ್ಲಿ ಇರಿಸಿ, ನೀರು ನುಗ್ಗಿದರೆ ವಿದ್ಯುತ್ ಮೇನ್ ಆಫ್ ಮಾಡಿ ಮತ್ತು ಹರಿಯುವ ನೀರಿನಲ್ಲಿ ನಡೆಯಬೇಡಿ.'
        },
        items: [
          {
            sortOrder: 0,
            isCritical: true,
            itemTranslations: {
              en: 'Seal IDs, medical prescriptions, and phone powerbank in waterproof pouch',
              ta: 'அடையாள அட்டைகள், மருந்து சீட்டு மற்றும் பவர்பேங்கை நீர்ப்புகா பையில் வைக்கவும்'
            }
          },
          {
            sortOrder: 1,
            isCritical: true,
            itemTranslations: {
              en: 'Store 3 days of clean drinking water and dry rations per household member',
              ta: 'குடும்ப உறுப்பினர் ஒருவருக்கு 3 நாளுக்கான குடிநீர் மற்றும் உலர் உணவு சேமிக்கவும்'
            }
          },
          {
            sortOrder: 2,
            isCritical: false,
            itemTranslations: {
              en: 'Know the nearest verified relief shelter before heavy rainfall peaks',
              ta: 'கனமழை தீவிரமடையும் முன் அருகிலுள்ள சரிபார்க்கப்பட்ட முகாமைத் தெரிந்து கொள்ளுங்கள்'
            }
          }
        ]
      },
      {
        id: PHASE4_SEED_IDS.cycloneGuideId,
        slug: 'cyclone-preparedness',
        hazardType: 'CYCLONE',
        titleTranslations: {
          en: 'Coastal Cyclone Shelter & Safety Protocol',
          ta: 'கடலோர புயல் பாதுகாப்பு மற்றும் முகாம் வழிகாட்டி',
          hi: 'तटीय चक्रवात सुरक्षा एवं आश्रय निर्देश',
          te: 'తీరప్రాంత తుఫాను ఆశ్రయ మరియు భద్రతా సూచనలు',
          ml: 'തീരദേശ ചുഴലിക്കാറ്റ് സുരക്ഷാ നിർദ്ദേശങ്ങൾ',
          kn: 'ಕರಾವಳಿ ಚಂಡಮಾರುತ ಆಶ್ರಯ ಮತ್ತು ಸುರಕ್ಷತಾ ಕ್ರಮಗಳು'
        },
        bodyTranslations: {
          en: 'Evacuate low-lying thatched or weak structures early when a Cyclone Warning is issued. Stay indoors away from glass windows during eye passage and beware of calm eye reversals.',
          ta: 'புயல் எச்சரிக்கை வெளியிடப்படும்போது தாழ்வான பகுதிகளில் இருந்து முன்கூட்டியே வெளியேறவும். கண்ணாடி ஜன்னல்களிலிருந்து விலகி பாதுகாப்பாக இருக்கவும்.',
          hi: 'चक्रवात चेतावनी जारी होते ही निचले और कमजोर मकानों से समय रहते सुरक्षित आश्रय जाएं।',
          te: 'తుఫాను హెచ్చరిಕ ಜారీ అయిన వెంటనే లోతట్టు ప్రాంతాల నుండి సురక్షిత ఆశ్రయాలకు వెళ్ళండి.',
          ml: 'ചുഴലിക്കാറ്റ് മുന്നറിയിപ്പ് ലഭിക്കുമ്പോൾ താഴ്ന്ന പ്രദേശങ്ങളിൽ നിന്ന് നേരത്തെ സുരക്ഷിത കേന്ദ്രത്തിലേക്ക് മാറുക.',
          kn: 'ಚಂಡಮಾರುತ ಎಚ್ಚರಿಕೆ ನೀಡಿದ ತಕ್ಷಣ ತಗ್ಗು ಪ್ರದೇಶಗಳಿಂದ ಸುರಕ್ಷಿತ ಆಶ್ರಯ ತಾಣಕ್ಕೆ ತೆರಳಿ.'
        },
        items: [
          {
            sortOrder: 0,
            isCritical: true,
            itemTranslations: {
              en: 'Turn off LPG cylinder valves and unplug appliances before evacuating',
              ta: 'வெளியேறும் முன் சமையல் எரிவாயு சிலிண்டரை மூடி மின்சாதனங்களைத் துண்டிக்கவும்'
            }
          },
          {
            sortOrder: 1,
            isCritical: false,
            itemTranslations: {
              en: 'Keep torchlight, whistle, and basic first-aid kit ready',
              ta: 'டார்ச் லைட், விசில் மற்றும் முதலுதவிப் பெட்டியைத் தயாராக வைத்திருக்கவும்'
            }
          }
        ]
      }
    ];

    for (const g of guides) {
      await client.query(
        `INSERT INTO preparedness_guides (id, slug, hazard_type, title_translations, body_translations, content_version, is_reviewed, reviewed_by, published_at)
         VALUES ($1, $2, $3::preparedness_hazard_type, $4::jsonb, $5::jsonb, 1, TRUE, $6, now())
         ON CONFLICT (slug) DO UPDATE SET title_translations = EXCLUDED.title_translations, body_translations = EXCLUDED.body_translations`,
        [
          g.id,
          g.slug,
          g.hazardType,
          JSON.stringify(g.titleTranslations),
          JSON.stringify(g.bodyTranslations),
          PHASE4_SEED_IDS.curatorUserId
        ]
      );
      for (const item of g.items) {
        await client.query(
          `INSERT INTO emergency_checklists (guide_id, sort_order, item_translations, is_critical)
           VALUES ($1, $2, $3::jsonb, $4)
           ON CONFLICT (guide_id, sort_order) DO UPDATE SET item_translations = EXCLUDED.item_translations, is_critical = EXCLUDED.is_critical`,
          [g.id, item.sortOrder, JSON.stringify(item.itemTranslations), item.isCritical]
        );
      }
    }

    const contacts = [
      {
        id: '66666666-6666-4666-8666-666666666101',
        regionId: null,
        districtId: null,
        serviceNameTranslations: { en: 'National Emergency Helpline', ta: 'தேசிய அவசர உதவி எண்' },
        phoneNumber: '112',
        isTollFree: true,
        displayOrder: 1
      },
      {
        id: '66666666-6666-4666-8666-666666666102',
        regionId: region.id,
        districtId: null,
        serviceNameTranslations: { en: 'Tamil Nadu State Disaster Control Room', ta: 'தமிழ்நாடு மாநில பேரிடர் கட்டுப்பாட்டு அறை' },
        phoneNumber: '1070',
        isTollFree: true,
        displayOrder: 2
      },
      {
        id: '66666666-6666-4666-8666-666666666103',
        regionId: region.id,
        districtId: district.id,
        serviceNameTranslations: { en: 'Chennai District Emergency Ops (Demo)', ta: 'சென்னை மாவட்ட அவசர உதவி (மாதிரி)' },
        phoneNumber: '1077',
        isTollFree: true,
        displayOrder: 3
      }
    ];

    for (const c of contacts) {
      await client.query(
        `INSERT INTO emergency_contacts (id, region_id, district_id, service_name_translations, phone_number, is_toll_free, display_order, is_active)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, TRUE)
         ON CONFLICT (id) DO UPDATE SET phone_number = EXCLUDED.phone_number, service_name_translations = EXCLUDED.service_name_translations`,
        [
          c.id,
          c.regionId,
          c.districtId,
          JSON.stringify(c.serviceNameTranslations),
          c.phoneNumber,
          c.isTollFree,
          c.displayOrder
        ]
      );
    }

    // Illustrative demo fixtures are STRICTLY UNVERIFIED (never seeded as confirmed OPEN availability)
    await client.query(
      `INSERT INTO shelters (id, region_id, district_id, locality_id, name_translations, address_text, location_point, operational_status, capacity_total, capacity_occupied, last_verified_at, verified_by_user_id)
       VALUES
         ($1, $2, $3, $4, $5::jsonb, 'Adyar Illustrative Shelter Fixture (Dev Only)', ST_SetSRID(ST_Point(80.2565, 13.0067), 4326), 'UNVERIFIED', 250, NULL, NULL, NULL),
         ($6, $2, $3, $7, $8::jsonb, 'Mylapore Illustrative Shelter Fixture (Dev Only)', ST_SetSRID(ST_Point(80.2707, 13.0339), 4326), 'UNVERIFIED', 180, NULL, NULL, NULL)
       ON CONFLICT (id) DO UPDATE SET operational_status = 'UNVERIFIED', capacity_occupied = NULL, last_verified_at = NULL, verified_by_user_id = NULL`,
      [
        PHASE4_SEED_IDS.openShelterId,
        region.id,
        district.id,
        localities[0].id,
        JSON.stringify({ en: 'Adyar Relief Shelter Fixture (Unverified Demo)', ta: 'அடையாறு முகாம் (சரிபார்க்கப்படாத மாதிரி)' }),
        PHASE4_SEED_IDS.unverifiedShelterId,
        localities[1].id,
        JSON.stringify({ en: 'Mylapore Shelter Fixture (Unverified Demo)', ta: 'மயிலாப்பூர் முகாம் (சரிபார்க்கப்படாத மாதிரி)' })
      ]
    );

    await client.query('COMMIT');
    return {
      guidesSeeded: guides.length,
      contactsSeeded: contacts.length,
      sheltersSeeded: 2
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

export const PHASE5_SOURCE_IDS = {
  coordinatorSourceId: '77777777-7777-4777-8777-777777777001',
  simulatedSourceId: '77777777-7777-4777-8777-777777777002',
  externalMockCapSourceId: '77777777-7777-4777-8777-777777777003'
} as const;

/**
 * Idempotent Phase 5 Alert Sources Seed (DEC-06, DB-R04, DB-F03).
 * External feed adapter (`EXTERNAL_CAP_MOCK`) keeps `is_verified_policy_approved = FALSE`
 * and `auto_publish_allowed = FALSE`. Zero alerts are seeded as live emergencies.
 */
export async function seedAlertSources(client: SqlExecutorClient): Promise<{
  sourcesSeeded: number;
}> {
  const sources: Array<{
    id: string;
    code: string;
    name: string;
    sourceType: 'COORDINATOR' | 'SIMULATED' | 'EXTERNAL_FEED';
    policyApproved: boolean;
  }> = [
    {
      id: PHASE5_SOURCE_IDS.coordinatorSourceId,
      code: 'COORDINATOR_MANUAL',
      name: 'ORBITRA Regional Coordinator Console',
      sourceType: 'COORDINATOR',
      policyApproved: true
    },
    {
      id: PHASE5_SOURCE_IDS.simulatedSourceId,
      code: 'SIMULATED_DRILL',
      name: 'ORBITRA [SIMULATED] Exercise Channel',
      sourceType: 'SIMULATED',
      policyApproved: true
    },
    {
      id: PHASE5_SOURCE_IDS.externalMockCapSourceId,
      code: 'EXTERNAL_CAP_MOCK',
      name: 'Mock External CAP Feed Adapter (Unverified Draft Intake Only)',
      sourceType: 'EXTERNAL_FEED',
      policyApproved: false
    }
  ];

  await client.query('BEGIN');
  try {
    for (const s of sources) {
      await client.query(
        `INSERT INTO alert_sources (id, code, name, source_type, is_verified_policy_approved, auto_publish_allowed, config_json)
         VALUES ($1, $2, $3, $4::alert_source_type, $5, FALSE, '{}'::jsonb)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, auto_publish_allowed = FALSE`,
        [s.id, s.code, s.name, s.sourceType, s.policyApproved]
      );
    }
    await client.query('COMMIT');
    return { sourcesSeeded: sources.length };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

/**
 * Idempotent Phase 6 Batch 05 Request Categories Seed (`8` Blueprint categories, Zero Citizen PII).
 */
export async function seedRequestCategories(client: SqlExecutorClient): Promise<{
  categoriesSeeded: number;
}> {
  const categories: Array<{
    code:
      | 'EVACUATION'
      | 'MEDICAL'
      | 'DRINKING_WATER'
      | 'FOOD_SUPPLIES'
      | 'INFANT_CARE'
      | 'ELDERLY_ASSISTANCE'
      | 'MOBILITY_ASSISTANCE'
      | 'OTHER';
    defaultUrgencyWeight: number;
    sortOrder: number;
    nameTranslations: Record<'ta' | 'en' | 'hi' | 'te' | 'ml' | 'kn', string>;
  }> = [
    {
      code: 'EVACUATION',
      defaultUrgencyWeight: 35,
      sortOrder: 1,
      nameTranslations: {
        en: 'Evacuation & Rescue',
        ta: 'வெளியேற்றம் மற்றும் மீட்பு',
        hi: 'निकासी और बचाव',
        te: 'తరలింపు మరియు రక్షణ',
        ml: 'ഒഴിപ്പിക്കലും രക്ഷാപ്രവർത്തനവും',
        kn: 'ಸ್ಥಳಾಂತರ ಮತ್ತು ರಕ್ಷಣೆ'
      }
    },
    {
      code: 'MEDICAL',
      defaultUrgencyWeight: 32,
      sortOrder: 2,
      nameTranslations: {
        en: 'Medical Emergency & Medicines',
        ta: 'மருத்துவ அவசரம் மற்றும் மருந்துகள்',
        hi: 'चिकित्सा आपातकाल और दवाइयां',
        te: 'వైద్య అత్యవసర పరిస్థితి మరియు మందులు',
        ml: 'വൈദ്യസഹായവും മരുന്നുകളും',
        kn: 'ವೈದ್ಯಕೀಯ ತುರ್ತು ಮತ್ತು ಔಷಧಿಗಳು'
      }
    },
    {
      code: 'DRINKING_WATER',
      defaultUrgencyWeight: 24,
      sortOrder: 3,
      nameTranslations: {
        en: 'Safe Drinking Water',
        ta: 'பாதுகாப்பான குடிநீர்',
        hi: 'पीने का सुरक्षित पानी',
        te: 'సురక్షితమైన తాగునీరు',
        ml: 'ശുദ്ധജലം',
        kn: 'ಸುರಕ್ಷಿತ ಕುಡಿಯುವ ನೀರು'
      }
    },
    {
      code: 'FOOD_SUPPLIES',
      defaultUrgencyWeight: 20,
      sortOrder: 4,
      nameTranslations: {
        en: 'Food & Essential Supplies',
        ta: 'உணவு மற்றும் அத்தியாவசியப் பொருட்கள்',
        hi: 'भोजन और आवश्यक सामग्री',
        te: 'ఆహారం మరియు నిత్యావసరాలు',
        ml: 'ഭക്ഷണവും അവശ്യസാധനങ്ങളും',
        kn: 'ಆಹಾರ ಮತ್ತು ಅಗತ್ಯ ಸಾಮಗ್ರಿಗಳು'
      }
    },
    {
      code: 'INFANT_CARE',
      defaultUrgencyWeight: 26,
      sortOrder: 5,
      nameTranslations: {
        en: 'Infant Care & Milk Supplies',
        ta: 'குழந்தை பராமரிப்பு மற்றும் பால் பொருட்கள்',
        hi: 'शिशु देखभाल और दूध सामग्री',
        te: 'శిశు సంరక్షణ మరియు పాల సరఫరా',
        ml: 'ശിശു പരിപാലനവും പാലും',
        kn: 'ಶಿಶು ಆರೈಕೆ ಮತ್ತು ಹಾಲು ಪೂರೈಕೆ'
      }
    },
    {
      code: 'ELDERLY_ASSISTANCE',
      defaultUrgencyWeight: 25,
      sortOrder: 6,
      nameTranslations: {
        en: 'Elderly Care & Assistance',
        ta: 'முதியோர் உதவி மற்றும் பராமரிப்பு',
        hi: 'बुजुर्ग सहायता और देखभाल',
        te: 'వృద్ధుల సహాయం మరియు సంరక్షణ',
        ml: 'വയോജന സഹായം',
        kn: 'ಹಿರಿಯರ ನೆರವು ಮತ್ತು ಆರೈಕೆ'
      }
    },
    {
      code: 'MOBILITY_ASSISTANCE',
      defaultUrgencyWeight: 25,
      sortOrder: 7,
      nameTranslations: {
        en: 'Mobility & Disability Support',
        ta: 'இயக்க உதவி மற்றும் மாற்றுத்திறனாளி ஆதரவு',
        hi: 'आवागमन और दिव्यांग सहायता',
        te: 'కదలిక మరియు దివ్యాంగుల సహాయం',
        ml: 'ചലന സഹായം',
        kn: 'ಸಂಚಾರ ಮತ್ತು ಅಂಗವಿಕಲರ ನೆರವು'
      }
    },
    {
      code: 'OTHER',
      defaultUrgencyWeight: 12,
      sortOrder: 8,
      nameTranslations: {
        en: 'Other Urgent Humanitarian Need',
        ta: 'பிற அவசர மனிதநேய தேவை',
        hi: 'अन्य तत्काल मानवीय आवश्यकता',
        te: 'ఇతర అత్యవసర సహాయం',
        ml: 'മറ്റ് അടിയന്തര സഹായം',
        kn: 'ಇತರ ತುರ್ತು ಮಾನವೀಯ ನೆರವು'
      }
    }
  ];

  await client.query('BEGIN');
  try {
    for (const c of categories) {
      await client.query(
        `INSERT INTO request_categories (code, name_translations, default_urgency_weight, is_active, sort_order)
         VALUES ($1, $2::jsonb, $3, TRUE, $4)
         ON CONFLICT (code) DO UPDATE
           SET name_translations = EXCLUDED.name_translations,
               default_urgency_weight = EXCLUDED.default_urgency_weight,
               is_active = TRUE,
               sort_order = EXCLUDED.sort_order`,
        [c.code, JSON.stringify(c.nameTranslations), c.defaultUrgencyWeight, c.sortOrder]
      );
    }
    await client.query('COMMIT');
    return { categoriesSeeded: categories.length };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

export const PHASE7_RESOURCE_CATEGORY_IDS = {
  rescueBoat: '88888888-8888-4888-8888-888888888101',
  rescueVehicle: '88888888-8888-4888-8888-888888888102',
  responseTeam: '88888888-8888-4888-8888-888888888103',
  rescueEquipment: '88888888-8888-4888-8888-888888888104',
  waterPack: '88888888-8888-4888-8888-888888888201',
  foodRation: '88888888-8888-4888-8888-888888888202',
  medicalSupply: '88888888-8888-4888-8888-888888888203',
  hygieneKit: '88888888-8888-4888-8888-888888888204'
} as const;

/**
 * Idempotent Phase 7 Batch 06 Resource Categories Seed (`REUSABLE_ASSET` vs `CONSUMABLE_SUPPLY`).
 * Zero simulated or live operational entities are created as active deployments.
 */
export async function seedResourceCategories(client: SqlExecutorClient): Promise<{
  categoriesSeeded: number;
}> {
  const categories: Array<{
    id: string;
    code: string;
    kind: 'REUSABLE_ASSET' | 'CONSUMABLE_SUPPLY';
    nameTranslations: Record<'ta' | 'en' | 'hi' | 'te' | 'ml' | 'kn', string>;
  }> = [
    {
      id: PHASE7_RESOURCE_CATEGORY_IDS.rescueBoat,
      code: 'RESCUE_BOAT',
      kind: 'REUSABLE_ASSET',
      nameTranslations: {
        en: 'Flood Rescue Boat',
        ta: 'வெள்ள மீட்பு படகு',
        hi: 'बाढ़ बचाव नाव',
        te: 'వరద రక్షణ పడవ',
        ml: 'പ്രളയ രക്ഷാ ബോട്ട്',
        kn: 'ಪ್ರವಾಹ ರಕ್ಷಣಾ ದೋಣಿ'
      }
    },
    {
      id: PHASE7_RESOURCE_CATEGORY_IDS.rescueVehicle,
      code: 'RESCUE_VEHICLE',
      kind: 'REUSABLE_ASSET',
      nameTranslations: {
        en: 'Emergency Response Vehicle',
        ta: 'அவசர மீட்பு வாகனம்',
        hi: 'आपातकालीन बचाव वाहन',
        te: 'అత్యవసర రక్షణ వాహనం',
        ml: 'അടിയന്തര രക്ഷാ വാഹനം',
        kn: 'ತುರ್ತು ರಕ್ಷಣಾ ವಾಹನ'
      }
    },
    {
      id: PHASE7_RESOURCE_CATEGORY_IDS.responseTeam,
      code: 'RESPONSE_TEAM_UNIT',
      kind: 'REUSABLE_ASSET',
      nameTranslations: {
        en: 'Field Response Team Unit',
        ta: 'கள மீட்புக் குழு',
        hi: 'फील्ड बचाव दल इकाई',
        te: 'ఫీల్డ్ రెస్పాన్స్ బృందం',
        ml: 'ഫീൽഡ് റെസ്പോൺസ് ടീം',
        kn: 'ಕ್ಷೇತ್ರ ಪ್ರತಿಕ್ರಿಯೆ ತಂಡ'
      }
    },
    {
      id: PHASE7_RESOURCE_CATEGORY_IDS.rescueEquipment,
      code: 'DEWATERING_PUMP_GEN',
      kind: 'REUSABLE_ASSET',
      nameTranslations: {
        en: 'Dewatering Pump & Generator',
        ta: 'நீர் இறைக்கும் பம்பு மற்றும் ஜெனரேட்டர்',
        hi: 'जल निकासी पंप और जनरेटर',
        te: 'నీటి పంపు మరియు జనరేటర్',
        ml: 'പമ്പും ജനറേറ്ററും',
        kn: 'ನೀರು ಹೊರಹಾಕುವ ಪಂಪ್ ಮತ್ತು ಜನರೇಟರ್'
      }
    },
    {
      id: PHASE7_RESOURCE_CATEGORY_IDS.waterPack,
      code: 'DRINKING_WATER_PACK',
      kind: 'CONSUMABLE_SUPPLY',
      nameTranslations: {
        en: 'Safe Drinking Water Packs',
        ta: 'பாதுகாப்பான குடிநீர் பாக்கெட்டுகள்',
        hi: 'पीने के पानी के पैक',
        te: 'తాగునీటి ప్యాకెట్లు',
        ml: 'കുടിവെള്ള പായ്ക്കറ്റുകൾ',
        kn: 'ಕುಡಿಯುವ ನೀರಿನ ಪ್ಯಾಕ್‌ಗಳು'
      }
    },
    {
      id: PHASE7_RESOURCE_CATEGORY_IDS.foodRation,
      code: 'FOOD_RATION_KIT',
      kind: 'CONSUMABLE_SUPPLY',
      nameTranslations: {
        en: 'Dry Food & Infant Ration Kit',
        ta: 'உலர் உணவு மற்றும் குழந்தை உணவுப் பெட்டி',
        hi: 'सूखा राशन और शिशु आहार किट',
        te: 'ఆహార రేషన్ కిట్',
        ml: 'ഭക്ഷ്യ റേഷൻ കിറ്റ്',
        kn: 'ಆಹಾರ ಪಡಿತರ ಕಿಟ್'
      }
    },
    {
      id: PHASE7_RESOURCE_CATEGORY_IDS.medicalSupply,
      code: 'MEDICAL_FIRST_AID_KIT',
      kind: 'CONSUMABLE_SUPPLY',
      nameTranslations: {
        en: 'First Aid & ORS Medical Pack',
        ta: 'முதலுதவி மற்றும் மருத்துவப் பெட்டி',
        hi: 'प्राथमिक चिकित्सा और ओआरएस किट',
        te: 'ప్రథమ చికిత్స మరియు వైద్య కిట్',
        ml: 'പ്രഥമശുശ്രൂഷ മെഡിക്കൽ കിറ്റ്',
        kn: 'ಪ್ರಥಮ ಚಿಕಿತ್ಸೆ ವೈದ್ಯಕೀಯ ಕಿಟ್'
      }
    },
    {
      id: PHASE7_RESOURCE_CATEGORY_IDS.hygieneKit,
      code: 'SANITATION_HYGIENE_KIT',
      kind: 'CONSUMABLE_SUPPLY',
      nameTranslations: {
        en: 'Household Sanitation & Hygiene Kit',
        ta: 'குடும்ப சுகாதாரப் பெட்டி',
        hi: 'घरेलू स्वच्छता किट',
        te: 'గృహ పరిశుభ్రత కిట్',
        ml: 'ശുചിത്വ കിറ്റ്',
        kn: 'ಕುಟುಂಬ ನೈರ್ಮಲ್ಯ ಕಿಟ್'
      }
    }
  ];

  await client.query('BEGIN');
  try {
    for (const c of categories) {
      await client.query(
        `INSERT INTO resource_categories (id, code, kind, name_translations, is_active)
         VALUES ($1, $2, $3::resource_category_kind, $4::jsonb, TRUE)
         ON CONFLICT (code) DO UPDATE
           SET name_translations = EXCLUDED.name_translations,
               is_active = TRUE`,
        [c.id, c.code, c.kind, JSON.stringify(c.nameTranslations)]
      );
    }
    await client.query('COMMIT');
    return { categoriesSeeded: categories.length };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}
