import crypto from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import type { HealthCheckState } from '@orbitra/shared';
import type { Phase2Database, SyncActorType, SyncOutcomeStatus } from '../../db/types.js';
import { dispatchAuditOutboxBatch, type AuditOutboxRepository } from './auditOutbox.js';

export type WorkerJobHandler = (payload: Record<string, unknown>, jobId: string) => Promise<void>;

export interface WorkerTickSummary {
  auditDispatched: number;
  leasesRecovered: number;
  jobsClaimed: number;
  jobsCompleted: number;
  jobsFailed: number;
  jobsDeadLettered: number;
  alertsExpired: number;
  idempotencyCleaned: number;
  distressAnonymized: number;
  sessionsCleaned: number;
  heartbeatAt: string;
}

export interface BackgroundJobsWorkerEngine {
  start(intervalMs?: number): void;
  stop(): void;
  runWorkerTick(): Promise<WorkerTickSummary>;
  enqueueJob(input: {
    jobType: string;
    payload: Record<string, unknown>;
    dedupKey?: string | null;
    maxAttempts?: number;
    runAfter?: Date;
  }): Promise<string | null>;
  getHealthCheckState(): HealthCheckState;
  getLastHeartbeatIso(): string | null;
}

export interface CreateWorkerEngineOptions {
  db: Kysely<Phase2Database>;
  auditRepo: AuditOutboxRepository;
  workerId?: string;
  leaseSeconds?: number;
  handlers?: Record<string, WorkerJobHandler>;
  onError?: (err: unknown) => void;
}

