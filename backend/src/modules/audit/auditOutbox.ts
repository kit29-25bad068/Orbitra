import crypto from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { AuditActorType, Phase2Database } from '../../db/types.js';

export const FORBIDDEN_AUDIT_PII_KEYS = new Set<string>([
  'phone',
  'contactPhone',
  'contactName',
  'address',
  'addressText',
  'landmarkText',
  'notes',
  'medical',
  'password',
  'passwordHash',
  'trackingSecret',
  'newTrackingSecret',
  'csrfToken',
  'ivB64u',
  'tagB64u',
  'ciphertextB64u',
  'sealKey',
  'replaySealKey'
]);

export interface AuditOutboxEventInput {
  eventId?: string;
  aggregateType: string;
  aggregateId: string;
  actorType: AuditActorType;
  actorUserId?: string | null;
  actorTokenId?: string | null;
  actorRole: string;
  regionId?: string | null;
  actionCode: string;
  isSimulated?: boolean;
  metadata?: Record<string, unknown>;
  correlationId: string;
}

export interface PersistedAuditOutboxRecord {
  id: string;
  eventId: string;
  aggregateType: string;
  aggregateId: string;
  actorType: AuditActorType;
  actorUserId: string | null;
  actorTokenId: string | null;
  actorRole: string;
  regionId: string | null;
  actionCode: string;
  metadataJson: Record<string, unknown>;
  correlationId: string;
  processedAt: Date | null;
  attempts: number;
  lastError: string | null;
  createdAt: Date;
}

export interface AuditOutboxRepository {
  insertOutbox(record: Omit<PersistedAuditOutboxRecord, 'id' | 'processedAt' | 'attempts' | 'lastError' | 'createdAt'>): Promise<PersistedAuditOutboxRecord>;
  claimUnprocessedBatch(limit: number): Promise<PersistedAuditOutboxRecord[]>;
  insertAuditLogFromOutbox(record: PersistedAuditOutboxRecord): Promise<void>;
  markOutboxProcessed(eventId: string): Promise<void>;
  markOutboxAttemptFailed(eventId: string, errorMessage: string): Promise<void>;
}

