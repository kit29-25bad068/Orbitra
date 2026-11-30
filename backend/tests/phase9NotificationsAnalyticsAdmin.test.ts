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
  createKyselyWorkerEngine,
  hashPasswordArgon2id,
  loadConfig,
  SseEventBus
} from '../src/index.js';
import type { Express } from 'express';

const { Pool } = pg;
const TEST_DB = 'orbitra_phase9_test';
const PG_HOST = '127.0.0.1';
const PG_PORT = 5433;
const STAFF_PASS = 'OrbitraPhase9!Pass2026';

describe('@orbitra/backend Phase 9 Notifications, Worker Engine, Analytics & Administration (Live PG16)', () => {
  let adminPool: pg.Pool;
  let migratorPool: pg.Pool;
  let appClients: ReturnType<typeof createDbClients>;
  let app: Express;
  let workerEngine: ReturnType<typeof createKyselyWorkerEngine>;
  let tnRegionId = '';
  let tnDistrictId = '';
  let adminUserId = '';
  let coordUserId = '';
  let responderUserId = '';

  beforeAll(async () => {
    const localAppData =
      process.env['LOCALAPPDATA'] ?? path.join(process.env['USERPROFILE'] ?? '', 'AppData', 'Local');
    const secretsPath = path.join(localAppData, 'orbitra', 'pg16-local-secrets.json');
    const secrets = JSON.parse((await fs.readFile(secretsPath, 'utf8')).replace(/^\uFEFF/, '')) as {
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

    const migUrl = `postgres://${encodeURIComponent(secrets.migratorUser)}:${encodeURIComponent(secrets.migratorPass)}@${PG_HOST}:${PG_PORT}/${TEST_DB}`;
    migratorPool = new Pool({ connectionString: migUrl });
    const migDir = path.resolve(process.cwd(), 'src', 'db', 'migrations');
    await migrateUp(migratorPool, migDir);
    await seedRbacAndPlatformConfig(migratorPool);
    await seedTamilNaduDemoGeography(migratorPool);
    await seedPreparednessAndShelters(migratorPool);
    await seedAlertSources(migratorPool);
    await seedRequestCategories(migratorPool);
    await seedResourceCategories(migratorPool);

    const regRow = await migratorPool.query<{ id: string }>(
      `SELECT id FROM regions WHERE code = 'TN' LIMIT 1`
    );
    tnRegionId = regRow.rows[0]!.id;
    const distRow = await migratorPool.query<{ id: string }>(
      `SELECT id FROM districts WHERE region_id = $1::uuid LIMIT 1`,
      [tnRegionId]
    );
    tnDistrictId = distRow.rows[0]!.id;

    const passHash = await hashPasswordArgon2id(STAFF_PASS);
    adminUserId = crypto.randomUUID();
    coordUserId = crypto.randomUUID();
    responderUserId = crypto.randomUUID();

    await migratorPool.query(
      `INSERT INTO users (id, email, full_name, password_hash, account_status)
       VALUES ($1::uuid, 'admin.p9@orbitra.local', 'Platform Admin', $2, 'ACTIVE'),
              ($3::uuid, 'coord.p9@orbitra.local', 'Region Coordinator', $2, 'ACTIVE'),
              ($4::uuid, 'resp.p9@orbitra.local', 'Field Responder', $2, 'ACTIVE')`,
      [adminUserId, passHash, coordUserId, responderUserId]
    );
    await migratorPool.query(
      `INSERT INTO user_roles (user_id, role_id, granted_by)
       SELECT $1::uuid, id, $1::uuid FROM roles WHERE code = 'ADMINISTRATOR'
       UNION ALL
       SELECT $2::uuid, id, $1::uuid FROM roles WHERE code = 'COORDINATOR'
       UNION ALL
       SELECT $3::uuid, id, $1::uuid FROM roles WHERE code = 'FIELD_RESPONDER'`,
      [adminUserId, coordUserId, responderUserId]
    );
    await migratorPool.query(
      `INSERT INTO staff_profiles (user_id, employee_code, agency_name, designation, verified_by)
       VALUES ($1::uuid, 'P9-ADM', 'ORBITRA HQ', 'Admin', $1::uuid),
              ($2::uuid, 'P9-CRD', 'TN SDMA', 'Coordinator', $1::uuid),
              ($3::uuid, 'P9-RSP', 'TN Fire', 'Responder', $1::uuid)`,
      [adminUserId, coordUserId, responderUserId]
    );
    await migratorPool.query(
      `INSERT INTO user_region_assignments (user_id, region_id, assigned_by)
       VALUES ($1::uuid, $2::uuid, $3::uuid), ($4::uuid, $2::uuid, $3::uuid)`,
      [coordUserId, tnRegionId, adminUserId, responderUserId]
    );

    const appUrl = `postgres://${encodeURIComponent(secrets.appUser)}:${encodeURIComponent(secrets.appPass)}@${PG_HOST}:${PG_PORT}/${TEST_DB}`;
    appClients = createDbClients(appUrl);
    const config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4099',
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

    workerEngine = createKyselyWorkerEngine({
      db: appClients.db,
      auditRepo,
      handlers: {
        FAIL_JOB: async () => {
          throw new Error('Synthetic postgres://user:secret@host/db error for user@example.com +919840012345');
        },
        SUCCEED_JOB: async () => undefined
      }
    });

    app = createApp({
      config,
      readinessDeps: {
        checkDatabase: async () => true,
        checkPostgis: async () => true,
        checkWorker: async () => workerEngine.getHealthCheckState()
      },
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
    workerEngine?.stop();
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

  async function loginAs(email: string) {
    const res = await request(app).post('/api/v1/auth/login').send({ identifier: email, password: STAFF_PASS });
    expect(res.status).toBe(200);
    const rawCookie = (res.headers['set-cookie'] as string[])[0]!;
    return { cookie: rawCookie.split(';')[0]!, csrf: res.body.csrfToken as string };
  }

  it('enforces Notifications + SMS_DEFERRED, Analytics PII-free + simulation gating, Admin OA-02 & OA-09 purge, DLQ redaction, Config guardrails, and Worker DB-F05/retention/immutability', async () => {
    const coord = await loginAs('coord.p9@orbitra.local');
    const admin = await loginAs('admin.p9@orbitra.local');
    const responder = await loginAs('resp.p9@orbitra.local');

    // 1. Create one real distress request and one simulated distress drill
    const realSubId = crypto.randomUUID();
    const realReq = await request(app)
      .post('/api/v1/distress-requests')
      .set('Idempotency-Key', realSubId)
      .send({
        clientSubmissionId: realSubId,
        regionId: tnRegionId,
        districtId: tnDistrictId,
        categoryCode: 'EVACUATION',
        urgencyLevel: 'HIGH',
        affectedCount: 3,
        isSimulated: false,
        addressText: '100 Real Citizen St',
        contactPhone: '+919840055555',
        contactName: 'Ramesh RealCitizen'
      });
    expect(realReq.status).toBe(201);

    const simSub2 = crypto.randomUUID();
    const simOk = await request(app)
      .post('/api/v1/coordinator/distress-requests/simulated')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .set('Idempotency-Key', simSub2)
      .send({
        clientSubmissionId: simSub2,
        regionId: tnRegionId,
        districtId: tnDistrictId,
        categoryCode: 'EVACUATION',
        urgencyLevel: 'MODERATE',
        affectedCount: 5,
        isSimulated: true,
        addressText: '[SIMULATED] Drill Camp 9'
      });
    expect(simOk.status).toBe(201);

    // Wait briefly for fire-and-forget notification writes
    await new Promise((r) => setTimeout(r, 100));

    // 2. Notifications: IN_APP DELIVERED + SMS_DEFERRED DEFERRED_DISABLED + includeSimulated isolation + markRead
    const coordNotifs = await request(app)
      .get('/api/v1/notifications?includeSimulated=true')
      .set('Cookie', coord.cookie);
    expect(coordNotifs.status).toBe(200);
    expect(coordNotifs.body.items.length).toBeGreaterThanOrEqual(2);
    expect(coordNotifs.body.items.some((n: { channel: string; deliveryStatus: string }) => n.channel === 'SMS_DEFERRED' && n.deliveryStatus === 'DEFERRED_DISABLED')).toBe(true);

    // Responder lacks simulation:read -> forbidden on includeSimulated=true
    const respSimNotifs = await request(app)
      .get('/api/v1/notifications?includeSimulated=true')
      .set('Cookie', responder.cookie);
    expect(respSimNotifs.status).toBe(403);

    const firstRealNotif = coordNotifs.body.items.find((n: { isSimulated: boolean }) => !n.isSimulated);
    expect(firstRealNotif).toBeDefined();
    const markReadRes = await request(app)
      .post(`/api/v1/notifications/${firstRealNotif.id}/read`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({});
    expect(markReadRes.status).toBe(200);
    expect(markReadRes.body.readAt).toBeTruthy();

    // 3. Analytics Overview: strictly PII-free + simulation:read opt-in gating
    const analyticsReal = await request(app)
      .get('/api/v1/analytics/overview')
      .set('Cookie', coord.cookie);
    expect(analyticsReal.status).toBe(200);
    expect(analyticsReal.body.totals.distressTotal).toBe(1);
    expect(JSON.stringify(analyticsReal.body)).not.toContain('Ramesh RealCitizen');
    expect(JSON.stringify(analyticsReal.body)).not.toContain('9840055555');

    const analyticsWithSim = await request(app)
      .get('/api/v1/analytics/overview?includeSimulated=true')
      .set('Cookie', admin.cookie);
    expect(analyticsWithSim.status).toBe(200);
    expect(analyticsWithSim.body.totals.distressTotal).toBe(2);

    const respAnalytics = await request(app)
      .get('/api/v1/analytics/overview')
      .set('Cookie', responder.cookie);
    expect(respAnalytics.status).toBe(403);

    // 4. Admin OA-02 User Create (sessionCreated: false, ZERO Set-Cookie) + PATCH suspension + Region Assignments
    const createdUserRes = await request(app)
      .post('/api/v1/admin/users')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrf)
      .send({
        email: 'newcoord.p9@orbitra.local',
        fullName: 'New Provisioned Coordinator',
        password: 'VeryStrongPassword#2026',
        role: 'COORDINATOR',
        regionIds: [tnRegionId]
      });
    expect(createdUserRes.status).toBe(201);
    expect(createdUserRes.body.sessionCreated).toBe(false);
    expect(createdUserRes.headers['set-cookie']).toBeUndefined();

    const patchSuspend = await request(app)
      .patch(`/api/v1/admin/users/${createdUserRes.body.user.id}`)
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrf)
      .send({ accountStatus: 'SUSPENDED' });
    expect(patchSuspend.status).toBe(200);
    expect(patchSuspend.body.accountStatus).toBe('SUSPENDED');

    const assignList = await request(app)
      .get('/api/v1/admin/regions/assignments')
      .set('Cookie', admin.cookie);
    expect(assignList.status).toBe(200);
    expect(assignList.body.items.length).toBeGreaterThanOrEqual(2);

    // 5. Worker Engine: SKIP LOCKED, retries -> DEAD_LETTER + DLQ redaction, DB-F05 idempotency preservation, audit dispatch + immutability
    const failingJobId = await workerEngine.enqueueJob({
      jobType: 'FAIL_JOB',
      payload: { test: true },
      maxAttempts: 2
    });
    expect(failingJobId).toBeTruthy();

    // Seed one expired idempotency record AND one inventory movement idempotency record (DB-F05)
    await migratorPool.query(
      `INSERT INTO idempotency_records
       (idempotency_key, endpoint_key, actor_scope, request_hash, status, response_status, response_body_json, expires_at)
       VALUES
       ($1::uuid, 'POST:/api/v1/distress-requests', 'PUBLIC', repeat('a', 64), 'COMPLETED', 201, '{}'::jsonb, now() - interval '1 hour'),
       ($2::uuid, 'POST:/api/v1/inventory/movements', $3, repeat('b', 64), 'COMPLETED', 201, '{}'::jsonb, now() - interval '1 hour')`,
      [crypto.randomUUID(), crypto.randomUUID(), `STAFF_USER:${coordUserId}`]
    );

    // Run worker ticks until FAIL_JOB hits DEAD_LETTER
    const tick1 = await workerEngine.runWorkerTick();
    expect(tick1.idempotencyCleaned).toBe(1); // Only distress idempotency pruned; inventory movement preserved!
    await migratorPool.query(`UPDATE background_jobs SET run_after = now() - interval '1 second' WHERE id = $1::uuid`, [failingJobId]);
    const tick2 = await workerEngine.runWorkerTick();
    expect(tick2.jobsDeadLettered).toBe(1);
    expect(workerEngine.getHealthCheckState()).toBe('OK');

    const invIdemLeft = await migratorPool.query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM idempotency_records WHERE endpoint_key = 'POST:/api/v1/inventory/movements'`
    );
    expect(invIdemLeft.rows[0]!.c).toBe(1);

    // DLQ Endpoint returns redacted error message without DB URI, email, or phone
    const dlqRes = await request(app).get('/api/v1/admin/jobs/dlq').set('Cookie', admin.cookie);
    expect(dlqRes.status).toBe(200);
    expect(dlqRes.body.items.length).toBeGreaterThanOrEqual(1);
    expect(dlqRes.body.items[0].lastErrorRedacted).toContain('[REDACTED_DB_URI]');
    expect(dlqRes.body.items[0].lastErrorRedacted).not.toContain('postgres://');
    expect(dlqRes.body.items[0].lastErrorRedacted).not.toContain('9840012345');

    // Audit Logs immutable check + API read
    const auditRes = await request(app).get('/api/v1/admin/audit-logs?limit=20').set('Cookie', admin.cookie);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.items.length).toBeGreaterThanOrEqual(1);

    await expect(
      migratorPool.query(`DELETE FROM audit_logs WHERE id = $1`, [auditRes.body.items[0].id])
    ).rejects.toThrow(/append-only/i);

    // 6. System Config guardrails (AI_ENABLED=false, SMS_ENABLED=false cannot be toggled true)
    const badCfg = await request(app)
      .patch('/api/v1/admin/config')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrf)
      .send({ aiEnabled: true });
    expect(badCfg.status).toBe(422);

    const okCfg = await request(app)
      .patch('/api/v1/admin/config')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrf)
      .send({ shelterStaleHours: 8 });
    expect(okCfg.status).toBe(200);
    expect(okCfg.body.aiEnabled).toBe(false);
    expect(okCfg.body.smsEnabled).toBe(false);
    expect(okCfg.body.shelterStaleHours).toBe(8);

    // 7. OA-09 Simulated Data Purge: dryRun + wrong phrase rejected + real rows strictly untouched
    const badPurge = await request(app)
      .post('/api/v1/admin/simulated-data/purge')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrf)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ dryRun: false, confirmationPhrase: 'WRONG' });
    expect(badPurge.status).toBe(422);

    const dryPurge = await request(app)
      .post('/api/v1/admin/simulated-data/purge')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrf)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ dryRun: true, regionId: null });
    expect(dryPurge.status).toBe(200);
    expect(dryPurge.body.dryRun).toBe(true);
    expect(dryPurge.body.totalSimulatedRowsAffected).toBeGreaterThanOrEqual(1);
    expect(dryPurge.body.auditEventId).toBeNull();

    const execPurge = await request(app)
      .post('/api/v1/admin/simulated-data/purge')
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrf)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ dryRun: false, confirmationPhrase: 'PURGE SIMULATED DATA', regionId: null });
    expect(execPurge.status).toBe(200);
    expect(execPurge.body.realOperationalRowsAffected).toBe(0);
    expect(execPurge.body.totalSimulatedRowsAffected).toBeGreaterThanOrEqual(1);
    expect(execPurge.body.auditEventId).toBeTruthy();

    // Real distress request still exists cleanly while simulated row was purged
    const postPurgeAnalytics = await request(app)
      .get('/api/v1/analytics/overview?includeSimulated=true')
      .set('Cookie', admin.cookie);
    expect(postPurgeAnalytics.status).toBe(200);
    expect(postPurgeAnalytics.body.totals.distressTotal).toBe(1);

    // 8. 90-day Retention Anonymization Sweep preserves audit_logs & request_access_tokens while scrubbing distress PII
    await migratorPool.query(
      `UPDATE distress_requests
       SET status = 'CLOSED', closed_at = now() - interval '95 days', retention_anchor_at = now() - interval '95 days'
       WHERE id = $1::uuid`,
      [realReq.body.requestId]
    );
    const anonTick = await workerEngine.runWorkerTick();
    expect(anonTick.distressAnonymized).toBe(1);

    const scrubbedRow = await migratorPool.query<{
      contact_phone: string | null;
      contact_name: string | null;
      address_text: string | null;
      anonymized_at: Date | null;
    }>(`SELECT contact_phone, contact_name, address_text, anonymized_at FROM distress_requests WHERE id = $1::uuid`, [
      realReq.body.requestId
    ]);
    expect(scrubbedRow.rows[0]!.contact_phone).toBeNull();
    expect(scrubbedRow.rows[0]!.contact_name).toBeNull();
    expect(scrubbedRow.rows[0]!.address_text).toBeNull();
    expect(scrubbedRow.rows[0]!.anonymized_at).not.toBeNull();

    const tokenStillExists = await migratorPool.query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM request_access_tokens WHERE distress_request_id = $1::uuid`,
      [realReq.body.requestId]
    );
    expect(tokenStillExists.rows[0]!.c).toBe(1);
  }, 30_000);
});
