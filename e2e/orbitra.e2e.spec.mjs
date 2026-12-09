/* global process, URL, window, indexedDB */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { test, expect, request as pwRequest } from '@playwright/test';
import pg from 'pg';
import {
  loadConfig,
  createApp,
  createKyselyAuditOutboxRepo,
  createKyselyIdempotencyRepo,
  createKyselyAlertsRepo,
  createKyselyAssignmentsRepo,
  createKyselyAuthRepo,
  createKyselySessionRepo,
  createKyselyDistressRepo,
  createKyselyIncidentsRepo,
  createKyselyPreparednessRepo,
  createKyselyRegionsRepo,
  createKyselyResourcesRepo,
  SseEventBus,
  hashPasswordArgon2id
} from '../backend/dist/index.js';
import { createDbClients } from '../backend/dist/db/pool.js';
import { migrateUp } from '../backend/dist/db/migrate.js';
import {
  seedAlertSources,
  seedPreparednessAndShelters,
  seedRbacAndPlatformConfig,
  seedRequestCategories,
  seedResourceCategories,
  seedTamilNaduDemoGeography
} from '../backend/dist/db/seed.js';

const { Pool } = pg;

const E2E_DB = 'orbitra_e2e_test';
const PG_HOST = '127.0.0.1';
const PG_PORT = 5433;
const E2E_PASS = 'OrbitraE2e!Pass2026';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml'
};

let adminPool;
let appDbClients;
let apiServer;
let uiProxyServer;
let uiOrigin = '';
let apiPort = 0;

let coordUserId;
let responderUserId;
let tnRegionId;

async function startUiProxyServer() {
  const distDir = path.resolve(process.cwd(), 'frontend', 'dist');

  uiProxyServer = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (reqUrl.pathname.startsWith('/api/')) {
      const proxyReq = http.request(
        {
          hostname: '127.0.0.1',
          port: apiPort,
          path: reqUrl.pathname + reqUrl.search,
          method: req.method,
          headers: req.headers
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode ?? 500, proxyRes.headers);
          proxyRes.pipe(res);
        }
      );
      proxyReq.on('error', (err) => {
        res.writeHead(502);
        res.end(String(err));
      });
      req.pipe(proxyReq);
      return;
    }

    const relPath = reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname.replace(/^\/+/, '');
    const safePath = path.normalize(path.join(distDir, relPath));
    const targetFile = safePath.startsWith(distDir) ? safePath : path.join(distDir, 'index.html');
    try {
      const data = await fs.readFile(targetFile);
      const ext = path.extname(targetFile);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
      res.end(data);
    } catch {
      const indexHtml = await fs.readFile(path.join(distDir, 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(indexHtml);
    }
  });

  await new Promise((resolve) => uiProxyServer.listen(0, '127.0.0.1', resolve));
  const uiAddr = uiProxyServer.address();
  const uiPort = typeof uiAddr === 'object' && uiAddr ? uiAddr.port : 4100;
  uiOrigin = `http://127.0.0.1:${uiPort}`;
}

