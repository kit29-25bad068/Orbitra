import { sql } from 'kysely';
import { createApp } from './app.js';
import { assertAiGuardrail } from './config/aiGuardrail.js';
import { loadConfig } from './config/env.js';
import { createDbClients } from './db/pool.js';
import { createLogger } from './lib/logger.js';
import {
  createKyselyAdminGovernanceRepo,
  createKyselyAuditOutboxRepo,
  createKyselyIdempotencyRepo,
  createKyselyWorkerEngine
} from './modules/audit/index.js';
import { createKyselyAlertsRepo } from './modules/alerts/index.js';
import { createKyselyAssignmentsRepo } from './modules/assignments/index.js';
import {
  createKyselyAdminUsersRepo,
  createKyselyAuthRepo,
  createKyselySessionRepo
} from './modules/auth/index.js';
import { createKyselyCitizensRepo } from './modules/citizens/index.js';
import { createKyselyDistressRepo } from './modules/distress/index.js';
import { createKyselyIncidentsRepo } from './modules/incidents/index.js';
import { createKyselyNotificationsRepo, SseEventBus } from './modules/notifications/index.js';
import { createKyselyPreparednessRepo } from './modules/preparedness/index.js';
import {
  createKyselyRegionAssignmentsRepo,
  createKyselyRegionsRepo
} from './modules/regions/index.js';
import { createKyselyResourcesRepo } from './modules/resources/index.js';

async function startServer(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger({ level: config.LOG_LEVEL });

  if (!config.DATABASE_URL) {
    throw new Error('DATABASE_URL must be configured to boot server.');
  }
  if (!config.SESSION_SECRET) {
    throw new Error('SESSION_SECRET must be configured to boot server.');
  }
  if (!config.GUEST_TOKEN_HMAC_KEY) {
    throw new Error('GUEST_TOKEN_HMAC_KEY must be configured to boot server.');
  }

  // Confirm deterministic non-AI baseline on startup (DEC-13)
  if (!config.AI_ENABLED) {
    logger.info({ AI_ENABLED: false, SMS_ENABLED: false }, 'ORBITRA MVP safety guardrails verified');
  } else {
    assertAiGuardrail(config, {
      purpose: 'startup-verification',
      payloadKeys: [],
      humanReviewRequired: true
    });
  }

  const { pool, db } = createDbClients(config.DATABASE_URL);
  const auditRepo = createKyselyAuditOutboxRepo(db);
  const authRepo = createKyselyAuthRepo(db);
  const sessionRepo = createKyselySessionRepo(db);
  const regionsRepo = createKyselyRegionsRepo(db);
  const preparednessRepo = createKyselyPreparednessRepo(db);
  const alertsRepo = createKyselyAlertsRepo(db);
  const distressRepo = createKyselyDistressRepo(db);
  const incidentsRepo = createKyselyIncidentsRepo(db);
  const resourcesRepo = createKyselyResourcesRepo(db);
  const assignmentsRepo = createKyselyAssignmentsRepo(db);
  const idempotencyRepo = createKyselyIdempotencyRepo(db);
  const notificationsRepo = createKyselyNotificationsRepo(db);
  const governanceRepo = createKyselyAdminGovernanceRepo(db, auditRepo);
  const adminUsersRepo = createKyselyAdminUsersRepo(db, auditRepo);
  const regionAssignmentsRepo = createKyselyRegionAssignmentsRepo(db, auditRepo);
  const citizensRepo = createKyselyCitizensRepo(db);
  const workerEngine = createKyselyWorkerEngine({
    db,
    auditRepo,
    onError: (err) => logger.error({ err }, 'Background worker tick failed')
  });
  workerEngine.start(10_000);
  const eventBus = new SseEventBus();

  const app = createApp({
    config,
    logger,
    readinessDeps: {
      async checkDatabase() {
        await sql`SELECT 1`.execute(db);
        return true;
      },
      async checkPostgis() {
        const res = await sql<{ extname: string }>`
          SELECT extname FROM pg_extension WHERE extname = 'postgis'
        `.execute(db);
        return res.rows.length > 0;
      },
      async checkWorker() {
        const res = await sql`SELECT 1 FROM background_jobs LIMIT 1`.execute(db);
        if (!res) return 'DOWN';
        return workerEngine.getHealthCheckState();
      }
    },
    phase3Deps: {
      authRepo,
      sessionRepo,
      regionsRepo,
      auditRepo,
      sessionSecret: config.SESSION_SECRET
    },
    citizensRepo,
    phase4Deps: {
      preparednessRepo,
      sessionRepo,
      auditRepo,
      sessionSecret: config.SESSION_SECRET
    },
    phase5Deps: {
      alertsRepo,
      eventBus,
      sessionRepo,
      auditRepo,
      sessionSecret: config.SESSION_SECRET
    },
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

  const server = app.listen(config.PORT, config.HOST, () => {
    logger.info({ port: config.PORT, host: config.HOST, env: config.NODE_ENV }, 'ORBITRA Phase 3 API listening');
  });

  const shutdown = async () => {
    workerEngine.stop();
    server.close();
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void startServer();
