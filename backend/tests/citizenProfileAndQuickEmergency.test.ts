import crypto from 'node:crypto';
import path from 'node:path';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { provisionIsolatedPgTestDb } from './helpers/pgTestHarness.js';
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
  createKyselyCitizensRepo,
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

const TEST_DB = 'orbitra_citizen_profile_test';
const ADMIN_PASS = 'OrbitraAdmin!Pass2026';
const CITIZEN_PASS = 'CitizenSafe!Pass2026';
const CITIZEN_NEW_PASS = 'CitizenRotated!Pass2026';

describe('Citizen Emergency Profile & Quick Emergency Integration (Live PG16 + PostGIS)', () => {
  let adminPool: pg.Pool;
  let migratorPool: pg.Pool;
  let appClients: ReturnType<typeof createDbClients>;
  let app: Express;
  let tnRegionId = '';
  let tnDistrictId = '';

  beforeAll(async () => {
    const provisioned = await provisionIsolatedPgTestDb(TEST_DB);
    const { secrets, appUrl } = provisioned;
    adminPool = provisioned.adminPool;
    migratorPool = provisioned.migratorPool;
    await migrateUp(migratorPool, path.resolve(process.cwd(), 'src', 'db', 'migrations'));
    await seedRbacAndPlatformConfig(migratorPool);
    await seedTamilNaduDemoGeography(migratorPool);
    await seedPreparednessAndShelters(migratorPool);
    await seedAlertSources(migratorPool);
    await seedRequestCategories(migratorPool);
    await seedResourceCategories(migratorPool);

    tnRegionId = (
      await migratorPool.query<{ id: string }>(`SELECT id FROM regions WHERE code = 'TN' LIMIT 1`)
    ).rows[0]!.id;
    tnDistrictId = (
      await migratorPool.query<{ id: string }>(
        `SELECT id FROM districts WHERE region_id = $1::uuid LIMIT 1`,
        [tnRegionId]
      )
    ).rows[0]!.id;

    const passHash = await hashPasswordArgon2id(ADMIN_PASS);
    const admId = crypto.randomUUID();
    const coordId = crypto.randomUUID();
    await migratorPool.query(
      `INSERT INTO users (id, email, full_name, password_hash, account_status)
       VALUES ($1::uuid, 'adm.cit@orbitra.local', 'Citizen Admin', $3, 'ACTIVE'),
              ($2::uuid, 'coord.cit@orbitra.local', 'Citizen Coord', $3, 'ACTIVE')`,
      [admId, coordId, passHash]
    );
    await migratorPool.query(
      `INSERT INTO user_roles (user_id, role_id, granted_by)
       SELECT $1::uuid, id, $1::uuid FROM roles WHERE code = 'ADMINISTRATOR'
       UNION ALL
       SELECT $2::uuid, id, $1::uuid FROM roles WHERE code = 'COORDINATOR'`,
      [admId, coordId]
    );
    await migratorPool.query(
      `INSERT INTO staff_profiles (user_id, employee_code, agency_name, designation, verified_by)
       VALUES ($1::uuid, 'CIT-ADM', 'HQ', 'Admin', $1::uuid),
              ($2::uuid, 'CIT-CRD', 'SDMA', 'Coord', $1::uuid)`,
      [admId, coordId]
    );
    await migratorPool.query(
      `INSERT INTO user_region_assignments (user_id, region_id, assigned_by)
       VALUES ($1::uuid, $2::uuid, $3::uuid)`,
      [coordId, tnRegionId, admId]
    );

    appClients = createDbClients(appUrl);
    appClients.pool.on('error', () => {});
    const config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4114',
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
    const citizensRepo = createKyselyCitizensRepo(appClients.db);
    const eventBus = new SseEventBus();

    app = createApp({
      config,
      readinessDeps: { checkDatabase: async () => true, checkPostgis: async () => true, checkWorker: async () => 'OK' },
      citizensRepo,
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
        citizensRepo,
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

  async function loginAs(identifier: string, password: string) {
    const res = await request(app).post('/api/v1/auth/login').send({ identifier, password });
    expect(res.status).toBe(200);
    const cookie = (res.headers['set-cookie'] as string[])[0]!.split(';')[0]!;
    return { cookie, body: res.body as { csrfToken: string; userId: string; role: string; mustChangePassword?: boolean } };
  }

  it('supports optional Citizen registration, mobile login, RBAC isolation, and duplicate checks', async () => {
    const regMismatch = await request(app).post('/api/v1/citizens/register').send({
      fullName: 'Meera Sundar',
      phone: '9876543210',
      email: 'meera@example.org',
      password: CITIZEN_PASS,
      confirmPassword: 'Different!Password2026',
      consentAccepted: true
    });
    expect(regMismatch.status).toBe(422);

    const regRes = await request(app).post('/api/v1/citizens/register').send({
      fullName: 'Meera Sundar',
      phone: '98765 43210',
      email: 'Meera@Example.org',
      password: CITIZEN_PASS,
      confirmPassword: CITIZEN_PASS,
      consentAccepted: true
    });
    expect(regRes.status).toBe(201);
    expect(regRes.headers['cache-control']).toBe('no-store');
    expect(regRes.body.session.role).toBe('CITIZEN');
    expect(regRes.body.profile.phone).toBe('+919876543210');
    expect(regRes.body.profile.email).toBe('meera@example.org');

    const citizenCookie = (regRes.headers['set-cookie'] as string[])[0]!.split(';')[0]!;
    const csrfToken = regRes.body.session.csrfToken as string;

    // Password must never be stored in plaintext
    const dbUser = await migratorPool.query<{ password_hash: string }>(
      `SELECT password_hash FROM users WHERE id = $1::uuid`,
      [regRes.body.session.userId]
    );
    expect(dbUser.rows[0]!.password_hash).toContain('$argon2id$');
    expect(dbUser.rows[0]!.password_hash).not.toContain(CITIZEN_PASS);

    // Duplicate phone rejected with 409
    const dupPhone = await request(app).post('/api/v1/citizens/register').send({
      fullName: 'Duplicate Phone',
      phone: '+91 9876543210',
      password: CITIZEN_PASS,
      confirmPassword: CITIZEN_PASS,
      consentAccepted: true
    });
    expect(dupPhone.status).toBe(409);

    // Role isolation: CITIZEN cannot access admin, coordinator, or volunteer routes
    const adminProbe = await request(app).get('/api/v1/admin/users').set('Cookie', citizenCookie);
    expect(adminProbe.status).toBe(403);
    const coordProbe = await request(app).get('/api/v1/coordinator/distress-requests').set('Cookie', citizenCookie);
    expect(coordProbe.status).toBe(403);
    const volProbe = await request(app).get('/api/v1/volunteers/me').set('Cookie', citizenCookie);
    expect(volProbe.status).toBe(403);

    // Role isolation: COORDINATOR cannot access /api/v1/citizens/me/profile
    const coordSession = await loginAs('coord.cit@orbitra.local', ADMIN_PASS);
    const citProfileAsCoord = await request(app)
      .get('/api/v1/citizens/me/profile')
      .set('Cookie', coordSession.cookie);
    expect(citProfileAsCoord.status).toBe(403);

    // Citizen can logout and log back in via local 10-digit mobile number
    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', citizenCookie)
      .set('X-CSRF-Token', csrfToken);
    expect(logoutRes.status).toBe(204);

    const mobileLogin = await loginAs('9876543210', CITIZEN_PASS);
    expect(mobileLogin.body.role).toBe('CITIZEN');
  });

  it('manages profile, consent, honest deletion requests, and PostGIS saved locations with strict ownership', async () => {
    const citA = await request(app).post('/api/v1/citizens/register').send({
      fullName: 'Karthik Rajan',
      phone: '9840011223',
      email: 'karthik@example.org',
      password: CITIZEN_PASS,
      confirmPassword: CITIZEN_PASS,
      consentAccepted: true
    });
    expect(citA.status).toBe(201);
    const cookieA = (citA.headers['set-cookie'] as string[])[0]!.split(';')[0]!;
    const csrfA = citA.body.session.csrfToken as string;

    const citB = await request(app).post('/api/v1/citizens/register').send({
      fullName: 'Divya Priya',
      phone: '9840099887',
      email: 'divya@example.org',
      password: CITIZEN_PASS,
      confirmPassword: CITIZEN_PASS,
      consentAccepted: true
    });
    expect(citB.status).toBe(201);
    const cookieB = (citB.headers['set-cookie'] as string[])[0]!.split(';')[0]!;
    const csrfB = citB.body.session.csrfToken as string;

    // CSRF required on profile patch
    const missingCsrf = await request(app)
      .patch('/api/v1/citizens/me/profile')
      .set('Cookie', cookieA)
      .send({ householdMemberCount: 4 });
    expect(missingCsrf.status).toBe(403);

    const updatedProfile = await request(app)
      .patch('/api/v1/citizens/me/profile')
      .set('Cookie', cookieA)
      .set('X-CSRF-Token', csrfA)
      .send({
        householdMemberCount: 4,
        residenceType: 'APARTMENT'
      });
    expect(updatedProfile.status).toBe(200);
    expect(updatedProfile.body.householdMemberCount).toBe(4);
    expect(updatedProfile.body.residenceType).toBe('APARTMENT');

    // Saved HOME & WORK locations
    const homeLoc = await request(app)
      .post('/api/v1/citizens/me/locations')
      .set('Cookie', cookieA)
      .set('X-CSRF-Token', csrfA)
      .send({
        locationType: 'HOME',
        label: 'Adyar Home',
        addressText: '12 Gandhi Nagar, Adyar',
        landmarkText: 'Near Water Tank',
        lat: 13.0067,
        lng: 80.2565,
        isPrimaryHome: true,
        isPrimaryWork: false
      });
    expect(homeLoc.status).toBe(201);
    expect(homeLoc.body.isPrimaryHome).toBe(true);

    const workLoc = await request(app)
      .post('/api/v1/citizens/me/locations')
      .set('Cookie', cookieA)
      .set('X-CSRF-Token', csrfA)
      .send({
        locationType: 'WORK',
        label: 'Guindy Office',
        addressText: 'Plot 5, Guindy Industrial Estate',
        lat: 13.0102,
        lng: 80.2155,
        isPrimaryHome: false,
        isPrimaryWork: true
      });
    expect(workLoc.status).toBe(201);

    // Cross-citizen ownership check: Citizen B cannot patch or delete Citizen A's saved location
    const crossPatch = await request(app)
      .patch(`/api/v1/citizens/me/locations/${homeLoc.body.id}`)
      .set('Cookie', cookieB)
      .set('X-CSRF-Token', csrfB)
      .send({ label: 'Hijacked' });
    expect(crossPatch.status).toBe(404);

    const crossDelete = await request(app)
      .delete(`/api/v1/citizens/me/locations/${homeLoc.body.id}`)
      .set('Cookie', cookieB)
      .set('X-CSRF-Token', csrfB);
    expect(crossDelete.status).toBe(404);

    // Consent update & honest retention-aware deletion request
    const consentRes = await request(app)
      .post('/api/v1/citizens/me/consent')
      .set('Cookie', cookieB)
      .set('X-CSRF-Token', csrfB)
      .send({ consentType: 'HOUSEHOLD_PROFILE', granted: true, consentVersion: '1.0' });
    expect(consentRes.status).toBe(200);

    const delRes = await request(app)
      .post('/api/v1/citizens/me/deletion-request')
      .set('Cookie', cookieB)
      .set('X-CSRF-Token', csrfB)
      .send({ reason: 'Testing DPDP retention transparency' });
    expect(delRes.status).toBe(202);
    expect(delRes.body.status).toBe('RECORDED_PENDING_RETENTION_REVIEW');
    expect(delRes.body.message).toContain('retention');
  });

  it('enforces Admin-assisted account recovery and mandatory password rotation on next login', async () => {
    const reg = await request(app).post('/api/v1/citizens/register').send({
      fullName: 'Anitha Vel',
      phone: '9443322110',
      email: 'anitha@example.org',
      password: CITIZEN_PASS,
      confirmPassword: CITIZEN_PASS,
      consentAccepted: true
    });
    expect(reg.status).toBe(201);
    const citizenId = reg.body.session.userId as string;

    // Anti-enumeration on unknown and known identifiers
    const recUnknown = await request(app).post('/api/v1/citizens/recovery-request').send({
      identifier: 'nobody@example.org'
    });
    expect(recUnknown.status).toBe(202);

    const recKnown = await request(app).post('/api/v1/citizens/recovery-request').send({
      identifier: '9443322110',
      contactHint: 'Called local helpdesk'
    });
    expect(recKnown.status).toBe(202);
    expect(recKnown.body.recoveryMethod).toBe('ADMIN_ASSISTED_VERIFICATION');

    const admin = await loginAs('adm.cit@orbitra.local', ADMIN_PASS);
    const queue = await request(app)
      .get('/api/v1/admin/citizens/recovery-requests')
      .set('Cookie', admin.cookie);
    expect(queue.status).toBe(200);
    expect(queue.body.items.some((x: { userId: string }) => x.userId === citizenId)).toBe(true);

    const issued = await request(app)
      .post(`/api/v1/admin/citizens/${citizenId}/recovery-token`)
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.body.csrfToken)
      .send({
        verificationMethod: 'IN_PERSON_ID_CHECK',
        verificationNotes: 'Verified Aadhaar last-4 and household landmark.'
      });
    expect(issued.status).toBe(201);
    expect(typeof issued.body.recoveryToken).toBe('string');
    expect(issued.body.mustChangePassword).toBe(true);

    // Next login before reset reports mustChangePassword = true (enforced on admin recovery issue)
    const preResetLogin = await loginAs('anitha@example.org', CITIZEN_PASS);
    expect(preResetLogin.body.mustChangePassword).toBe(true);

    // Citizen completes password reset with single-use token
    const resetRes = await request(app).post('/api/v1/auth/password/reset').send({
      resetToken: issued.body.recoveryToken,
      newPassword: CITIZEN_NEW_PASS
    });
    expect(resetRes.status).toBe(200);

    // Re-use of same token fails
    const replayReset = await request(app).post('/api/v1/auth/password/reset').send({
      resetToken: issued.body.recoveryToken,
      newPassword: CITIZEN_NEW_PASS
    });
    expect(replayReset.status).toBe(400);

    const postResetLogin = await loginAs('anitha@example.org', CITIZEN_NEW_PASS);
    expect(postResetLogin.body.mustChangePassword).toBe(false);

    // Citizen can also proactively change password via /me/password
    const finalPass = 'AnithaFinal!Pass2026';
    const changePw = await request(app)
      .post('/api/v1/citizens/me/password')
      .set('Cookie', postResetLogin.cookie)
      .set('X-CSRF-Token', postResetLogin.body.csrfToken)
      .send({
        currentPassword: CITIZEN_NEW_PASS,
        newPassword: finalPass,
        confirmPassword: finalPass
      });
    expect(changePw.status).toBe(200);

    const cleanLogin = await loginAs('anitha@example.org', finalPass);
    expect(cleanLogin.body.mustChangePassword).toBe(false);
  });

  it('preserves Guest reporting + /track while supporting Quick Emergency LIVE_GPS / SAVED_HOME / VOICE_TRANSCRIPT & strict history ownership', async () => {
    // 1. Unauthenticated guest submission remains untouched
    const guestIdem = crypto.randomUUID();
    const guestSub = await request(app)
      .post('/api/v1/distress-requests')
      .set('Idempotency-Key', guestIdem)
      .send({
        clientSubmissionId: guestIdem,
        regionId: tnRegionId,
        districtId: tnDistrictId,
        categoryCode: 'EVACUATION',
        urgencyLevel: 'MODERATE',
        affectedCount: 2,
        addressText: 'Anna Salai Sub-way',
        locationSource: 'MANUAL',
        inputMode: 'QUICK_TEXT'
      });
    expect(guestSub.status).toBe(201);

    const guestTrack = await request(app)
      .post('/api/v1/distress-requests/track')
      .send({
        referenceCode: guestSub.body.referenceCode,
        trackingSecret: guestSub.body.trackingSecret
      });
    expect(guestTrack.status).toBe(200);
    expect(guestTrack.body.referenceCode).toBe(guestSub.body.referenceCode);

    // 2. Logged-in Citizen A submits Quick Emergency with LIVE_GPS + VOICE_TRANSCRIPT + consented profile snapshot
    const regA = await request(app).post('/api/v1/citizens/register').send({
      fullName: 'Senthil Nathan',
      phone: '9841200011',
      password: CITIZEN_PASS,
      confirmPassword: CITIZEN_PASS,
      consentAccepted: true
    });
    const cookieA = (regA.headers['set-cookie'] as string[])[0]!.split(';')[0]!;
    const csrfA = regA.body.session.csrfToken as string;
    await request(app)
      .patch('/api/v1/citizens/me/profile')
      .set('Cookie', cookieA)
      .set('X-CSRF-Token', csrfA)
      .send({ householdMemberCount: 5, residenceType: 'INDIVIDUAL_HOUSE' });

    const gpsTimestamp = new Date().toISOString();
    const citIdem = crypto.randomUUID();
    const citASub = await request(app)
      .post('/api/v1/distress-requests')
      .set('Cookie', cookieA)
      .set('Idempotency-Key', citIdem)
      .send({
        clientSubmissionId: citIdem,
        regionId: tnRegionId,
        districtId: tnDistrictId,
        categoryCode: 'MEDICAL',
        urgencyLevel: 'HIGH',
        affectedCount: 5,
        location: { lat: 13.0827, lng: 80.2707, accuracyMeters: 14 },
        locationSource: 'LIVE_GPS',
        gpsCapturedAt: gpsTimestamp,
        inputMode: 'VOICE_TRANSCRIPT',
        includeProfileHouseholdContext: true,
        notes: 'Four of us on first floor, floodwater rising.'
      });
    expect(citASub.status).toBe(201);

    // Verify snapshot & location provenance stored in DB
    const dbRow = await migratorPool.query<{
      location_source: string;
      input_mode: string;
      submitted_by_user_id: string | null;
      profile_snapshot_json: Record<string, unknown> | null;
    }>(
      `SELECT location_source, input_mode, submitted_by_user_id, profile_snapshot_json
       FROM distress_requests WHERE id = $1::uuid`,
      [citASub.body.requestId]
    );
    expect(dbRow.rows[0]!.location_source).toBe('LIVE_GPS');
    expect(dbRow.rows[0]!.input_mode).toBe('VOICE_TRANSCRIPT');
    expect(dbRow.rows[0]!.submitted_by_user_id).toBe(regA.body.session.userId);
    expect(dbRow.rows[0]!.profile_snapshot_json).not.toBeNull();
    expect(dbRow.rows[0]!.profile_snapshot_json!['householdMemberCount']).toBe(5);

    // 3. History ownership isolation: Citizen B cannot see Citizen A's or guest's requests
    const regB = await request(app).post('/api/v1/citizens/register').send({
      fullName: 'Bala Murugan',
      phone: '9841200022',
      password: CITIZEN_PASS,
      confirmPassword: CITIZEN_PASS,
      consentAccepted: true
    });
    const cookieB = (regB.headers['set-cookie'] as string[])[0]!.split(';')[0]!;

    const histA = await request(app).get('/api/v1/citizens/me/distress-requests').set('Cookie', cookieA);
    expect(histA.status).toBe(200);
    expect(histA.body.items).toHaveLength(1);
    expect(histA.body.items[0].referenceCode).toBe(citASub.body.referenceCode);
    expect(histA.body.items[0].locationSource).toBe('LIVE_GPS');
    expect(histA.body.items[0].inputMode).toBe('VOICE_TRANSCRIPT');

    const histB = await request(app).get('/api/v1/citizens/me/distress-requests').set('Cookie', cookieB);
    expect(histB.status).toBe(200);
    expect(histB.body.items).toHaveLength(0);
  });
});
