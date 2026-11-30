import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ErrorEnvelopeSchema, HealthResponseSchema } from '@orbitra/shared';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/lib/logger.js';
import { createErrorHandler } from '../src/middleware/errorHandler.js';
import { createStrictJsonParser } from '../src/middleware/payloadLimit.js';
import { requireIdempotencyHeaders } from '../src/modules/audit/index.js';

function buildTestApp(overrides?: {
  dbOk?: boolean;
  postgisOk?: boolean;
  worker?: 'OK' | 'DEGRADED' | 'DOWN';
}) {
  const config = loadConfig({ NODE_ENV: 'test' });
  const logger = createLogger({ level: 'silent' });
  return createApp({
    config,
    logger,
    readinessDeps: {
      async checkDatabase() {
        return overrides?.dbOk ?? true;
      },
      async checkPostgis() {
        return overrides?.postgisOk ?? true;
      },
      async checkWorker() {
        return overrides?.worker ?? 'OK';
      }
    }
  });
}

describe('Phase 2 Health Endpoints, Error Envelope & 64 KB Limit', () => {
  it('GET /api/v1/health/live returns redacted 200 OK HealthResponse', async () => {
    const app = buildTestApp();
    const res = await request(app).get('/api/v1/health/live');
    expect(res.status).toBe(200);
    const parsed = HealthResponseSchema.safeParse(res.body);
    expect(parsed.success).toBe(true);
    expect(res.body.status).toBe('OK');
    expect(JSON.stringify(res.body)).not.toMatch(/postgresql|127\.0\.0\.1|stack/i);
  });

  it('GET /api/v1/health/ready reports 200 OK, 200 DEGRADED, and 503 DOWN accurately', async () => {
    const okRes = await request(buildTestApp()).get('/api/v1/health/ready');
    expect(okRes.status).toBe(200);
    expect(okRes.body.checks).toEqual({ database: 'OK', postgis: 'OK', worker: 'OK' });

    const degRes = await request(buildTestApp({ worker: 'DEGRADED' })).get('/api/v1/health/ready');
    expect(degRes.status).toBe(200);
    expect(degRes.body.status).toBe('DEGRADED');

    const downRes = await request(buildTestApp({ postgisOk: false })).get('/api/v1/health/ready');
    expect(downRes.status).toBe(503);
    expect(downRes.body.status).toBe('DOWN');
    expect(downRes.body.checks.postgis).toBe('DOWN');
  });

  it('returns uniform ErrorEnvelope with correlationId on 404 NOT_FOUND', async () => {
    const app = buildTestApp();
    const res = await request(app).get('/api/v1/unknown-route');
    expect(res.status).toBe(404);
    const parsed = ErrorEnvelopeSchema.safeParse(res.body);
    expect(parsed.success).toBe(true);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.error.retryable).toBe(false);
    expect(res.headers['x-correlation-id']).toBe(res.body.error.correlationId);
  });

  it('enforces 64 KB JSON payload limit (413 PAYLOAD_TOO_LARGE) and Idempotency-Key matching', async () => {
    const logger = createLogger({ level: 'silent' });
    const app = express();
    app.use(createStrictJsonParser(65_536));
    app.post('/test-idemp', requireIdempotencyHeaders(), (req, res) => {
      res.status(201).json({ ok: true, id: req.body.clientSubmissionId });
    });
    app.use(createErrorHandler(logger));

    const oversized = { text: 'a'.repeat(70_000) };
    const overRes = await request(app).post('/test-idemp').send(oversized);
    expect(overRes.status).toBe(413);
    expect(overRes.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(overRes.body.error.retryable).toBe(false);

    const mismatchRes = await request(app)
      .post('/test-idemp')
      .set('Idempotency-Key', '11111111-1111-4111-8111-111111111111')
      .send({ clientSubmissionId: '22222222-2222-4222-8222-222222222222' });
    expect(mismatchRes.status).toBe(400);
    expect(mismatchRes.body.error.code).toBe('IDEMPOTENCY_KEY_MISMATCH');
  });
});
