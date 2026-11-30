import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { assertAiGuardrail } from '../src/config/aiGuardrail.js';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/lib/logger.js';
import { DEV_PLACEHOLDER_TN_SEED, validateGeoSeedLicense } from '../src/modules/regions/index.js';

describe('Phase 2 Environment Config, Guardrails & Log Redaction', () => {
  it('enforces safe MVP defaults (AI_ENABLED=false, SMS_ENABLED=false, 64KB limit)', () => {
    const cfg = loadConfig({ NODE_ENV: 'test' });
    expect(cfg.AI_ENABLED).toBe(false);
    expect(cfg.SMS_ENABLED).toBe(false);
    expect(cfg.EXTERNAL_ALERT_AUTO_PUBLISH).toBe(false);
    expect(cfg.JSON_BODY_LIMIT_BYTES).toBe(65_536);
    expect(cfg.DEFAULT_LOCALE).toBe('ta');
  });

  it('fails fast outside test mode when required secrets or DB URL are missing', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL/);
    expect(() =>
      loadConfig({
        NODE_ENV: 'development',
        DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/db',
        SESSION_SECRET: 'short',
        GUEST_TOKEN_HMAC_KEY: 'also_short'
      })
    ).toThrow(/SESSION_SECRET/);
  });

  it('blocks SMS_ENABLED=true and EXTERNAL_ALERT_AUTO_PUBLISH=true per DEC-06 & DEC-11', () => {
    expect(() => loadConfig({ NODE_ENV: 'test', SMS_ENABLED: 'true' })).toThrow(/DEC-11/);
    expect(() => loadConfig({ NODE_ENV: 'test', EXTERNAL_ALERT_AUTO_PUBLISH: 'true' })).toThrow(
      /DEC-06/
    );
  });

  it('enforces AI_ENABLED=false default and zero-PII AI boundary (DEC-13)', () => {
    expect(() => assertAiGuardrail({ AI_ENABLED: false })).toThrow(/AI_DISABLED_BY_DEFAULT/);
    expect(() =>
      assertAiGuardrail(
        { AI_ENABLED: true },
        { purpose: 'draft', payloadKeys: ['hazardCategory', 'contactPhone'], humanReviewRequired: true }
      )
    ).toThrow(/AI_ZERO_PII_VIOLATION/);
    expect(() =>
      assertAiGuardrail(
        { AI_ENABLED: true },
        { purpose: 'draft', payloadKeys: ['hazardCategory'], humanReviewRequired: false }
      )
    ).toThrow(/AI_OVERSIGHT_REQUIRED/);
    expect(() =>
      assertAiGuardrail(
        { AI_ENABLED: true },
        { purpose: 'draft', payloadKeys: ['hazardCategory', 'severity'], humanReviewRequired: true }
      )
    ).not.toThrow();
  });

  it('flags synthetic Tamil Nadu GIS demo seed boundary as unverified for production (Constraint E)', () => {
    const devRes = validateGeoSeedLicense(DEV_PLACEHOLDER_TN_SEED.demoBoundary.licenseType);
    expect(devRes.isProductionApproved).toBe(false);
    expect(validateGeoSeedLicense('ODBL').isProductionApproved).toBe(true);
  });

  it('redacts PII, tracking secrets, cookies, and seal keys from Pino JSON logs', () => {
    const stream = new PassThrough();
    let captured = '';
    stream.on('data', (chunk) => {
      captured += chunk.toString('utf8');
    });

    const logger = createLogger({ level: 'info', destination: stream });
    logger.info(
      {
        correlationId: '550e8400-e29b-41d4-a716-446655440000',
        phone: '+919876543210',
        email: 'sensitive-user@orbitra.org',
        resetToken: 'reset-token-secret-xyz',
        newPassword: 'BrandNewPassword#999',
        addressText: '12 Marina Beach Road',
        trackingSecret: 'top-secret-token-value',
        newTrackingSecret: 'rotated-top-secret-token-value',
        nested: {
          newTrackingSecret: 'nested-rotated-secret-value'
        },
        ivB64u: 'secret-iv-123456',
        req: {
          headers: {
            cookie: 'orb_sid=abc',
            authorization: 'Bearer secret',
            'x-csrf-token': 'csrf-secret-xyz',
            'x-idempotency-seal-key': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
          }
        }
      },
      'Redaction test'
    );

    expect(captured).not.toContain('+919876543210');
    expect(captured).not.toContain('sensitive-user@orbitra.org');
    expect(captured).not.toContain('reset-token-secret-xyz');
    expect(captured).not.toContain('BrandNewPassword#999');
    expect(captured).not.toContain('12 Marina Beach Road');
    expect(captured).not.toContain('top-secret-token-value');
    expect(captured).not.toContain('rotated-top-secret-token-value');
    expect(captured).not.toContain('nested-rotated-secret-value');
    expect(captured).not.toContain('orb_sid=abc');
    expect(captured).not.toContain('csrf-secret-xyz');
    expect(captured).not.toContain('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    expect(captured).toContain('[REDACTED]');
  });
});
