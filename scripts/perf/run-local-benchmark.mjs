/* global process, fetch, performance, console */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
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
  createKyselyNotificationsRepo,
  createKyselyAdminGovernanceRepo,
  createKyselyAdminUsersRepo,
  createKyselyRegionAssignmentsRepo,
  AdaptiveDualKeyRateLimiter,
  SseEventBus
} from '../../backend/dist/index.js';
import { createDbClients } from '../../backend/dist/db/pool.js';
import { migrateUp } from '../../backend/dist/db/migrate.js';
import {
  seedAlertSources,
  seedPreparednessAndShelters,
  seedRbacAndPlatformConfig,
  seedRequestCategories,
  seedResourceCategories,
  seedTamilNaduDemoGeography
} from '../../backend/dist/db/seed.js';

const { Pool } = pg;
const BENCH_DB = 'orbitra_bench_test';
const PG_HOST = '127.0.0.1';
const PG_PORT = 5433;

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

async function main() {
  const localAppData = process.env.LOCALAPPDATA ?? path.join(process.env.USERPROFILE ?? '', 'AppData', 'Local');
  const secrets = JSON.parse(
    (await fs.readFile(path.join(localAppData, 'orbitra', 'pg16-local-secrets.json'), 'utf8')).replace(/^\uFEFF/, '')
  );

  const adminPool = new Pool({
    connectionString: `postgres://${encodeURIComponent(secrets.bootstrapUser)}:${encodeURIComponent(secrets.bootstrapPass)}@${PG_HOST}:${PG_PORT}/postgres`
  });
  await adminPool.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
    [BENCH_DB]
  );
  await adminPool.query(`DROP DATABASE IF EXISTS ${BENCH_DB}`);
  await adminPool.query(`CREATE DATABASE ${BENCH_DB} OWNER ${secrets.migratorUser}`);

  const superPool = new Pool({
    connectionString: `postgres://${encodeURIComponent(secrets.bootstrapUser)}:${encodeURIComponent(secrets.bootstrapPass)}@${PG_HOST}:${PG_PORT}/${BENCH_DB}`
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

  const migratorPool = new Pool({
    connectionString: `postgres://${encodeURIComponent(secrets.migratorUser)}:${encodeURIComponent(secrets.migratorPass)}@${PG_HOST}:${PG_PORT}/${BENCH_DB}`
  });
  await migrateUp(migratorPool, path.resolve('backend', 'src', 'db', 'migrations'));
  await seedRbacAndPlatformConfig(migratorPool);
  await seedTamilNaduDemoGeography(migratorPool);
  await seedPreparednessAndShelters(migratorPool);
  await seedAlertSources(migratorPool);
  await seedRequestCategories(migratorPool);
  await seedResourceCategories(migratorPool);

  const tnRegionId = (await migratorPool.query(`SELECT id FROM regions WHERE code = 'TN' LIMIT 1`)).rows[0].id;
  const tnDistrictId = (await migratorPool.query(`SELECT id FROM districts WHERE region_id = $1::uuid LIMIT 1`, [tnRegionId])).rows[0].id;

  const appUrl = `postgres://${encodeURIComponent(secrets.appUser)}:${encodeURIComponent(secrets.appPass)}@${PG_HOST}:${PG_PORT}/${BENCH_DB}`;
  const clients = createDbClients(appUrl);
  const config = loadConfig({
    NODE_ENV: 'test',
    PORT: '4115',
    HOST: '127.0.0.1',
    APP_ORIGIN: 'http://127.0.0.1:5173',
    LOG_LEVEL: 'silent',
    DATABASE_URL: appUrl,
    SESSION_SECRET: secrets.sessionSecret,
    GUEST_TOKEN_HMAC_KEY: secrets.guestHmacKey
  });

  const auditRepo = createKyselyAuditOutboxRepo(clients.db);
  const idempotencyRepo = createKyselyIdempotencyRepo(clients.db);
  const authRepo = createKyselyAuthRepo(clients.db);
  const sessionRepo = createKyselySessionRepo(clients.db);
  const regionsRepo = createKyselyRegionsRepo(clients.db);
  const preparednessRepo = createKyselyPreparednessRepo(clients.db);
  const alertsRepo = createKyselyAlertsRepo(clients.db);
  const distressRepo = createKyselyDistressRepo(clients.db);
  const incidentsRepo = createKyselyIncidentsRepo(clients.db);
  const resourcesRepo = createKyselyResourcesRepo(clients.db);
  const assignmentsRepo = createKyselyAssignmentsRepo(clients.db);
  const notificationsRepo = createKyselyNotificationsRepo(clients.db);
  const governanceRepo = createKyselyAdminGovernanceRepo(clients.db, auditRepo);
  const adminUsersRepo = createKyselyAdminUsersRepo(clients.db, auditRepo);
  const regionAssignmentsRepo = createKyselyRegionAssignmentsRepo(clients.db, auditRepo);
  const eventBus = new SseEventBus();

  const app = createApp({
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
      guestTokenHmacKey: config.GUEST_TOKEN_HMAC_KEY,
      rateLimiter: new AdaptiveDualKeyRateLimiter({ maxPerSubnet: 2000, maxPerDevice: 500 })
    },
    phase7Deps: { resourcesRepo, assignmentsRepo, idempotencyRepo, eventBus, sessionRepo, auditRepo, sessionSecret: config.SESSION_SECRET },
    phase9Deps: { notificationsRepo, governanceRepo, adminUsersRepo, regionAssignmentsRepo, idempotencyRepo, sessionRepo, auditRepo, sessionSecret: config.SESSION_SECRET }
  });

  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1`;

  // 1. Surge test: 300 concurrent distress submissions across 25 parallel workers
  const latenciesMs = [];
  let okCount = 0;
  let errCount = 0;
  const TOTAL = 300;
  const CONCURRENCY = 25;
  let cursor = 0;
  const tStart = performance.now();

  await Promise.all(
    Array.from({ length: CONCURRENCY }, async (_, workerIdx) => {
      while (true) {
        const i = cursor++;
        if (i >= TOTAL) break;
        const subId = crypto.randomUUID();
        const t0 = performance.now();
        const r = await fetch(`${baseUrl}/distress-requests`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': subId,
            'X-Client-Device-Token': `bench-worker-${workerIdx}-${i}`
          },
          body: JSON.stringify({
            clientSubmissionId: subId,
            regionId: tnRegionId,
            districtId: tnDistrictId,
            categoryCode: 'EVACUATION',
            urgencyLevel: 'HIGH',
            affectedCount: 2,
            isSimulated: false,
            addressText: `Surge Bench Row ${i}`
          })
        });
        latenciesMs.push(performance.now() - t0);
        if (r.status === 201) okCount += 1;
        else errCount += 1;
      }
    })
  );
  const totalSec = (performance.now() - tStart) / 1000;
  latenciesMs.sort((a, b) => a - b);

  // 1b. Read Surge Benchmark (GET /api/v1/regions + GET /api/v1/alerts)
  const readLatencies = [];
  let readOk = 0;
  const READ_TOTAL = 500;
  let readIdx = 0;
  const tReadStart = performance.now();
  await Promise.all(
    Array.from({ length: 25 }, async () => {
      while (true) {
        const i = readIdx++;
        if (i >= READ_TOTAL) break;
        const t0 = performance.now();
        const r = await fetch(i % 2 === 0 ? `${baseUrl}/regions` : `${baseUrl}/alerts`);
        readLatencies.push(performance.now() - t0);
        if (r.status === 200) readOk += 1;
      }
    })
  );
  const readSec = (performance.now() - tReadStart) / 1000;
  readLatencies.sort((a, b) => a - b);

  // 2. Live PostgreSQL EXPLAIN (ANALYZE, BUFFERS) on primary operational & analytics queries
  const explainDistress = await migratorPool.query(
    `EXPLAIN (ANALYZE, FORMAT TEXT) SELECT id, reference_code, status FROM distress_requests WHERE region_id = $1::uuid AND is_simulated = FALSE ORDER BY created_at DESC LIMIT 25`,
    [tnRegionId]
  );
  const explainAnalytics = await migratorPool.query(
    `EXPLAIN (ANALYZE, FORMAT TEXT) SELECT * FROM v_regional_operational_analytics WHERE region_id = $1::uuid`,
    [tnRegionId]
  );

  // 3. Citizen Initial Shell Gzipped Bundle Budget Verification (<= 300 KB)
  const distAssetsDir = path.resolve('frontend', 'dist', 'assets');
  const distFiles = await fs.readdir(distAssetsDir);
  let citizenShellGzipBytes = 0;
  for (const f of distFiles) {
    if (/^index-.*\.(js|css)$/.test(f)) {
      const buf = await fs.readFile(path.join(distAssetsDir, f));
      citizenShellGzipBytes += zlib.gzipSync(buf).length;
    }
  }
  const indexHtml = await fs.readFile(path.resolve('frontend', 'dist', 'index.html'));
  citizenShellGzipBytes += zlib.gzipSync(indexHtml).length;

  console.log(
    JSON.stringify(
      {
        surge: {
          requests: TOTAL,
          concurrency: CONCURRENCY,
          succeeded: okCount,
          failed: errCount,
          throughputReqPerSec: Number((TOTAL / totalSec).toFixed(1)),
          p50Ms: percentile(latenciesMs, 50),
          p95Ms: percentile(latenciesMs, 95),
          p99Ms: percentile(latenciesMs, 99)
        },
        readSurge: {
          requests: READ_TOTAL,
          succeeded: readOk,
          throughputReqPerSec: Number((READ_TOTAL / readSec).toFixed(1)),
          p50Ms: percentile(readLatencies, 50),
          p95Ms: percentile(readLatencies, 95),
          p99Ms: percentile(readLatencies, 99)
        },
        citizenShellGzipKb: Number((citizenShellGzipBytes / 1024).toFixed(2)),
        bundleTargetKb: 300,
        explainDistressExecTime: explainDistress.rows.at(-1)['QUERY PLAN'],
        explainAnalyticsExecTime: explainAnalytics.rows.at(-1)['QUERY PLAN']
      },
      null,
      2
    )
  );

  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  await clients.pool.end();
  await migratorPool.end();
  await adminPool.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
    [BENCH_DB]
  );
  await adminPool.query(`DROP DATABASE IF EXISTS ${BENCH_DB}`);
  await adminPool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
