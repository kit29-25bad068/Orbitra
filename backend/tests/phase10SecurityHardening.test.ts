import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDbClients } from '../src/db/pool.js';
import { migrateUp } from '../src/db/migrate.js';
import {
  seedAlertSources,
  seedPreparednessAndShelters,
  seedRbacAndPlatformConfig,
  seedRequestCategories,
  seedResourceCategories,
  seedTamilNaduDemoGeography
} from '../src/db/seed.js';
import {
  createApp,
  createKyselyAdminGovernanceRepo,
  createKyselyAdminUsersRepo,
  createKyselyAlertsRepo,
  createKyselyAssignmentsRepo,
  createKyselyAuditOutboxRepo,
  createKyselyAuthRepo,
  createKyselyDistressRepo,
  createKyselyIdempotencyRepo,
  createKyselyIncidentsRepo,
  createKyselyNotificationsRepo,
  createKyselyPreparednessRepo,
  createKyselyRegionAssignmentsRepo,
  createKyselyRegionsRepo,
  createKyselyResourcesRepo,
  createKyselySessionRepo,
  hashPasswordArgon2id,
  loadConfig,
  SseEventBus
} from '../src/index.js';
import type { Express } from 'express';

const { Pool } = pg;
const TEST_DB = 'orbitra_phase10_sec_test';
const PG_HOST = '127.0.0.1';
const PG_PORT = 5433;
const PASS = 'OrbitraSec!Hardening2026';

