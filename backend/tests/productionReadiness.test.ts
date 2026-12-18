import express from 'express';
import path from 'node:path';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { provisionIsolatedPgTestDb } from './helpers/pgTestHarness.js';
import { createApp, resolveTrustProxySetting } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { bootstrapInitialAdministrator } from '../src/db/bootstrapAdmin.js';
import { migrateUp } from '../src/db/migrate.js';
import { createDbClients } from '../src/db/pool.js';
import {
  seedAlertSources,
  seedPreparednessAndShelters,
  seedRbacAndPlatformConfig,
  seedRequestCategories,
  seedResourceCategories,
  seedTamilNaduDemoGeography
} from '../src/db/seed.js';
import {
  createKyselyAuditOutboxRepo,
  createKyselyAuthRepo,
  createKyselyCitizensRepo,
  createKyselyDistressRepo,
  createKyselyIdempotencyRepo,
  createKyselyIncidentsRepo,
  createKyselyRegionsRepo,
  createKyselySessionRepo,
  SseEventBus
} from '../src/index.js';
import { AdaptiveDualKeyRateLimiter } from '../src/modules/distress/index.js';

const TEST_DB = 'orbitra_prod_readiness_test';

describe('@orbitra/backend Production Deployment Readiness & Remediation (Live PG16)', () => {
  let adminPool: pg.Pool;
  let migratorPool: pg.Pool;
  let appClients: ReturnType<typeof createDbClients>;
  let appUrl = '';
  let sessionSecret = '';
  let guestHmacKey = '';
  let tnDistrictId = '';

  beforeAll(async () => {
    const provisioned = await provisionIsolatedPgTestDb(TEST_DB);
    adminPool = provisioned.adminPool;
    migratorPool = provisioned.migratorPool;
    appUrl = provisioned.appUrl;
    sessionSecret = provisioned.secrets.sessionSecret;
    guestHmacKey = provisioned.secrets.guestHmacKey;

    const migDir = path.resolve(process.cwd(), 'src', 'db', 'migrations');
    await migrateUp(migratorPool, migDir);
    appClients = createDbClients(appUrl);
    appClients.pool.on('error', () => {});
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

  it('rejects initial administrator bootstrap before RBAC seed, seeds safely with zero active admins, provisions first admin with Argon2id + audit log, and blocks duplicate bootstrap', async () => {
    // 1. Fails cleanly before RBAC roles are seeded
    await expect(
      bootstrapInitialAdministrator(appClients.db, {
        email: 'first.admin@orbitra.org',
        fullName: 'Initial Admin',
        password: 'Bootstrap!Strong#Password2026'
      })
    ).rejects.toMatchObject({ code: 'RBAC_NOT_SEEDED' });

    // 2. Seed reference catalogs and verify ZERO active users / administrators exist
    await seedRbacAndPlatformConfig(migratorPool);
    await seedTamilNaduDemoGeography(migratorPool, { skipSyntheticBoundary: false });
    await seedPreparednessAndShelters(migratorPool);
    await seedAlertSources(migratorPool);
    await seedRequestCategories(migratorPool);
    await seedResourceCategories(migratorPool);

    const distRow = await migratorPool.query<{ id: string }>(
      `SELECT id FROM districts WHERE code = 'TN-CHN-DEMO' LIMIT 1`
    );
    tnDistrictId = distRow.rows[0]!.id;

    const activeUsersCount = await migratorPool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM users WHERE account_status = 'ACTIVE'`
    );
    expect(Number(activeUsersCount.rows[0]!.cnt)).toBe(0);

    const adminRoleUsersCount = await migratorPool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt
       FROM user_roles ur
       INNER JOIN roles r ON r.id = ur.role_id
       WHERE r.code = 'ADMINISTRATOR'`
    );
    expect(Number(adminRoleUsersCount.rows[0]!.cnt)).toBe(0);

    // 3. Reject weak password on bootstrap
    await expect(
      bootstrapInitialAdministrator(appClients.db, {
        email: 'first.admin@orbitra.org',
        fullName: 'Initial Admin',
        password: 'weak'
      })
    ).rejects.toThrow();

    // 4. Provision initial administrator cleanly
    const bootstrapped = await bootstrapInitialAdministrator(appClients.db, {
      email: 'First.Admin@Orbitra.org',
      fullName: 'Initial Platform Admin',
      password: 'Bootstrap!Strong#Password2026'
    });
    expect(bootstrapped.email).toBe('first.admin@orbitra.org');
    expect(bootstrapped.role).toBe('ADMINISTRATOR');

    // Verify stored hash is Argon2id (never plaintext) and audit outbox recorded event without secret
    const dbUser = await migratorPool.query<{ password_hash: string }>(
      `SELECT password_hash FROM users WHERE id = $1::uuid`,
      [bootstrapped.userId]
    );
    expect(dbUser.rows[0]!.password_hash.startsWith('$argon2id$')).toBe(true);

    const auditRow = await migratorPool.query<{ action_code: string; metadata_json: Record<string, unknown> }>(
      `SELECT action_code, metadata_json FROM audit_outbox WHERE aggregate_id = $1::uuid ORDER BY created_at DESC LIMIT 1`,
      [bootstrapped.userId]
    );
    expect(auditRow.rows[0]!.action_code).toBe('ADMIN_BOOTSTRAP_PROVISIONED');
    expect(JSON.stringify(auditRow.rows[0]!.metadata_json)).not.toContain('Bootstrap!Strong');

    // 5. Reject second bootstrap attempt once an ACTIVE ADMINISTRATOR exists
    await expect(
      bootstrapInitialAdministrator(appClients.db, {
        email: 'second.admin@orbitra.org',
        fullName: 'Second Admin',
        password: 'Another!Strong#Password2026'
      })
    ).rejects.toMatchObject({ code: 'ADMIN_BOOTSTRAP_ALREADY_EXISTS' });
  });

  it('excludes synthetic PENDING_LICENSING_DO_NOT_USE_PROD GIS boundary from production jurisdiction lookup and skips insertion when skipSyntheticBoundary=true', async () => {
    const regionsRepo = createKyselyRegionsRepo(appClients.db);

    // Chennai center inside synthetic BBOX (80.18..80.32, 12.95..13.15) MUST return null under default production-safe lookup
    const defaultMatch = await regionsRepo.findContainingJurisdiction(13.0827, 80.2707);
    expect(defaultMatch).toBeNull();

    // Only explicit allowUnlicensedDemo=true matches dev placeholder
    const devMatch = await regionsRepo.findContainingJurisdiction(13.0827, 80.2707, {
      allowUnlicensedDemo: true
    });
    expect(devMatch).not.toBeNull();
    expect(devMatch?.districtId).toBe(tnDistrictId);

    // An explicitly approved licensed boundary (e.g., ODBL) IS matched by default lookup
    await migratorPool.query(
      `UPDATE geographic_boundaries
       SET license_type = 'ODBL', source_name = 'OSM_TN_VERIFIED'
       WHERE district_id = $1::uuid`,
      [tnDistrictId]
    );
    const licensedMatch = await regionsRepo.findContainingJurisdiction(13.0827, 80.2707);
    expect(licensedMatch?.districtId).toBe(tnDistrictId);

    // skipSyntheticBoundary omits boundary row cleanly when starting from clean table
    await migratorPool.query(`DELETE FROM geographic_boundaries WHERE district_id = $1::uuid`, [tnDistrictId]);
    await seedTamilNaduDemoGeography(migratorPool, { skipSyntheticBoundary: true });
    const countAfterProdSeed = await migratorPool.query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM geographic_boundaries`
    );
    expect(Number(countAfterProdSeed.rows[0]!.cnt)).toBe(0);
  });

  it('configures bounded Express trust proxy safely, isolates rate-limit subnets behind Vercel+Render hops, and enforces Secure+SameSite=Lax cookies with CORS & CSRF', async () => {
    // 1. Validate trust proxy setting resolver (never returns `true`)
    expect(resolveTrustProxySetting({ NODE_ENV: 'test', TRUST_PROXY_HOPS: undefined, TRUST_PROXY_CIDRS: undefined })).toBe(0);
    expect(resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: undefined, TRUST_PROXY_CIDRS: undefined })).toBe(1);
    expect(resolveTrustProxySetting({ NODE_ENV: 'production', TRUST_PROXY_HOPS: 2, TRUST_PROXY_CIDRS: undefined })).toBe(2);
    expect(
      resolveTrustProxySetting({
        NODE_ENV: 'production',
        TRUST_PROXY_HOPS: 2,
        TRUST_PROXY_CIDRS: '127.0.0.1/32, 10.0.0.0/8'
      })
    ).toEqual(['127.0.0.1/32', '10.0.0.0/8']);

    // 2. Verify proxy hop IP resolution & rate limiting isolation
    const capturedIps: Array<string | undefined> = [];
    const limiter = new AdaptiveDualKeyRateLimiter({ maxPerDevice: 5, maxPerSubnet: 2, windowMs: 60_000 });

    const buildAppWithHops = (hops: number, cookieSecure = true) => {
      const cfg = loadConfig({
        NODE_ENV: 'production',
        PORT: '4000',
        HOST: '0.0.0.0',
        APP_ORIGIN: 'https://orbitra-citizen.vercel.app',
        ALLOWED_ORIGINS:
          'https://orbitra-citizen.vercel.app,https://orbitra-volunteer.vercel.app,https://orbitra-coordinator.vercel.app,https://orbitra-responder.vercel.app,https://orbitra-administrator.vercel.app',
        COOKIE_SECURE: cookieSecure ? 'true' : 'false',
        TRUST_PROXY_HOPS: String(hops),
        LOG_LEVEL: 'silent',
        DATABASE_URL: appUrl,
        SESSION_SECRET: sessionSecret,
        GUEST_TOKEN_HMAC_KEY: guestHmacKey
      });
      const authRepo = createKyselyAuthRepo(appClients.db);
      const sessionRepo = createKyselySessionRepo(appClients.db);
      const auditRepo = createKyselyAuditOutboxRepo(appClients.db);
      const regionsRepo = createKyselyRegionsRepo(appClients.db);
      const distressRepo = createKyselyDistressRepo(appClients.db);
      const incidentsRepo = createKyselyIncidentsRepo(appClients.db);
      const idempotencyRepo = createKyselyIdempotencyRepo(appClients.db);
      const citizensRepo = createKyselyCitizensRepo(appClients.db);
      const eventBus = new SseEventBus();

      const application = createApp({
        config: cfg,
        readinessDeps: {
          checkDatabase: async () => true,
          checkPostgis: async () => true,
          checkWorker: async () => 'OK'
        },
        phase3Deps: { authRepo, sessionRepo, regionsRepo, auditRepo, sessionSecret },
        citizensRepo,
        phase6Deps: {
          distressRepo,
          incidentsRepo,
          idempotencyRepo,
          eventBus,
          sessionRepo,
          auditRepo,
          sessionSecret,
          guestTokenHmacKey: guestHmacKey
        }
      });

      const probeApp = express();
      probeApp.set('trust proxy', resolveTrustProxySetting(cfg));
      probeApp.get('/api/v1/health/ip-probe', (req, res) => {
        capturedIps.push(req.ip);
        limiter.consumeOrThrow({
          routeKey: `probe_${hops}`,
          ip: req.ip,
          deviceToken: req.header('X-Client-Device-Token')
        });
        res.status(200).json({ ip: req.ip });
      });
      return { application, probeApp };
    };

    // hops=0 ignores spoofed X-Forwarded-For entirely
    const { probeApp: appZero } = buildAppWithHops(0);
    const r0 = await request(appZero)
      .get('/api/v1/health/ip-probe')
      .set('X-Forwarded-For', '203.0.113.99');
    expect(r0.status).toBe(200);
    expect(r0.body.ip).not.toBe('203.0.113.99');

    // hops=1 trusts 1 proxy hop (Render) -> ignores leftmost client-spoofed IP 198.51.100.77, picks 203.0.113.10
    const { probeApp: appOne } = buildAppWithHops(1);
    const r1 = await request(appOne)
      .get('/api/v1/health/ip-probe')
      .set('X-Forwarded-For', '198.51.100.77, 203.0.113.10');
    expect(r1.status).toBe(200);
    expect(r1.body.ip).toBe('203.0.113.10');

    // hops=2 trusts 2 proxy hops (Vercel Edge + Render) -> ignores spoofed 9.9.9.9, isolates distinct citizen subnets
    const { application: appTwo, probeApp: probeTwo } = buildAppWithHops(2);
    const c1a = await request(probeTwo)
      .get('/api/v1/health/ip-probe')
      .set('X-Forwarded-For', '9.9.9.9, 198.51.100.10, 76.76.21.10')
      .set('X-Client-Device-Token', 'dev-1');
    const c1b = await request(probeTwo)
      .get('/api/v1/health/ip-probe')
      .set('X-Forwarded-For', '9.9.9.9, 198.51.100.11, 76.76.21.10')
      .set('X-Client-Device-Token', 'dev-2');
    const c1c = await request(probeTwo)
      .get('/api/v1/health/ip-probe')
      .set('X-Forwarded-For', '9.9.9.9, 198.51.100.12, 76.76.21.10')
      .set('X-Client-Device-Token', 'dev-3');
    // Citizen subnet 198.51.100.0/24 hits maxPerSubnet=2 on 3rd request
    expect(c1a.status).toBe(200);
    expect(c1a.body.ip).toBe('198.51.100.10');
    expect(c1b.status).toBe(200);
    expect(c1c.status).toBe(429);

    // Distinct citizen subnet 203.0.113.55 behind same Vercel+Render proxy is NOT blocked!
    const c2 = await request(probeTwo)
      .get('/api/v1/health/ip-probe')
      .set('X-Forwarded-For', '203.0.113.55, 76.76.21.10')
      .set('X-Client-Device-Token', 'dev-4');
    expect(c2.status).toBe(200);
    expect(c2.body.ip).toBe('203.0.113.55');

    // Also verify createApp itself applies trust proxy setting (1 in prod default, 2 when TRUST_PROXY_HOPS=2)
    expect(appTwo.get('trust proxy')).toBe(2);

    // 3. Verify CORS allowlist for all 5 Vercel portals & Secure + SameSite=Lax + HttpOnly session lifecycle
    const allowedOriginRes = await request(appTwo)
      .get('/api/v1/health/ready')
      .set('Origin', 'https://orbitra-administrator.vercel.app');
    expect(allowedOriginRes.status).toBe(200);
    expect(allowedOriginRes.headers['access-control-allow-origin']).toBe(
      'https://orbitra-administrator.vercel.app'
    );
    expect(allowedOriginRes.headers['access-control-allow-credentials']).toBe('true');

    const disallowedOriginRes = await request(appTwo)
      .get('/api/v1/health/ready')
      .set('Origin', 'https://evil-untrusted.example.com');
    expect(disallowedOriginRes.headers['access-control-allow-origin']).toBeUndefined();

    // Verify login issues Secure; HttpOnly; SameSite=Lax; Path=/api/v1 cookie & CSRF protects logout
    const loginRes = await request(appTwo)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-Proto', 'https')
      .send({
        identifier: 'first.admin@orbitra.org',
        password: 'Bootstrap!Strong#Password2026'
      });
    expect(loginRes.status).toBe(200);
    const setCookies = loginRes.headers['set-cookie'] as unknown as string[];
    expect(setCookies[0]).toContain('orb_sid=');
    expect(setCookies[0]).toContain('HttpOnly');
    expect(setCookies[0]).toContain('Secure');
    expect(setCookies[0]).toContain('SameSite=Lax');
    expect(setCookies[0]).toContain('Path=/api/v1');

    const cookie = setCookies[0]!.split(';')[0]!;
    const csrf = loginRes.body.csrfToken as string;

    // Authenticated GET /auth/session works with cookie forwarded (simulating same-origin Vercel /api proxy)
    const sessionRes = await request(appTwo).get('/api/v1/auth/session').set('Cookie', cookie);
    expect(sessionRes.status).toBe(200);
    expect(sessionRes.body.role).toBe('ADMINISTRATOR');

    // CSRF rejected when X-CSRF-Token omitted on POST /auth/logout
    const noCsrfLogout = await request(appTwo).post('/api/v1/auth/logout').set('Cookie', cookie);
    expect(noCsrfLogout.status).toBe(403);

    // Valid CSRF logout succeeds & clears cookie
    const okLogout = await request(appTwo)
      .post('/api/v1/auth/logout')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrf);
    expect(okLogout.status).toBe(204);
  });
});
