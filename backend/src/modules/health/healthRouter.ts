import { Router } from 'express';
import { HealthResponseSchema, type HealthCheckState, type HealthResponse } from '@orbitra/shared';

export interface ReadinessProbeDeps {
  checkDatabase(): Promise<boolean>;
  checkPostgis(): Promise<boolean>;
  checkWorker(): Promise<HealthCheckState>;
}

/**
 * Redacted Health Routes matching openapi.yaml /health/live & /health/ready (Add #18).
 * Strictly returns { status, timestamp, checks: { database, postgis, worker } } —
 * zero DB hostnames, PostgreSQL version strings, IPs, or stack traces.
 */
export function createHealthRouter(deps: ReadinessProbeDeps): Router {
  const router = Router();

  router.get('/live', (_req, res) => {
    const payload: HealthResponse = HealthResponseSchema.parse({
      status: 'OK',
      timestamp: new Date().toISOString(),
      checks: {
        database: 'OK',
        postgis: 'OK',
        worker: 'OK'
      }
    });
    res.status(200).json(payload);
  });

  router.get('/ready', async (_req, res) => {
    let dbOk = false;
    let postgisOk = false;
    let workerState: HealthCheckState = 'DOWN';

    try {
      dbOk = await deps.checkDatabase();
    } catch {
      dbOk = false;
    }
    if (dbOk) {
      try {
        postgisOk = await deps.checkPostgis();
      } catch {
        postgisOk = false;
      }
    }
    try {
      workerState = await deps.checkWorker();
    } catch {
      workerState = 'DOWN';
    }

    const dbState: HealthCheckState = dbOk ? 'OK' : 'DOWN';
    const pgState: HealthCheckState = postgisOk ? 'OK' : 'DOWN';
    const overall: HealthCheckState =
      dbState === 'OK' && pgState === 'OK' && workerState === 'OK'
        ? 'OK'
        : dbState === 'DOWN' || pgState === 'DOWN'
          ? 'DOWN'
          : 'DEGRADED';

    const payload: HealthResponse = HealthResponseSchema.parse({
      status: overall,
      timestamp: new Date().toISOString(),
      checks: {
        database: dbState,
        postgis: pgState,
        worker: workerState
      }
    });

    res.status(overall === 'DOWN' ? 503 : 200).json(payload);
  });

  return router;
}
