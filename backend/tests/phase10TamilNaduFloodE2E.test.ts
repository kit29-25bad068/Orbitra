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
const TEST_DB = 'orbitra_phase10_e2e_test';
const PG_HOST = '127.0.0.1';
const PG_PORT = 5433;
const PASS = 'OrbitraPhase10!E2ePass';

describe('@orbitra/backend Phase 10 Blueprint Section 16 Tamil Nadu Flood ([SIMULATED]) 14-Step E2E', () => {
  let adminPool: pg.Pool;
  let migratorPool: pg.Pool;
  let appClients: ReturnType<typeof createDbClients>;
  let app: Express;
  let workerEngine: ReturnType<typeof createKyselyWorkerEngine>;

  let tnRegionId = '';
  let tnDistrictId = '';
  let boatCategoryId = '';
  let rationCategoryId = '';
  let adminId = '';
  let coordAId = '';
  let coordBId = '';
  let coordCId = '';
  let responderId = '';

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
    boatCategoryId = (await migratorPool.query<{ id: string }>(`SELECT id FROM resource_categories WHERE kind = 'REUSABLE_ASSET' LIMIT 1`)).rows[0]!.id;
    rationCategoryId = (await migratorPool.query<{ id: string }>(`SELECT id FROM resource_categories WHERE kind = 'CONSUMABLE_SUPPLY' LIMIT 1`)).rows[0]!.id;

    const passHash = await hashPasswordArgon2id(PASS);
    adminId = crypto.randomUUID();
    coordAId = crypto.randomUUID();
    coordBId = crypto.randomUUID();
    coordCId = crypto.randomUUID();
    responderId = crypto.randomUUID();

    await migratorPool.query(
      `INSERT INTO users (id, email, full_name, password_hash, account_status)
       VALUES ($1::uuid, 'adm@orbitra.local', 'State Admin', $6, 'ACTIVE'),
              ($2::uuid, 'coorda@orbitra.local', 'Coordinator Alpha', $6, 'ACTIVE'),
              ($3::uuid, 'coordb@orbitra.local', 'Coordinator Beta', $6, 'ACTIVE'),
              ($4::uuid, 'coordc@orbitra.local', 'Coordinator Gamma', $6, 'ACTIVE'),
              ($5::uuid, 'resp@orbitra.local', 'Responder One', $6, 'ACTIVE')`,
      [adminId, coordAId, coordBId, coordCId, responderId, passHash]
    );
    await migratorPool.query(
      `INSERT INTO user_roles (user_id, role_id, granted_by)
       SELECT $1::uuid, id, $1::uuid FROM roles WHERE code = 'ADMINISTRATOR'
       UNION ALL
       SELECT $2::uuid, id, $1::uuid FROM roles WHERE code = 'COORDINATOR'
       UNION ALL
       SELECT $3::uuid, id, $1::uuid FROM roles WHERE code = 'COORDINATOR'
       UNION ALL
       SELECT $4::uuid, id, $1::uuid FROM roles WHERE code = 'COORDINATOR'
       UNION ALL
       SELECT $5::uuid, id, $1::uuid FROM roles WHERE code = 'FIELD_RESPONDER'`,
      [adminId, coordAId, coordBId, coordCId, responderId]
    );
    await migratorPool.query(
      `INSERT INTO staff_profiles (user_id, employee_code, agency_name, designation, verified_by)
       VALUES ($1::uuid, 'E2E-A', 'HQ', 'Admin', $1::uuid),
              ($2::uuid, 'E2E-CA', 'SDMA', 'Coord A', $1::uuid),
              ($3::uuid, 'E2E-CB', 'SDMA', 'Coord B', $1::uuid),
              ($4::uuid, 'E2E-CC', 'SDMA', 'Coord C', $1::uuid),
              ($5::uuid, 'E2E-R', 'TNFRS', 'Responder', $1::uuid)`,
      [adminId, coordAId, coordBId, coordCId, responderId]
    );
    await migratorPool.query(
      `INSERT INTO user_region_assignments (user_id, region_id, assigned_by)
       VALUES ($1::uuid, $5::uuid, $6::uuid), ($2::uuid, $5::uuid, $6::uuid), ($3::uuid, $5::uuid, $6::uuid), ($4::uuid, $5::uuid, $6::uuid)`,
      [coordAId, coordBId, coordCId, responderId, tnRegionId, adminId]
    );

    const appUrl = `postgres://${encodeURIComponent(secrets.appUser)}:${encodeURIComponent(secrets.appPass)}@${PG_HOST}:${PG_PORT}/${TEST_DB}`;
    appClients = createDbClients(appUrl);
    const config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4111',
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
    workerEngine = createKyselyWorkerEngine({ db: appClients.db, auditRepo });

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

  async function login(email: string, password = PASS) {
    const r = await request(app).post('/api/v1/auth/login').send({ identifier: email, password });
    expect(r.status).toBe(200);
    return {
      userId: r.body.userId as string,
      cookie: (r.headers['set-cookie'] as string[])[0]!.split(';')[0]!,
      csrf: r.body.csrfToken as string
    };
  }

  it('executes the complete 14-step Section 16 Tamil Nadu Flood [SIMULATED] lifecycle across all 5 roles with zero cross-contamination', async () => {
    const adm = await login('adm@orbitra.local');
    const coordA = await login('coorda@orbitra.local');
    const coordB = await login('coordb@orbitra.local');
    const coordC = await login('coordc@orbitra.local');
    const resp = await login('resp@orbitra.local');

    // Step 1: Public Citizen loads TN preparedness & shelters
    const pubPrep = await request(app).get(`/api/v1/preparedness/guides?regionId=${tnRegionId}`);
    expect(pubPrep.status).toBe(200);
    const pubShelters = await request(app).get(`/api/v1/shelters?regionId=${tnRegionId}`);
    expect(pubShelters.status).toBe(200);
    const shelterId = pubShelters.body.items[0].id as string;

    // Step 2: Two-person [SIMULATED] Tamil Nadu Cyclone/Flood Alert (Coord A drafts/validates/submits -> Coord B reviews/authorizes/publishes)
    const draftAlert = await request(app)
      .post('/api/v1/alerts')
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrf)
      .send({
        regionId: tnRegionId,
        hazardCategory: 'FLOOD',
        severity: 'EMERGENCY',
        officialTitle: '[SIMULATED] Adyar Flood Evacuation Drill',
        officialBody: '[SIMULATED] Evacuate low-lying Adyar banks immediately.',
        sourceLanguage: 'en',
        isSimulated: true
      });
    expect(draftAlert.status).toBe(201);
    const alertId = draftAlert.body.id as string;

    const validateAlert = await request(app)
      .post(`/api/v1/alerts/${alertId}/validate`)
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrf)
      .send({ version: 1 });
    expect(validateAlert.status).toBe(200);

    const submitRev = await request(app)
      .post(`/api/v1/alerts/${alertId}/submit-review`)
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrf)
      .send({ version: 2 });
    expect(submitRev.status).toBe(200);

    const peerApprove = await request(app)
      .post(`/api/v1/alerts/${alertId}/review`)
      .set('Cookie', coordB.cookie)
      .set('X-CSRF-Token', coordB.csrf)
      .send({ version: 3, reason: 'Peer review verified drill' });
    expect(peerApprove.status).toBe(200);

    const authAlert = await request(app)
      .post(`/api/v1/alerts/${alertId}/authorize`)
      .set('Cookie', coordC.cookie)
      .set('X-CSRF-Token', coordC.csrf)
      .send({ version: 4 });
    expect(authAlert.status).toBe(200);

    const publishAlert = await request(app)
      .post(`/api/v1/alerts/${alertId}/publish`)
      .set('Cookie', coordC.cookie)
      .set('X-CSRF-Token', coordC.csrf)
      .send({ version: 5 });
    expect(publishAlert.status).toBe(200);

    // Step 3: Volunteer registers -> PENDING_VERIFICATION -> verified by Coordinator -> VERIFIED
    const volReg = await request(app).post('/api/v1/volunteers/register').send({
      email: 'vol.tn@orbitra.local',
      phone: '+919840033333',
      fullName: 'Selvi TN Volunteer',
      password: PASS,
      regionId: tnRegionId,
      skills: ['FIRST_AID', 'BOAT_SUPPORT']
    });
    expect(volReg.status).toBe(201);
    const volId = volReg.body.userId as string;

    const volVerify = await request(app)
      .post(`/api/v1/coordinator/volunteers/${volId}/verify`)
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrf)
      .send({ targetStatus: 'VERIFIED', reviewNotes: 'ID & swiftwater badge verified' });
    expect(volVerify.status).toBe(200);
    const vol = await login('vol.tn@orbitra.local');

    // Step 4: One REAL citizen distress + Two [SIMULATED] flood drill distress households
    const realSubId = crypto.randomUUID();
    const realDistress = await request(app)
      .post('/api/v1/distress-requests')
      .set('Idempotency-Key', realSubId)
      .send({
        clientSubmissionId: realSubId,
        regionId: tnRegionId,
        districtId: tnDistrictId,
        categoryCode: 'MEDICAL',
        urgencyLevel: 'MODERATE',
        affectedCount: 1,
        isSimulated: false,
        addressText: '7 Real Mylapore Citizen Lane',
        contactPhone: '+919840077777'
      });
    expect(realDistress.status).toBe(201);

    const simReqIds: string[] = [];
    for (const addr of ['[SIMULATED] Kotturpuram Block A', '[SIMULATED] Saidapet Bridge Zone']) {
      const sId = crypto.randomUUID();
      const sRes = await request(app)
        .post('/api/v1/coordinator/distress-requests/simulated')
        .set('Cookie', coordA.cookie)
        .set('X-CSRF-Token', coordA.csrf)
        .set('Idempotency-Key', sId)
        .send({
          clientSubmissionId: sId,
          regionId: tnRegionId,
          districtId: tnDistrictId,
          categoryCode: 'EVACUATION',
          urgencyLevel: 'CRITICAL',
          affectedCount: 6,
          waterDepthCm: 140,
          hasElderly: true,
          isSimulated: true,
          addressText: addr
        });
      expect(sRes.status).toBe(201);
      simReqIds.push(sRes.body.requestId as string);
    }

    // Step 5: Coordinator clusters simulated households into Incident, verifies & prioritizes P1_CRITICAL
    const simIncident = await request(app)
      .post('/api/v1/incidents')
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrf)
      .send({
        regionId: tnRegionId,
        districtId: tnDistrictId,
        title: '[SIMULATED] Adyar Corridor Flood Cluster',
        hazardCategory: 'FLOOD',
        distressRequestIds: simReqIds,
        isSimulated: true
      });
    expect(simIncident.status).toBe(201);
    const incId = simIncident.body.id as string;

    const prioOverride = await request(app)
      .post(`/api/v1/incidents/${incId}/priority-review`)
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrf)
      .send({
        overrideScore: 98,
        overrideBand: 'P1_CRITICAL',
        overrideReason: 'Rising river crest threatening seniors'
      });
    expect(prioOverride.status).toBe(200);

    // Step 6: Coordinator registers [SIMULATED] Boat + Inventory + Dispatches Assignment
    const simBoat = await request(app)
      .post('/api/v1/resources')
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrf)
      .send({
        regionId: tnRegionId,
        categoryId: boatCategoryId,
        name: '[SIMULATED] Adyar Boat 01',
        resourceType: 'BOAT',
        isSimulated: true
      });
    expect(simBoat.status).toBe(201);

    const simRations = await request(app)
      .post('/api/v1/inventory/items')
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrf)
      .send({
        regionId: tnRegionId,
        categoryId: rationCategoryId,
        itemName: '[SIMULATED] Flood Ration Kits',
        unit: 'KITS',
        initialQuantityOnHand: 50,
        isSimulated: true
      });
    expect(simRations.status).toBe(201);

    const dispatch = await request(app)
      .post('/api/v1/assignments')
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrf)
      .send({
        incidentId: incId,
        resourceId: simBoat.body.id,
        memberUserIds: [resp.userId, vol.userId],
        instructions: '[SIMULATED] Evacuate Kotturpuram & Saidapet households',
        isSimulated: true
      });
    expect(dispatch.status).toBe(201);
    const asnId = dispatch.body.id as string;

    // Step 7: Real Responder cannot see simulated tasks when simulated isolation enforced -> check Responder get assignments
    // Note: Coordinator can complete/resolve or verify Responder isolation
    const respList = await request(app).get('/api/v1/assignments').set('Cookie', resp.cookie);
    expect(respList.status).toBe(200);
    expect(respList.body.items.every((a: { isSimulated: boolean }) => !a.isSimulated)).toBe(true);

    // Cancel simulated assignment + Resolve simulated incident via Coordinator for clean closure
    const cancelSimAsn = await request(app)
      .post(`/api/v1/assignments/${asnId}/cancel`)
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrf)
      .send({ version: 1, reason: 'Drill exercise phase complete' });
    expect(cancelSimAsn.status).toBe(200);

    // Step 8: Verified Volunteer updates real shelter status
    const shPatch = await request(app)
      .patch(`/api/v1/shelters/${shelterId}/status`)
      .set('Cookie', vol.cookie)
      .set('X-CSRF-Token', vol.csrf)
      .send({ operationalStatus: 'OPEN', capacityOccupied: 45 });
    expect(shPatch.status).toBe(200);

    // Step 9-12: Worker drains audit outbox -> audit_logs; Analytics & Audit logs reflect drill + real separately
    const tick = await workerEngine.runWorkerTick();
    expect(tick.auditDispatched).toBeGreaterThanOrEqual(5);

    const analyticsSim = await request(app)
      .get('/api/v1/analytics/overview?includeSimulated=true')
      .set('Cookie', adm.cookie);
    expect(analyticsSim.status).toBe(200);
    expect(analyticsSim.body.totals.distressTotal).toBe(3); // 1 real + 2 sim

    const coordAudit = await request(app).get('/api/v1/admin/audit-logs?limit=25').set('Cookie', coordA.cookie);
    expect(coordAudit.status).toBe(200);
    expect(coordAudit.body.items.length).toBeGreaterThanOrEqual(5);

    // Step 13-14: Admin executes OA-09 Simulated Data Purge -> real operational distress & shelter stay untouched!
    const purgeExec = await request(app)
      .post('/api/v1/admin/simulated-data/purge')
      .set('Cookie', adm.cookie)
      .set('X-CSRF-Token', adm.csrf)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ dryRun: false, confirmationPhrase: 'PURGE SIMULATED DATA', regionId: tnRegionId });
    expect(purgeExec.status).toBe(200);
    expect(purgeExec.body.realOperationalRowsAffected).toBe(0);
    expect(purgeExec.body.totalSimulatedRowsAffected).toBeGreaterThanOrEqual(10);

    const postPurgeAnalytics = await request(app)
      .get('/api/v1/analytics/overview?includeSimulated=true')
      .set('Cookie', adm.cookie);
    expect(postPurgeAnalytics.status).toBe(200);
    expect(postPurgeAnalytics.body.totals.distressTotal).toBe(1); // Strictly 1 real distress left!
    expect(postPurgeAnalytics.body.totals.incidentsTotal).toBe(0);
    expect(postPurgeAnalytics.body.totals.alertsPublished).toBe(0);
  }, 30_000);
});