function assertNoForbiddenPiiKeys(obj: unknown, pathPrefix = ''): void {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => assertNoForbiddenPiiKeys(item, `${pathPrefix}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_AUDIT_PII_KEYS.has(k)) {
      throw new Error(
        `AUDIT_PII_VIOLATION: Forbidden key "${pathPrefix ? `${pathPrefix}.` : ''}${k}" cannot be written to audit_outbox/audit_logs (DB-11).`
      );
    }
    assertNoForbiddenPiiKeys(v, pathPrefix ? `${pathPrefix}.${k}` : k);
  }
}

export function validateAuditActorAttribution(input: AuditOutboxEventInput): {
  actorUserId: string | null;
  actorTokenId: string | null;
} {
  const actorUserId = input.actorUserId ?? null;
  const actorTokenId = input.actorTokenId ?? null;

  if (input.actorType === 'CITIZEN_PUBLIC' || input.actorType === 'SYSTEM_WORKER') {
    if (actorUserId !== null || actorTokenId !== null) {
      throw new Error(
        `AUDIT_ACTOR_ATTRIBUTION_ERROR: ${input.actorType} must have NULL actorUserId and actorTokenId.`
      );
    }
  } else if (input.actorType === 'GUEST_TOKEN') {
    if (!actorTokenId || actorUserId !== null) {
      throw new Error(
        'AUDIT_ACTOR_ATTRIBUTION_ERROR: GUEST_TOKEN requires non-null actorTokenId and NULL actorUserId.'
      );
    }
  } else if (input.actorType === 'STAFF_USER') {
    if (!actorUserId || actorTokenId !== null) {
      throw new Error(
        'AUDIT_ACTOR_ATTRIBUTION_ERROR: STAFF_USER requires non-null actorUserId and NULL actorTokenId.'
      );
    }
  }
  return { actorUserId, actorTokenId };
}

/**
 * Transactional Audit Outbox Writer (RDM-02):
 * Executed INSIDE the caller's ACID DB transaction so domain mutations and audit events
 * commit or roll back atomically.
 */
export async function recordTransactionalAuditEvent(
  repo: AuditOutboxRepository,
  input: AuditOutboxEventInput
): Promise<PersistedAuditOutboxRecord> {
  const baseMetadata = input.metadata ?? {};
  assertNoForbiddenPiiKeys(baseMetadata);
  const metadata =
    input.isSimulated !== undefined
      ? { ...baseMetadata, isSimulated: input.isSimulated }
      : baseMetadata;
  const { actorUserId, actorTokenId } = validateAuditActorAttribution(input);

  return repo.insertOutbox({
    eventId: input.eventId ?? crypto.randomUUID(),
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    actorType: input.actorType,
    actorUserId,
    actorTokenId,
    actorRole: input.actorRole,
    regionId: input.regionId ?? null,
    actionCode: input.actionCode,
    metadataJson: metadata,
    correlationId: input.correlationId
  });
}

/**
 * Concurrency-safe batch dispatcher wrapper for Kysely/PostgreSQL (ADR-05, RDM-02):
 * Executes claiming (`FOR UPDATE SKIP LOCKED`), `audit_logs` insert (`ON CONFLICT DO NOTHING`),
 * and `audit_outbox.processed_at` updates inside an explicit transaction with SAVEPOINT isolation
 * so concurrent workers never double-claim rows and single bad rows cannot block healthy events.
 */
export async function runAtomicOutboxDispatchCycle(
  db: Kysely<Phase2Database>,
  batchSize = 50
): Promise<{ dispatched: number; failed: number }> {
  return db.transaction().execute(async (trx) => {
    const repo = createKyselyAuditOutboxRepo(trx);
    const batch = await repo.claimUnprocessedBatch(batchSize);
    let dispatched = 0;
    let failed = 0;

    for (let idx = 0; idx < batch.length; idx += 1) {
      const item = batch[idx]!;
      const spName = `sp_audit_item_${idx}`;
      await sql.raw(`SAVEPOINT ${spName}`).execute(trx);
      try {
        await repo.insertAuditLogFromOutbox(item);
        await repo.markOutboxProcessed(item.eventId);
        await sql.raw(`RELEASE SAVEPOINT ${spName}`).execute(trx);
        dispatched += 1;
      } catch (err) {
        await sql.raw(`ROLLBACK TO SAVEPOINT ${spName}`).execute(trx);
        const msg = err instanceof Error ? err.message : 'Unknown outbox dispatch failure';
        await repo.markOutboxAttemptFailed(item.eventId, msg);
        failed += 1;
      }
    }

    return { dispatched, failed };
  });
}

export async function dispatchAuditOutboxBatch(
  repo: AuditOutboxRepository,
  batchSize = 50
): Promise<{ dispatched: number; failed: number }> {
  const batch = await repo.claimUnprocessedBatch(batchSize);
  let dispatched = 0;
  let failed = 0;

  for (const item of batch) {
    try {
      await repo.insertAuditLogFromOutbox(item);
      await repo.markOutboxProcessed(item.eventId);
      dispatched += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown outbox dispatch failure';
      await repo.markOutboxAttemptFailed(item.eventId, msg);
      failed += 1;
    }
  }
  return { dispatched, failed };
}

/**
 * Kysely PostgreSQL implementation bound to either a Pool DB or an active Transaction (RDM-02).
 */
export function createKyselyAuditOutboxRepo(
  executor: Kysely<Phase2Database> | Transaction<Phase2Database>
): AuditOutboxRepository {
  return {
    async insertOutbox(record) {
      const row = await executor
        .insertInto('audit_outbox')
        .values({
          event_id: record.eventId,
          aggregate_type: record.aggregateType,
          aggregate_id: record.aggregateId,
          actor_type: record.actorType,
          actor_user_id: record.actorUserId,
          actor_token_id: record.actorTokenId,
          actor_role: record.actorRole,
          region_id: record.regionId,
          action_code: record.actionCode,
          metadata_json: record.metadataJson,
          correlation_id: record.correlationId
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      return {
        id: String(row.id),
        eventId: row.event_id,
        aggregateType: row.aggregate_type,
        aggregateId: row.aggregate_id,
        actorType: row.actor_type,
        actorUserId: row.actor_user_id,
        actorTokenId: row.actor_token_id,
        actorRole: row.actor_role,
        regionId: row.region_id,
        actionCode: row.action_code,
        metadataJson: row.metadata_json,
        correlationId: row.correlation_id,
        processedAt: row.processed_at,
        attempts: row.attempts,
        lastError: row.last_error,
        createdAt: row.created_at
      };
    },

    async claimUnprocessedBatch(limit) {
      const rows = await executor
        .selectFrom('audit_outbox')
        .selectAll()
        .where('processed_at', 'is', null)
        .orderBy('id', 'asc')
        .limit(limit)
        .forUpdate()
        .skipLocked()
        .execute();

      return rows.map((row) => ({
        id: String(row.id),
        eventId: row.event_id,
        aggregateType: row.aggregate_type,
        aggregateId: row.aggregate_id,
        actorType: row.actor_type,
        actorUserId: row.actor_user_id,
        actorTokenId: row.actor_token_id,
        actorRole: row.actor_role,
        regionId: row.region_id,
        actionCode: row.action_code,
        metadataJson: row.metadata_json,
        correlationId: row.correlation_id,
        processedAt: row.processed_at,
        attempts: row.attempts,
        lastError: row.last_error,
        createdAt: row.created_at
      }));
    },

    async insertAuditLogFromOutbox(record) {
      await executor
        .insertInto('audit_logs')
        .values({
          event_id: record.eventId,
          aggregate_type: record.aggregateType,
          aggregate_id: record.aggregateId,
          actor_type: record.actorType,
          actor_user_id: record.actorUserId,
          actor_token_id: record.actorTokenId,
          actor_role: record.actorRole,
          region_id: record.regionId,
          action_code: record.actionCode,
          metadata_json: record.metadataJson,
          correlation_id: record.correlationId,
          occurred_at: record.createdAt
        })
        .onConflict((oc) => oc.column('event_id').doNothing())
        .execute();
    },

    async markOutboxProcessed(eventId) {
      await executor
        .updateTable('audit_outbox')
        .set({ processed_at: new Date() })
        .where('event_id', '=', eventId)
        .execute();
    },

    async markOutboxAttemptFailed(eventId, errorMessage) {
      await executor
        .updateTable('audit_outbox')
        .set((eb) => ({
          attempts: eb('attempts', '+', 1),
          last_error: errorMessage.slice(0, 500)
        }))
        .where('event_id', '=', eventId)
        .execute();
    }
  };
}
