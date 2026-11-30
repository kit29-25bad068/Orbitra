import { describe, expect, it } from 'vitest';
import {
  computeShelterIsStale,
  DEFAULT_ROLE_PERMISSIONS,
  MAX_JSON_BODY_BYTES,
  PERMISSION_CODES,
  PERMISSION_DEFINITIONS,
  PRIMARY_ROLES,
  ShelterStatusPatchRequestSchema,
  SUPPORTED_LOCALES,
  auditLocaleCompleteness,
  buildCanonicalSealedAadString,
  computeSuggestedDistressPriority,
  DistressAppendRequestSchema,
  ErrorEnvelopeSchema,
  HealthResponseSchema,
  INCIDENT_HAZARD_CATEGORIES,
  IncidentHazardCategorySchema,
  IncidentMutationAckSchema,
  isHttpStatusRetryable,
  normalizeLocale,
  PublicDistressCreateRequestSchema,
  scoreToPriorityBand,
  SimulatedDistressCreateRequestSchema,
  translate
} from '../src/index.js';

describe('@orbitra/shared Phase 2 foundations', () => {
  it('preserves strictly the 5 approved primary roles (DEC-10)', () => {
    expect(PRIMARY_ROLES).toEqual([
      'CITIZEN',
      'VOLUNTEER',
      'COORDINATOR',
      'FIELD_RESPONDER',
      'ADMINISTRATOR'
    ]);
    expect(PRIMARY_ROLES).toHaveLength(5);
  });

  it('ships complete 6-language bundles with zero missing keys and Unicode Indic scripts', () => {
    expect(SUPPORTED_LOCALES).toEqual(['ta', 'en', 'hi', 'te', 'ml', 'kn']);
    const audit = auditLocaleCompleteness();
    for (const entry of audit) {
      expect(entry.missingKeys).toEqual([]);
    }
    expect(normalizeLocale('ta-IN')).toBe('ta');
    expect(normalizeLocale('fr', 'en')).toBe('en');
    expect(translate('ta', 'status.localOnlyBanner')).toContain('சாதனத்தில்');
    expect(translate('hi', 'status.localOnlyBanner')).toContain('डिवाइस');
  });

  it('derives identical deterministic canonical AAD string for client & server (Blocker 5)', () => {
    const aad = buildCanonicalSealedAadString({
      idempotencyKey: 'A1B2C3D4-E5F6-4789-ABCD-0123456789EF',
      endpointKey: 'POST:/api/v1/distress-requests',
      actorScope: 'PUBLIC',
      isSimulated: false
    });
    expect(aad).toBe(
      'ORBITRA:v1|a1b2c3d4-e5f6-4789-abcd-0123456789ef|POST:/api/v1/distress-requests|PUBLIC|false'
    );

    const simAad = buildCanonicalSealedAadString({
      idempotencyKey: 'a1b2c3d4-e5f6-4789-abcd-0123456789ef',
      endpointKey: 'POST:/api/v1/coordinator/distress-requests/simulated',
      actorScope: 'staff_user:FFFFFFFF-1111-2222-3333-444444444444',
      isSimulated: true
    });
    expect(simAad).toBe(
      'ORBITRA:v1|a1b2c3d4-e5f6-4789-abcd-0123456789ef|POST:/api/v1/coordinator/distress-requests/simulated|STAFF_USER:ffffffff-1111-2222-3333-444444444444|true'
    );
  });

  it('validates ErrorEnvelope, HealthResponse, 64KB cap, and retryable semantics', () => {
    expect(MAX_JSON_BODY_BYTES).toBe(65_536);
    expect(isHttpStatusRetryable(503)).toBe(true);
    expect(isHttpStatusRetryable(429)).toBe(true);
    expect(isHttpStatusRetryable(422)).toBe(false);
    expect(isHttpStatusRetryable(413)).toBe(false);

    const validErr = ErrorEnvelopeSchema.safeParse({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Body exceeds 64 KB limit',
        correlationId: '550e8400-e29b-41d4-a716-446655440000',
        retryable: false
      }
    });
    expect(validErr.success).toBe(true);

    const validHealth = HealthResponseSchema.safeParse({
      status: 'OK',
      timestamp: '2026-11-27T16:00:00.000Z',
      checks: { database: 'OK', postgis: 'OK', worker: 'OK' }
    });
    expect(validHealth.success).toBe(true);
  });

  it('defines all 36 canonical RBAC permissions across 5 roles with Option B simulation separation and zero citizen elevation (DEC-10)', () => {
    expect(PERMISSION_DEFINITIONS).toHaveLength(36);
    expect(Object.keys(PERMISSION_CODES)).toHaveLength(36);
    expect(DEFAULT_ROLE_PERMISSIONS.CITIZEN).toContain('preparedness:read');
    expect(DEFAULT_ROLE_PERMISSIONS.CITIZEN).not.toContain('volunteers:review');
    expect(DEFAULT_ROLE_PERMISSIONS.CITIZEN).not.toContain('simulation:read');
    expect(DEFAULT_ROLE_PERMISSIONS.CITIZEN).not.toContain('simulation:create');
    expect(DEFAULT_ROLE_PERMISSIONS.VOLUNTEER).toContain('volunteers:read_opportunities');
    expect(DEFAULT_ROLE_PERMISSIONS.VOLUNTEER).not.toContain('simulation:read');
    expect(DEFAULT_ROLE_PERMISSIONS.VOLUNTEER).not.toContain('simulation:create');
    expect(DEFAULT_ROLE_PERMISSIONS.FIELD_RESPONDER).not.toContain('simulation:read');
    expect(DEFAULT_ROLE_PERMISSIONS.FIELD_RESPONDER).not.toContain('simulation:create');
    expect(DEFAULT_ROLE_PERMISSIONS.COORDINATOR).toContain('volunteers:review');
    expect(DEFAULT_ROLE_PERMISSIONS.COORDINATOR).toContain('simulation:read');
    expect(DEFAULT_ROLE_PERMISSIONS.COORDINATOR).toContain('simulation:create');
    expect(DEFAULT_ROLE_PERMISSIONS.COORDINATOR).not.toContain('admin:regions_manage');
    expect(DEFAULT_ROLE_PERMISSIONS.ADMINISTRATOR).toContain('admin:regions_manage');
    expect(DEFAULT_ROLE_PERMISSIONS.ADMINISTRATOR).toContain('admin:system_manage');
    expect(DEFAULT_ROLE_PERMISSIONS.ADMINISTRATOR).toContain('simulation:read');
    expect(DEFAULT_ROLE_PERMISSIONS.ADMINISTRATOR).not.toContain('simulation:create');
    expect(DEFAULT_ROLE_PERMISSIONS.ADMINISTRATOR).not.toContain('distress:read_region');
    expect(DEFAULT_ROLE_PERMISSIONS.ADMINISTRATOR).not.toContain('assignments:dispatch');
  });

  it('computes shelter staleness strictly at > 6h or null timestamp and validates shelter capacity invariants', () => {
    const now = Date.UTC(2026, 10, 27, 12, 0, 0);
    expect(computeShelterIsStale(null, 6, now)).toBe(true);
    expect(computeShelterIsStale(new Date(now - 5 * 3600_000).toISOString(), 6, now)).toBe(false);
    expect(computeShelterIsStale(new Date(now - 7 * 3600_000).toISOString(), 6, now)).toBe(true);

    expect(
      ShelterStatusPatchRequestSchema.safeParse({
        operationalStatus: 'FULL',
        capacityTotal: 100,
        capacityOccupied: 120
      }).success
    ).toBe(false);
    expect(
      ShelterStatusPatchRequestSchema.safeParse({
        operationalStatus: 'OPEN',
        capacityTotal: 100,
        capacityOccupied: 80
      }).success
    ).toBe(true);
  });

  it('enforces Phase 6 distress location/mode checks, Relative Append discriminator, hazard enum, and AUD-FIN-01 strict ack', () => {
    const validDist = {
      clientSubmissionId: 'a1b2c3d4-e5f6-4789-abcd-0123456789ef',
      regionId: '11111111-1111-4111-8111-111111111101',
      districtId: '22222222-2222-4222-8222-222222222201',
      categoryCode: 'EVACUATION',
      affectedCount: 4,
      urgencyLevel: 'CRITICAL'
    };
    expect(PublicDistressCreateRequestSchema.safeParse(validDist).success).toBe(false);
    expect(
      PublicDistressCreateRequestSchema.safeParse({ ...validDist, addressText: '12 Adyar Bridge Rd', isSimulated: true }).success
    ).toBe(false);
    expect(
      PublicDistressCreateRequestSchema.safeParse({ ...validDist, addressText: '12 Adyar Bridge Rd' }).success
    ).toBe(true);
    expect(
      SimulatedDistressCreateRequestSchema.safeParse({ ...validDist, addressText: '[SIMULATED] Adyar', isSimulated: false }).success
    ).toBe(false);
    expect(
      SimulatedDistressCreateRequestSchema.safeParse({ ...validDist, addressText: '[SIMULATED] Adyar', isSimulated: true }).success
    ).toBe(true);

    expect(
      DistressAppendRequestSchema.safeParse({
        actorMode: 'GUEST',
        clientUpdateId: 'a1b2c3d4-e5f6-4789-abcd-0123456789ef',
        referenceCode: 'ORB-TN-ABC12345',
        updateNote: 'Water rising inside home',
        affectedCountDelta: 1
      }).success
    ).toBe(true);
    expect(
      DistressAppendRequestSchema.safeParse({
        actorMode: 'GUEST',
        clientUpdateId: 'a1b2c3d4-e5f6-4789-abcd-0123456789ef',
        updateNote: 'Missing referenceCode'
      }).success
    ).toBe(false);

    expect(INCIDENT_HAZARD_CATEGORIES).toEqual(['FLOOD', 'CYCLONE', 'STORM_SURGE', 'HEAVY_RAIN', 'OTHER']);
    expect(IncidentHazardCategorySchema.safeParse('EARTHQUAKE').success).toBe(false);

    // AUD-FIN-01: IncidentMutationAckSchema forbids any fourth field
    expect(
      IncidentMutationAckSchema.safeParse({
        id: '11111111-1111-4111-8111-111111111101',
        status: 'VERIFIED',
        version: 2
      }).success
    ).toBe(true);
    expect(
      IncidentMutationAckSchema.safeParse({
        id: '11111111-1111-4111-8111-111111111101',
        status: 'VERIFIED',
        version: 2,
        title: '[SIMULATED] Leak'
      }).success
    ).toBe(false);

    const p = computeSuggestedDistressPriority({
      categoryCode: 'EVACUATION',
      urgencyLevel: 'CRITICAL',
      affectedCount: 5,
      waterDepthCm: 120,
      hasMedicalNeed: true
    });
    expect(p).toBeGreaterThanOrEqual(80);
    expect(scoreToPriorityBand(p)).toBe('P1_CRITICAL');
  });
});