test.describe('ORBITRA Real-Browser E2E Gate (Chromium Chrome + Live Express + Live PG16 PostGIS)', () => {
  test.beforeAll(async () => {
    const localAppData = process.env.LOCALAPPDATA ?? path.join(process.env.USERPROFILE ?? '', 'AppData', 'Local');
    const secretsPath = path.join(localAppData, 'orbitra', 'pg16-local-secrets.json');
    const secretsRaw = (await fs.readFile(secretsPath, 'utf8')).replace(/^\uFEFF/, '');
    const secrets = JSON.parse(secretsRaw);

    const adminUrl = `postgres://${encodeURIComponent(secrets.bootstrapUser)}:${encodeURIComponent(secrets.bootstrapPass)}@${PG_HOST}:${PG_PORT}/postgres`;
    adminPool = new Pool({ connectionString: adminUrl });
    await adminPool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [E2E_DB]
    );
    await adminPool.query(`DROP DATABASE IF EXISTS ${E2E_DB}`);
    await adminPool.query(`CREATE DATABASE ${E2E_DB} OWNER ${secrets.migratorUser}`);

    const migratorUrl = `postgres://${encodeURIComponent(secrets.migratorUser)}:${encodeURIComponent(secrets.migratorPass)}@${PG_HOST}:${PG_PORT}/${E2E_DB}`;
    const e2eSuperPool = new Pool({
      connectionString: `postgres://${encodeURIComponent(secrets.bootstrapUser)}:${encodeURIComponent(secrets.bootstrapPass)}@${PG_HOST}:${PG_PORT}/${E2E_DB}`
    });
    await e2eSuperPool.query('CREATE EXTENSION IF NOT EXISTS postgis');
    await e2eSuperPool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    await e2eSuperPool.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${secrets.migratorUser}`);
    await e2eSuperPool.query(`GRANT USAGE ON SCHEMA public TO ${secrets.appUser}`);
    await e2eSuperPool.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${secrets.migratorUser} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${secrets.appUser}`
    );
    await e2eSuperPool.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${secrets.migratorUser} IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${secrets.appUser}`
    );
    await e2eSuperPool.end();

    const migratorPool = new Pool({ connectionString: migratorUrl });
    const migClient = {
      query: (sql, params) => migratorPool.query(sql, params)
    };
    const migrationsDir = path.resolve(process.cwd(), 'backend', 'src', 'db', 'migrations');
    try {
      await migrateUp(migClient, migrationsDir);
      await seedRbacAndPlatformConfig(migClient);
      await seedTamilNaduDemoGeography(migClient);
      const regRes = await migratorPool.query(`SELECT id FROM regions WHERE code = 'TN' LIMIT 1`);
      tnRegionId = regRes.rows[0].id;
      await seedPreparednessAndShelters(migClient);
      await seedAlertSources(migClient);
      await seedRequestCategories(migClient);
      await seedResourceCategories(migClient);

      // Seed Coordinator + Field Responder staff users
      const passHash = await hashPasswordArgon2id(E2E_PASS);
      coordUserId = crypto.randomUUID();
      responderUserId = crypto.randomUUID();

      await migratorPool.query(
        `INSERT INTO users (id, email, full_name, password_hash, account_status)
         VALUES ($1::uuid, 'coord.e2e@orbitra.local', 'Meena E2E Coordinator', $2, 'ACTIVE'),
                ($3::uuid, 'resp.e2e@orbitra.local', 'Karthik E2E Responder', $2, 'ACTIVE')`,
        [coordUserId, passHash, responderUserId]
      );
      await migratorPool.query(
        `INSERT INTO user_roles (user_id, role_id, granted_by)
         SELECT $1::uuid, id, $1::uuid FROM roles WHERE code = 'COORDINATOR'
         UNION ALL
         SELECT $2::uuid, id, $1::uuid FROM roles WHERE code = 'FIELD_RESPONDER'`,
        [coordUserId, responderUserId]
      );
      await migratorPool.query(
        `INSERT INTO staff_profiles (user_id, employee_code, agency_name, designation, verified_by)
         VALUES ($1::uuid, 'E2E-CRD-01', 'TN SDMA', 'District Coordinator', $1::uuid),
                ($2::uuid, 'E2E-RSP-01', 'TN Fire & Rescue', 'Swiftwater Responder', $1::uuid)`,
        [coordUserId, responderUserId]
      );
      await migratorPool.query(
        `INSERT INTO user_region_assignments (user_id, region_id, assigned_by)
         VALUES ($1::uuid, $2::uuid, $1::uuid), ($3::uuid, $2::uuid, $1::uuid)`,
        [coordUserId, tnRegionId, responderUserId]
      );
    } finally {
      await migratorPool.end();
    }

    const appUrl = `postgres://${encodeURIComponent(secrets.appUser)}:${encodeURIComponent(secrets.appPass)}@${PG_HOST}:${PG_PORT}/${E2E_DB}`;
    appDbClients = createDbClients(appUrl);

    await startUiProxyServer();
    const finalConfig = loadConfig({
      NODE_ENV: 'test',
      PORT: '4101',
      HOST: '127.0.0.1',
      APP_ORIGIN: uiOrigin,
      LOG_LEVEL: 'error',
      DATABASE_URL: appUrl,
      SESSION_SECRET: secrets.sessionSecret,
      GUEST_TOKEN_HMAC_KEY: secrets.guestHmacKey
    });

    const auditRepo = createKyselyAuditOutboxRepo(appDbClients.db);
    const idempotencyRepo = createKyselyIdempotencyRepo(appDbClients.db);
    const authRepo = createKyselyAuthRepo(appDbClients.db);
    const sessionRepo = createKyselySessionRepo(appDbClients.db);
    const regionsRepo = createKyselyRegionsRepo(appDbClients.db);
    const preparednessRepo = createKyselyPreparednessRepo(appDbClients.db);
    const alertsRepo = createKyselyAlertsRepo(appDbClients.db);
    const distressRepo = createKyselyDistressRepo(appDbClients.db);
    const incidentsRepo = createKyselyIncidentsRepo(appDbClients.db);
    const resourcesRepo = createKyselyResourcesRepo(appDbClients.db);
    const assignmentsRepo = createKyselyAssignmentsRepo(appDbClients.db);
    const eventBus = new SseEventBus();

    const app = createApp({
      config: finalConfig,
      readinessDeps: {
        checkDatabase: async () => {
          await appDbClients.pool.query('SELECT 1');
          return true;
        },
        checkPostgis: async () => {
          await appDbClients.pool.query('SELECT PostGIS_Version()');
          return true;
        },
        checkWorker: async () => 'OK'
      },
      phase3Deps: {
        authRepo,
        sessionRepo,
        regionsRepo,
        auditRepo,
        sessionSecret: finalConfig.SESSION_SECRET
      },
      phase4Deps: {
        preparednessRepo,
        sessionRepo,
        auditRepo,
        sessionSecret: finalConfig.SESSION_SECRET
      },
      phase5Deps: {
        alertsRepo,
        eventBus,
        sessionRepo,
        auditRepo,
        sessionSecret: finalConfig.SESSION_SECRET
      },
      phase6Deps: {
        distressRepo,
        incidentsRepo,
        idempotencyRepo,
        eventBus,
        sessionRepo,
        auditRepo,
        sessionSecret: finalConfig.SESSION_SECRET,
        guestTokenHmacKey: finalConfig.GUEST_TOKEN_HMAC_KEY
      },
      phase7Deps: {
        resourcesRepo,
        assignmentsRepo,
        idempotencyRepo,
        eventBus,
        sessionRepo,
        auditRepo,
        sessionSecret: finalConfig.SESSION_SECRET
      }
    });

    await new Promise((resolve) => {
      apiServer = http.createServer(app);
      apiServer.listen(0, '127.0.0.1', resolve);
    });
    const addr = apiServer.address();
    apiPort = typeof addr === 'object' && addr ? addr.port : apiPort;
  });

  test.afterAll(async () => {
    if (uiProxyServer) {
      uiProxyServer.closeAllConnections?.();
      await new Promise((r) => uiProxyServer.close(() => r()));
    }
    if (apiServer) {
      apiServer.closeAllConnections?.();
      await new Promise((r) => apiServer.close(() => r()));
    }
    if (appDbClients?.pool) await appDbClients.pool.end();
    if (adminPool) {
      await adminPool.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [E2E_DB]
      );
      await adminPool.query(`DROP DATABASE IF EXISTS ${E2E_DB}`);
      await adminPool.end();
    }
  });

  test('executes full citizen offline distress recovery, guest tracking/relative append, coordinator incident/priority/dispatch, and responder 409 offline cache purge in real Chrome', async ({
    page,
    context
  }) => {
    await page.goto(uiOrigin);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ta');

    // Switch to English & verify PG16/PostGIS live readiness + regions load
    await page.locator('#orbitra-language-select').selectOption('en');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByLabel('Operational Region', { exact: true })).toContainText('Tamil Nadu', {
      timeout: 10_000
    });
    await page.getByRole('navigation', { name: 'Citizen Shell Navigation' }).getByRole('link', { name: 'Request Help' }).click();
    await expect(page.locator('#distress-report-section').getByLabel('Districts in Region')).toContainText(
      'Chennai',
      { timeout: 10_000 }
    );

    // 1. Offline Distress Queue -> Reconnect Auto-Sync -> Secret Display -> Reload & Guest Tracker + Relative Append
    await context.setOffline(true);
    await expect(page.getByText('Saved on device only — NOT yet received by rescue center.')).toBeVisible();

    const distressSection = page.locator('#distress-report-section');
    await distressSection.getByPlaceholder('Street / neighborhood').fill('22 Marina Loop, Chennai');
    await distressSection.getByPlaceholder('Nearby temple / school / junction').fill('Near Light House');
    await distressSection.getByRole('button', { name: /Next: Category/i }).click();
    await distressSection.getByLabel('Need Category').selectOption('EVACUATION');
    await distressSection.getByLabel('Urgency Level').selectOption('HIGH');
    await distressSection.getByRole('button', { name: /Next: People/i }).click();
    await distressSection.getByLabel('Affected People').fill('2');
    await distressSection.getByRole('button', { name: /Next: Contact/i }).click();
    await distressSection.getByRole('button', { name: /Next: Review/i }).click();
    await distressSection.getByRole('button', { name: 'Request Emergency Help' }).click();

    await expect(distressSection.getByText(/Queued Offline Help Requests/i)).toBeVisible();

    // Ensure trackingSecret is NEVER in localStorage
    const lsBeforeReconnect = await page.evaluate(() => JSON.stringify(window.localStorage));
    expect(lsBeforeReconnect).not.toContain('ORB-TN');

    // Reconnect -> automatically flushes IndexedDB outbox to live PG16 + AES-256-GCM sealed storage
    await context.setOffline(false);
    const receiptRegion = page.getByRole('region', { name: /Save Your Tracking Code & Secret Key Now/i });
    await expect(receiptRegion).toBeVisible({ timeout: 15_000 });

    const refCode = (await receiptRegion.locator('dd').nth(0).innerText()).trim();
    const secret = (await receiptRegion.locator('dd').nth(1).innerText()).trim();
    expect(refCode).toMatch(/^ORB-TN-/);
    expect(secret.length).toBeGreaterThan(20);

    // Reload browser page -> verify Service Worker/IDB resilience + Guest Tracking + Relative Append
    await page.reload();
    await page.locator('#orbitra-language-select').selectOption('en');
    await page.getByRole('navigation', { name: 'Citizen Shell Navigation' }).getByRole('link', { name: 'Track Request' }).click();

    const trackerSection = page.locator('#track-request-section');
    await trackerSection.getByLabel('Reference Code').fill(refCode);
    await trackerSection.getByLabel('Tracking Secret').fill(secret);
    await trackerSection.getByRole('button', { name: 'Check Status' }).click();

    await expect(trackerSection.getByText('RECEIVED')).toBeVisible();
    await trackerSection.getByLabel('Update Note').fill('Water rising near first floor');
    await trackerSection.getByRole('button', { name: 'Send Update' }).click();
    await expect(trackerSection.getByText(/Water rising near first floor/)).toBeVisible();

    // 2. Coordinator Sign-In, Distress Triage, Incident Create/Verify/Priority Override, Resource & Assignment Dispatch
    await page.getByRole('navigation', { name: 'Citizen Shell Navigation' }).getByRole('link', { name: 'Staff Portals' }).click();
    await page.getByRole('button', { name: /Coordinator Login/i }).click();
    const authSection = page.locator('section[aria-labelledby="auth-heading"]');
    await authSection.getByLabel(/Email or Phone/i).fill('coord.e2e@orbitra.local');
    await authSection.getByLabel(/^Password$/i).fill(E2E_PASS);
    await authSection.getByRole('button', { name: /Sign In/i }).click();

    await expect(page.locator('section[aria-labelledby="coord-incidents-heading"]')).toBeVisible({ timeout: 10_000 });

    const consoleSection = page.locator('section[aria-labelledby="coord-incidents-heading"]');
    await expect(consoleSection.getByText(refCode)).toBeVisible({ timeout: 10_000 });

    // Select distress row & create Incident
    await consoleSection.getByRole('checkbox', { name: new RegExp(refCode) }).check();
    await consoleSection.getByPlaceholder('Incident operational title').fill('Marina Flood Cluster E2E');
    await consoleSection.getByRole('button', { name: 'Create Incident from Requests' }).click();

    await expect(consoleSection.getByText('Marina Flood Cluster E2E')).toBeVisible({ timeout: 10_000 });
    await consoleSection.getByRole('button', { name: 'Verify Incident' }).click();
    await expect(consoleSection.getByText('VERIFIED').first()).toBeVisible();

    // Override priority via Phase 7 endpoint
    await consoleSection.getByLabel(/Priority override reason/i).fill('Escalating coastal surge near Marina');
    await consoleSection.getByRole('button', { name: 'Override Priority' }).click();
    await expect(consoleSection.getByText(/priority set to/i)).toBeVisible();

    // Register Resource & Dispatch Assignment to Karthik E2E Responder
    await page.getByRole('navigation', { name: 'Citizen Shell Navigation' }).getByRole('link', { name: 'Ops & Dispatch' }).click();
    const opsSection = page.locator('section[aria-labelledby="coord-ops-heading"]');
    await opsSection.getByPlaceholder('Resource name (e.g. Boat 1)').fill('Marina E2E Boat');
    await opsSection.getByRole('button', { name: 'Register Resource' }).click();
    await expect(opsSection.getByText(/Marina E2E Boat/).first()).toBeVisible();

    const incUuidMatch = (await page.request.get(`${uiOrigin}/api/v1/incidents?includeSimulated=true`)).json();
    const resListJson = (await page.request.get(`${uiOrigin}/api/v1/resources?includeSimulated=true`)).json();
    const incId = (await incUuidMatch).items[0].id;
    const resId = (await resListJson).items[0].id;

    await opsSection.getByPlaceholder('Incident UUID').fill(incId);
    await opsSection.getByPlaceholder('Available Resource UUID').fill(resId);
    await opsSection.getByPlaceholder('Responder UUIDs (comma-sep)').fill(responderUserId);
    await opsSection.getByPlaceholder('Dispatch field instructions (>= 5 chars)').fill('Evacuate Marina Loop residents');
    await opsSection.getByRole('button', { name: 'Dispatch Assignment' }).click();
    await expect(opsSection.getByText(/Evacuate Marina Loop residents/).first()).toBeVisible({ timeout: 10_000 });

    // Coordinator logs out -> Responder logs in
    await page.getByRole('button', { name: 'Log Out' }).click();
    await page.getByRole('navigation', { name: 'Citizen Shell Navigation' }).getByRole('link', { name: 'Staff Portals' }).click();
    await page.getByRole('button', { name: /Responder Login/i }).click();
    await expect(authSection.getByLabel(/Email or Phone/i)).toBeVisible();

    await authSection.getByLabel(/Email or Phone/i).fill('resp.e2e@orbitra.local');
    await authSection.getByLabel(/^Password$/i).fill(E2E_PASS);
    await authSection.getByRole('button', { name: /Sign In/i }).click();
    await expect(page.locator('section[aria-labelledby="responder-tasks-heading"]')).toBeVisible({ timeout: 10_000 });

    // 3. Responder Accepts -> Starts -> Goes Offline -> Queues Note -> Server Completes/Cancels -> Reconnect Hits 409 & Purges IDB PII
    const respSection = page.locator('section[aria-labelledby="responder-tasks-heading"]');
    await expect(respSection.getByText(/Evacuate Marina Loop residents/)).toBeVisible({ timeout: 10_000 });

    await respSection.getByRole('button', { name: 'Accept Assignment' }).click();
    await expect(respSection.getByRole('button', { name: 'Start Field Work' })).toBeVisible({ timeout: 10_000 });
    await respSection.getByRole('button', { name: 'Start Field Work' }).click();
    await expect(respSection.getByText('IN_PROGRESS')).toBeVisible();

    // Go offline and queue a field progress note
    await context.setOffline(true);
    await respSection.getByPlaceholder('Field progress update...').fill('E2E Offline Rescue Update Note');
    await respSection.getByRole('button', { name: 'Send Field Update' }).click();
    await expect(respSection.getByText(/E2E Offline Rescue Update Note/)).toBeVisible();

    // Coordinator cancels assignment on server via separate API context while Responder is offline
    const coordApi = await pwRequest.newContext({ baseURL: uiOrigin });
    const coordLoginRes = await coordApi.post('/api/v1/auth/login', {
      data: { identifier: 'coord.e2e@orbitra.local', password: E2E_PASS }
    });
    expect(coordLoginRes.status()).toBe(200);
    const coordSessionJson = await coordLoginRes.json();
    const asnListRes = await coordApi.get('/api/v1/assignments');
    const asnListJson = await asnListRes.json();
    const asnItem = asnListJson.items[0];
    const cancelRes = await coordApi.post(`/api/v1/assignments/${asnItem.id}/cancel`, {
      headers: { 'X-CSRF-Token': coordSessionJson.csrfToken },
      data: { version: asnItem.version, reason: 'E2E server reassignment before sync' }
    });
    expect(cancelRes.status()).toBe(200);
    await coordApi.dispose();

    // Reconnect Responder browser -> auto/manual sync hits 409 OFFLINE_ASSIGNMENT_STALE_CONFLICT & purges task cache
    await context.setOffline(false);
    await expect(respSection.getByText(/Offline Conflict \(RDM-03\)/i)).toBeVisible({ timeout: 15_000 });
    await expect(respSection.getByText(/CONFLICT_PRESERVED/i)).toBeVisible();

    // Verify responder_active_tasks in IndexedDB was purged of PII
    const idbCounts = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const req = indexedDB.open('orbitra_offline_v1', 3);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(['responder_active_tasks', 'distress_outbox'], 'readonly');
            const r1 = tx.objectStore('responder_active_tasks').getAll();
            const r2 = tx.objectStore('distress_outbox').getAll();
            tx.oncomplete = () => {
              db.close();
              const tasksTotal = (r1.result ?? []).reduce((sum, rec) => sum + (rec.tasks?.length ?? 0), 0);
              resolve({ activeTasks: tasksTotal, distressOutbox: (r2.result ?? []).length });
            };
          };
        })
    );
    expect(idbCounts.activeTasks).toBe(0);
    expect(idbCounts.distressOutbox).toBe(0);

    // Sign out -> all responder offline stores cleared
    await page.getByRole('button', { name: 'Log Out' }).click();
    await page.getByRole('navigation', { name: 'Citizen Shell Navigation' }).getByRole('link', { name: 'Staff Portals' }).click();
    await page.getByRole('button', { name: /Responder Login/i }).click();
    await expect(authSection.getByLabel(/Email or Phone/i)).toBeVisible();
  });
});