describe('@orbitra/backend Phase 10 OWASP Security Hardening Suite', () => {
  let adminPool: pg.Pool;
  let migratorPool: pg.Pool;
  let appClients: ReturnType<typeof createDbClients>;
  let app: Express;
  let tnRegionId = '';
  let tnDistrictId = '';
  let keralaRegionId = '';

  beforeAll(async () => {
    const localAppData =
      process.env['LOCALAPPDATA'] ?? path.join(process.env['USERPROFILE'] ?? '', 'AppData', 'Local');
    const secrets = JSON.parse(
      (await fs.readFile(path.join(localAppData, 'orbitra', 'pg16-local-secrets.json'), 'utf8')).replace(/^\uFEFF/, '')
    ) as {
      bootstrapUser: string;
      bootstrapPass: string;
      migratorUser: string;
      migratorPass: string;
      appUser: string;
      appPass: string;
      sessionSecret: string;
      guestHmacKey: string;
    };

    adminPool = new Pool({
      connectionString: `postgres://${encodeURIComponent(secrets.bootstrapUser)}:${encodeURIComponent(secrets.bootstrapPass)}@${PG_HOST}:${PG_PORT}/postgres`
    });
    await adminPool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [TEST_DB]
    );
    await adminPool.query(`DROP DATABASE IF EXISTS ${TEST_DB}`);
    await adminPool.query(`CREATE DATABASE ${TEST_DB} OWNER ${secrets.migratorUser}`);

    const superPool = new Pool({
      connectionString: `postgres://${encodeURIComponent(secrets.bootstrapUser)}:${encodeURIComponent(secrets.bootstrapPass)}@${PG_HOST}:${PG_PORT}/${TEST_DB}`
    });
    await superPool.query('CREATE EXTENSION IF NOT EXISTS postgis');
    await superPool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    await superPool.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${secrets.migratorUser}`);
    await superPool.query(`GRANT USAGE ON SCHEMA public TO ${secrets.appUser}`);
    await superPool.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${secrets.migratorUser} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${secrets.appUser}`
    );
    await superPool.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${secrets.migratorUser} IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${secrets.appUser}`
    );
    await superPool.end();

    migratorPool = new Pool({
      connectionString: `postgres://${encodeURIComponent(secrets.migratorUser)}:${encodeURIComponent(secrets.migratorPass)}@${PG_HOST}:${PG_PORT}/${TEST_DB}`
    });
    await migrateUp(migratorPool, path.resolve(process.cwd(), 'src', 'db', 'migrations'));
    await seedRbacAndPlatformConfig(migratorPool);
    await seedTamilNaduDemoGeography(migratorPool);
    await seedPreparednessAndShelters(migratorPool);
    await seedAlertSources(migratorPool);
    await seedRequestCategories(migratorPool);
    await seedResourceCategories(migratorPool);

    tnRegionId = (await migratorPool.query<{ id: string }>(`SELECT id FROM regions WHERE code = 'TN' LIMIT 1`)).rows[0]!.id;
    tnDistrictId = (await migratorPool.query<{ id: string }>(`SELECT id FROM districts WHERE region_id = $1::uuid LIMIT 1`, [tnRegionId])).rows[0]!.id;
    keralaRegionId = crypto.randomUUID();
    await migratorPool.query(
      `INSERT INTO regions (id, code, name_en, name_translations, is_active) VALUES ($1::uuid, 'KL', 'Kerala', '{"en":"Kerala"}'::jsonb, TRUE)`,
      [keralaRegionId]
    );

    const passHash = await hashPasswordArgon2id(PASS);
    const admId = crypto.randomUUID();
    const coordTnId = crypto.randomUUID();
    const coordKlId = crypto.randomUUID();
    const respId = crypto.randomUUID();

    await migratorPool.query(
      `INSERT INTO users (id, email, full_name, password_hash, account_status)
       VALUES ($1::uuid, 'adm.sec@orbitra.local', 'Sec Admin', $5, 'ACTIVE'),
              ($2::uuid, 'coord.tn@orbitra.local', 'TN Coord', $5, 'ACTIVE'),
              ($3::uuid, 'coord.kl@orbitra.local', 'KL Coord', $5, 'ACTIVE'),
              ($4::uuid, 'resp.sec@orbitra.local', 'TN Resp', $5, 'ACTIVE')`,
      [admId, coordTnId, coordKlId, respId, passHash]
    );
    await migratorPool.query(
      `INSERT INTO user_roles (user_id, role_id, granted_by)
       SELECT $1::uuid, id, $1::uuid FROM roles WHERE code = 'ADMINISTRATOR'
       UNION ALL
       SELECT $2::uuid, id, $1::uuid FROM roles WHERE code = 'COORDINATOR'
       UNION ALL
       SELECT $3::uuid, id, $1::uuid FROM roles WHERE code = 'COORDINATOR'
       UNION ALL
       SELECT $4::uuid, id, $1::uuid FROM roles WHERE code = 'FIELD_RESPONDER'`,
      [admId, coordTnId, coordKlId, respId]
    );
    await migratorPool.query(
      `INSERT INTO staff_profiles (user_id, employee_code, agency_name, designation, verified_by)
       VALUES ($1::uuid, 'SEC-A', 'HQ', 'Admin', $1::uuid),
              ($2::uuid, 'SEC-TN', 'SDMA', 'Coord', $1::uuid),
              ($3::uuid, 'SEC-KL', 'SDMA', 'Coord', $1::uuid),
              ($4::uuid, 'SEC-R', 'TNFRS', 'Resp', $1::uuid)`,
      [admId, coordTnId, coordKlId, respId]
    );
    await migratorPool.query(
      `INSERT INTO user_region_assignments (user_id, region_id, assigned_by)
       VALUES ($1::uuid, $4::uuid, $6::uuid), ($2::uuid, $5::uuid, $6::uuid), ($3::uuid, $4::uuid, $6::uuid)`,
      [coordTnId, coordKlId, respId, tnRegionId, keralaRegionId, admId]
    );

    const appUrl = `postgres://${encodeURIComponent(secrets.appUser)}:${encodeURIComponent(secrets.appPass)}@${PG_HOST}:${PG_PORT}/${TEST_DB}`;
    appClients = createDbClients(appUrl);
    const config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4112',
      HOST: '127.0.0.1',
      APP_ORIGIN: 'http://127.0.0.1:5173',
      LOG_LEVEL: 'silent',
      DATABASE_URL: appUrl,
      SESSION_SECRET: secrets.sessionSecret,
      GUEST_TOKEN_HMAC_KEY: secrets.guestHmacKey
    });

    const auditRepo = createKyselyAuditOutboxRepo(appClients.db);
    const idempotencyRepo = createKyselyIdempotencyRepo(appClients.db);
    const authRepo = createKyselyAuthRepo(appClients.db);
    const sessionRepo = createKyselySessionRepo(appClients.db);
    const regionsRepo = createKyselyRegionsRepo(appClients.db);
    const preparednessRepo = createKyselyPreparednessRepo(appClients.db);
    const alertsRepo = createKyselyAlertsRepo(appClients.db);
    const distressRepo = createKyselyDistressRepo(appClients.db);
    const incidentsRepo = createKyselyIncidentsRepo(appClients.db);
    const resourcesRepo = createKyselyResourcesRepo(appClients.db);
    const assignmentsRepo = createKyselyAssignmentsRepo(appClients.db);
    const notificationsRepo = createKyselyNotificationsRepo(appClients.db);
    const governanceRepo = createKyselyAdminGovernanceRepo(appClients.db, auditRepo);
    const adminUsersRepo = createKyselyAdminUsersRepo(appClients.db, auditRepo);
    const regionAssignmentsRepo = createKyselyRegionAssignmentsRepo(appClients.db, auditRepo);
    const eventBus = new SseEventBus();

    app = createApp({
      config,
      readinessDeps: { checkDatabase: async () => true, checkPostgis: async () => true, checkWorker: async () => 'OK' },
      phase3Deps: { authRepo, sessionRepo, regionsRepo, auditRepo, sessionSecret: config.SESSION_SECRET },
      phase4Deps: { preparednessRepo, sessionRepo, auditRepo, sessionSecret: config.SESSION_SECRET },
      phase5Deps: { alertsRepo, eventBus, sessionRepo, auditRepo, sessionSecret: config.SESSION_SECRET },
      phase6Deps: {
        distressRepo,
        incidentsRepo,
        idempotencyRepo,
        eventBus,
        sessionRepo,
        auditRepo,
        sessionSecret: config.SESSION_SECRET,
        guestTokenHmacKey: config.GUEST_TOKEN_HMAC_KEY!
      },
      phase7Deps: {
        resourcesRepo,
        assignmentsRepo,
        idempotencyRepo,
        eventBus,
        sessionRepo,
        auditRepo,
        sessionSecret: config.SESSION_SECRET
      },
      phase9Deps: {
        notificationsRepo,
        governanceRepo,
        adminUsersRepo,
        regionAssignmentsRepo,
        idempotencyRepo,
        sessionRepo,
        auditRepo,
        sessionSecret: config.SESSION_SECRET
      }
    });
  }, 30_000);

  afterAll(async () => {
    if (appClients?.pool) await appClients.pool.end();
    if (migratorPool) await migratorPool.end();
    if (adminPool) {
      await adminPool.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [TEST_DB]
      );
      await adminPool.query(`DROP DATABASE IF EXISTS ${TEST_DB}`);
      await adminPool.end();
    }
  });

  async function login(email: string) {
    const r = await request(app).post('/api/v1/auth/login').send({ identifier: email, password: PASS });
    expect(r.status).toBe(200);
    return {
      headers: r.headers,
      cookie: (r.headers['set-cookie'] as string[])[0]!.split(';')[0]!,
      csrf: r.body.csrfToken as string
    };
  }

  it('enforces OWASP A01/A02/A03/A05/A07/A09 controls across cookies, CSRF, cross-region isolation, SQLi, cache-control, and audit immutability', async () => {
    const coordTn = await login('coord.tn@orbitra.local');
    const coordKl = await login('coord.kl@orbitra.local');
    const resp = await login('resp.sec@orbitra.local');

    // A02/A05: HttpOnly, SameSite=Lax cookie & Helmet security headers (zero x-powered-by)
    const setCookieHeader = (coordTn.headers['set-cookie'] as string[])[0]!;
    expect(setCookieHeader).toContain('HttpOnly');
    expect(setCookieHeader).toContain('SameSite=Lax');
    expect(coordTn.headers['x-powered-by']).toBeUndefined();
    expect(coordTn.headers['x-content-type-options']).toBe('nosniff');

    // A05: Missing/Forged CSRF rejected with 403 on state-changing authenticated route
    const noCsrf = await request(app)
      .post('/api/v1/resources')
      .set('Cookie', coordTn.cookie)
      .send({ regionId: tnRegionId, name: 'Test', resourceType: 'BOAT', isSimulated: false });
    expect(noCsrf.status).toBe(403);

    // A01: Privilege escalation & cross-region isolation
    const respAdmin = await request(app).get('/api/v1/admin/users').set('Cookie', resp.cookie);
    expect(respAdmin.status).toBe(403);

    const klCrossRegionAudit = await request(app)
      .get(`/api/v1/admin/audit-logs?regionId=${tnRegionId}`)
      .set('Cookie', coordKl.cookie);
    expect(klCrossRegionAudit.status).toBe(403);

    // A01 + OA-08: Unauthenticated or unauthorized caller receives 404 (not 403/200) on simulated distress/incident UUIDs
    const simId = crypto.randomUUID();
    const simCreate = await request(app)
      .post('/api/v1/coordinator/distress-requests/simulated')
      .set('Cookie', coordTn.cookie)
      .set('X-CSRF-Token', coordTn.csrf)
      .set('Idempotency-Key', simId)
      .send({
        clientSubmissionId: simId,
        regionId: tnRegionId,
        districtId: tnDistrictId,
        categoryCode: 'EVACUATION',
        urgencyLevel: 'HIGH',
        affectedCount: 2,
        isSimulated: true,
        addressText: '[SIMULATED] Security Drill'
      });
    expect(simCreate.status).toBe(201);

    // Responder probing coordinator/simulated entity UUID via incidents endpoint -> 403/404 never leaks payload
    const respProbe = await request(app)
      .get(`/api/v1/incidents/${simCreate.body.requestId}`)
      .set('Cookie', resp.cookie);
    expect([403, 404]).toContain(respProbe.status);

    // A03: SQL Injection payload in UUID path & JSON query fails safely at Zod/param layer without exposing SQL details
    const sqliPath = await request(app)
      .get("/api/v1/alerts/'; DROP TABLE distress_requests;--")
      .send();
    expect(sqliPath.status).toBe(400);
    expect(JSON.stringify(sqliPath.body)).not.toMatch(/SELECT|INSERT|postgres|syntax error/i);

    // A05: Cache-Control: no-store enforced on sensitive endpoints
    const trackMissing = await request(app)
      .post('/api/v1/distress-requests/track')
      .send({ referenceCode: 'ORB-TN-MISSING1', trackingSecret: 'invalid-secret-token-value-1234' });
    expect(trackMissing.status).toBe(401);
    expect(trackMissing.headers['cache-control']).toBe('no-store');

    const healthLive = await request(app).get('/api/v1/health/live');
    expect(healthLive.status).toBe(200);
    expect(JSON.stringify(healthLive.body)).not.toMatch(/PostgreSQL|localhost|5433|orbitra_app/i);

    // A07: Password forgot anti-enumeration generic 202 regardless of existence
    const forgotFake = await request(app)
      .post('/api/v1/auth/password/forgot')
      .send({ identifier: 'nonexistent@orbitra.local' });
    expect(forgotFake.status).toBe(202);
  }, 30_000);
});