export function createKyselyWorkerEngine(
  opts: CreateWorkerEngineOptions
): BackgroundJobsWorkerEngine {
  const workerId = opts.workerId ?? `worker-${crypto.randomUUID().slice(0, 8)}`;
  const leaseSeconds = opts.leaseSeconds ?? 60;
  let timer: ReturnType<typeof setInterval> | null = null;
  let runningTick = false;
  let stopped = false;
  let lastHeartbeatAt: Date | null = null;

  const enqueueJob: BackgroundJobsWorkerEngine['enqueueJob'] = async (input) => {
    try {
      const inserted = await opts.db
        .insertInto('background_jobs')
        .values({
          job_type: input.jobType,
          dedup_key: input.dedupKey ?? null,
          payload_json: input.payload,
          status: 'QUEUED',
          attempts: 0,
          max_attempts: input.maxAttempts ?? 5,
          run_after: input.runAfter ?? new Date(),
          locked_by: null,
          locked_until: null,
          last_error: null
        })
        .returning('id')
        .executeTakeFirst();
      return inserted?.id ?? null;
    } catch {
      // Dedup constraint uq_background_jobs_active_dedup cleanly prevents duplicate queued jobs
      return null;
    }
  };

  const runWorkerTick: BackgroundJobsWorkerEngine['runWorkerTick'] = async () => {
    const now = new Date();
    let auditDispatched = 0;
    let leasesRecovered = 0;
    let jobsClaimed = 0;
    let jobsCompleted = 0;
    let jobsFailed = 0;
    let jobsDeadLettered = 0;
    let alertsExpired = 0;
    let idempotencyCleaned = 0;
    let distressAnonymized = 0;
    let sessionsCleaned = 0;

    // 1. Drain transactional audit_outbox -> immutable audit_logs
    const dispatchRes = await dispatchAuditOutboxBatch(opts.auditRepo, 100);
    auditDispatched = dispatchRes.dispatched;

    // 2. Recover expired/crashed 60s worker leases
    const recovered = await sql<{ id: string }>`
      UPDATE background_jobs
      SET status = 'QUEUED',
          locked_by = NULL,
          locked_until = NULL,
          last_error = COALESCE(last_error, 'LEASE_EXPIRED_RECOVERED'),
          updated_at = now()
      WHERE status = 'CLAIMED' AND locked_until < now()
      RETURNING id
    `.execute(opts.db);
    leasesRecovered = recovered.rows.length;

    // 3. Atomic SKIP LOCKED job claiming
    const claimed = await sql<{
      id: string;
      job_type: string;
      payload_json: Record<string, unknown>;
      attempts: number;
      max_attempts: number;
    }>`
      WITH next_jobs AS (
        SELECT id
        FROM background_jobs
        WHERE status IN ('QUEUED', 'FAILED')
          AND run_after <= now()
          AND attempts < max_attempts
        ORDER BY run_after ASC
        LIMIT 20
        FOR UPDATE SKIP LOCKED
      )
      UPDATE background_jobs bj
      SET status = 'CLAIMED',
          locked_by = ${workerId},
          locked_until = now() + (${leaseSeconds} * interval '1 second'),
          updated_at = now()
      FROM next_jobs
      WHERE bj.id = next_jobs.id
      RETURNING bj.id, bj.job_type, bj.payload_json, bj.attempts, bj.max_attempts
    `.execute(opts.db);

    jobsClaimed = claimed.rows.length;

    for (const job of claimed.rows) {
      try {
        const handler = opts.handlers?.[job.job_type];
        if (handler) {
          await handler(job.payload_json ?? {}, job.id);
        }
        await sql`
          UPDATE background_jobs
          SET status = 'COMPLETED',
              locked_by = NULL,
              locked_until = NULL,
              updated_at = now()
          WHERE id = ${job.id}::uuid
        `.execute(opts.db);
        jobsCompleted += 1;
      } catch (err) {
        const nextAttempts = job.attempts + 1;
        const msg = err instanceof Error ? err.message : 'Worker job failed.';
        if (nextAttempts >= job.max_attempts) {
          await sql`
            UPDATE background_jobs
            SET status = 'DEAD_LETTER',
                attempts = ${nextAttempts},
                locked_by = NULL,
                locked_until = NULL,
                last_error = ${msg.slice(0, 500)},
                updated_at = now()
            WHERE id = ${job.id}::uuid
          `.execute(opts.db);
          jobsDeadLettered += 1;
        } else {
          const backoffSeconds = Math.min(3600, Math.pow(2, nextAttempts) * 5);
          await sql`
            UPDATE background_jobs
            SET status = 'FAILED',
                attempts = ${nextAttempts},
                run_after = now() + (${backoffSeconds} * interval '1 second'),
                locked_by = NULL,
                locked_until = NULL,
                last_error = ${msg.slice(0, 500)},
                updated_at = now()
            WHERE id = ${job.id}::uuid
          `.execute(opts.db);
          jobsFailed += 1;
        }
      }
    }

    // 4. Alert auto-expiration lifecycle sweep (PUBLISHED + expires_at <= now() -> EXPIRED)
    const expiredAlerts = await sql<{ id: string; is_simulated: boolean }>`
      UPDATE alerts
      SET status = 'EXPIRED',
          version = version + 1,
          updated_at = now()
      WHERE status = 'PUBLISHED'
        AND expires_at IS NOT NULL
        AND expires_at <= now()
      RETURNING id, is_simulated
    `.execute(opts.db);
    alertsExpired = expiredAlerts.rows.length;
    for (const al of expiredAlerts.rows) {
      await sql`
        INSERT INTO alert_status_history (alert_id, is_simulated, from_status, to_status, actor_type, actor_user_id, reason)
        VALUES (${al.id}::uuid, ${al.is_simulated}, 'PUBLISHED', 'EXPIRED', 'SYSTEM_WORKER', NULL, 'Alert TTL expired')
      `.execute(opts.db);
    }

    // 5. DB-F05-safe Idempotency Cleanup: NEVER deletes POST:/api/v1/inventory/movements ledger keys!
    const deletedIdem = await sql<{ id: string }>`
      DELETE FROM idempotency_records
      WHERE expires_at <= now()
        AND endpoint_key <> 'POST:/api/v1/inventory/movements'
      RETURNING id
    `.execute(opts.db);
    idempotencyCleaned = deletedIdem.rows.length;

    // 6. DPDP / DEC-12 PII Retention Anonymization Sweep (preserves audit_logs & request_access_tokens)
    const cfgRow = await opts.db
      .selectFrom('system_configurations')
      .select('config_value_json')
      .where('config_key', '=', 'PII_RETENTION_DAYS')
      .executeTakeFirst();
    const rawDays = (cfgRow?.config_value_json as { value?: unknown } | undefined)?.value;
    const retentionDays = typeof rawDays === 'number' && rawDays >= 30 ? Math.floor(rawDays) : 90;

    const anonymized = await sql<{ id: string }>`
      UPDATE distress_requests
      SET address_text = NULL,
          landmark_text = NULL,
          contact_phone = NULL,
          contact_name = NULL,
          notes = NULL,
          location_point = NULL,
          gps_accuracy_m = NULL,
          gps_captured_at = NULL,
          profile_snapshot_json = NULL,
          anonymized_at = now(),
          updated_at = now()
      WHERE is_simulated = FALSE
        AND anonymized_at IS NULL
        AND status IN ('CLOSED', 'DUPLICATE_CLOSED')
        AND retention_anchor_at IS NOT NULL
        AND retention_anchor_at <= now() - (${retentionDays} * interval '1 day')
      RETURNING id
    `.execute(opts.db);
    distressAnonymized = anonymized.rows.length;

    // 7. Purge old revoked/expired sessions > 180 days (preserves audit_logs & request_access_tokens)
    const cleanedSessions = await sql<{ id: string }>`
      DELETE FROM sessions
      WHERE (revoked_at IS NOT NULL AND revoked_at <= now() - interval '180 days')
         OR expires_at <= now() - interval '180 days'
      RETURNING id
    `.execute(opts.db);
    sessionsCleaned = cleanedSessions.rows.length;

    lastHeartbeatAt = now;
    return {
      auditDispatched,
      leasesRecovered,
      jobsClaimed,
      jobsCompleted,
      jobsFailed,
      jobsDeadLettered,
      alertsExpired,
      idempotencyCleaned,
      distressAnonymized,
      sessionsCleaned,
      heartbeatAt: now.toISOString()
    };
  };

  return {
    start(intervalMs = 5_000) {
      if (timer) return;
      stopped = false;
      const exec = () => {
        if (runningTick || stopped) return;
        runningTick = true;
        void runWorkerTick()
          .catch((err) => opts.onError?.(err))
          .finally(() => {
            runningTick = false;
          });
      };
      exec();
      timer = setInterval(exec, intervalMs);
      timer.unref?.();
    },
    stop() {
      stopped = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
    runWorkerTick,
    enqueueJob,
    getHealthCheckState(): HealthCheckState {
      if (stopped && !lastHeartbeatAt) return 'DOWN';
      if (!lastHeartbeatAt) return 'DEGRADED';
      const ageMs = Date.now() - lastHeartbeatAt.getTime();
      return ageMs <= 20_000 ? 'OK' : 'DEGRADED';
    },
    getLastHeartbeatIso() {
      return lastHeartbeatAt ? lastHeartbeatAt.toISOString() : null;
    }
  };
}

export interface SynchronizationRepository {
  recordSyncEvent(input: {
    clientSubmissionId: string;
    actorType: SyncActorType;
    actorUserId?: string | null;
    actorTokenId?: string | null;
    distressRequestId?: string | null;
    isSimulated: boolean;
    entityType: string;
    entityId: string;
    syncOutcome: SyncOutcomeStatus;
    clientRecordedAt?: Date | null;
  }): Promise<string>;
}

export function createKyselySynchronizationRepo(
  db: Kysely<Phase2Database>
): SynchronizationRepository {
  return {
    async recordSyncEvent(input) {
      const row = await db
        .insertInto('synchronization_records')
        .values({
          client_submission_id: input.clientSubmissionId,
          actor_type: input.actorType,
          actor_user_id: input.actorUserId ?? null,
          actor_token_id: input.actorTokenId ?? null,
          distress_request_id: input.distressRequestId ?? null,
          is_simulated: input.isSimulated,
          background_job_id: null,
          entity_type: input.entityType,
          entity_id: input.entityId,
          sync_outcome: input.syncOutcome,
          client_recorded_at: input.clientRecordedAt ?? null
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return row.id;
    }
  };
}
