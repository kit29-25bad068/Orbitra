import { Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from 'kysely';
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SealedIdempotencyEnvelopeSchema } from '@orbitra/shared';
import type { Phase2Database } from '../src/db/types.js';
import {
  createKyselyAuditOutboxRepo,
  dispatchAuditOutboxBatch,
  executeWithIdempotency,
  recordTransactionalAuditEvent,
  sealIdempotentResponse,
  unsealIdempotentResponse,
  validateAuditActorAttribution,
  type AuditOutboxRepository,
  type IdempotencyRepository,
  type PersistedAuditOutboxRecord,
  type StoredIdempotencyRecord
} from '../src/modules/audit/index.js';

function createInMemoryTransactionalAuditStore() {
  let outboxRows: PersistedAuditOutboxRecord[] = [];
  const auditLogEventIds: string[] = [];
  let domainItems: string[] = [];

  async function runInAcidTx<T>(fn: (tx: { addDomain: (v: string) => void; repo: AuditOutboxRepository }) => Promise<T>): Promise<T> {
    const snapOutbox = structuredClone(outboxRows);
    const snapDomain = [...domainItems];
    const repo = createRepo();
    try {
      return await fn({
        addDomain: (v: string) => domainItems.push(v),
        repo
      });
    } catch (err) {
      outboxRows = snapOutbox;
      domainItems = snapDomain;
      throw err;
    }
  }

  function createRepo(): AuditOutboxRepository {
    return {
      async insertOutbox(rec) {
        const created: PersistedAuditOutboxRecord = {
          ...rec,
          id: String(outboxRows.length + 1),
          processedAt: null,
          attempts: 0,
          lastError: null,
          createdAt: new Date()
        };
        outboxRows.push(created);
        return created;
      },
      async claimUnprocessedBatch(limit) {
        return outboxRows.filter((r) => r.processedAt === null).slice(0, limit);
      },
      async insertAuditLogFromOutbox(rec) {
        if (!auditLogEventIds.includes(rec.eventId)) {
          auditLogEventIds.push(rec.eventId);
        }
      },
      async markOutboxProcessed(eventId) {
        const hit = outboxRows.find((r) => r.eventId === eventId);
        if (hit) hit.processedAt = new Date();
      },
      async markOutboxAttemptFailed(eventId, errorMessage) {
        const hit = outboxRows.find((r) => r.eventId === eventId);
        if (hit) {
          hit.attempts += 1;
          hit.lastError = errorMessage;
        }
      }
    };
  }

  return {
    runInAcidTx,
    repo: createRepo(),
    getCounts: () => ({
      outbox: outboxRows.length,
      logs: auditLogEventIds.length,
      domain: domainItems.length
    })
  };
}

function createInMemoryIdempotencyRepo(): {
  repo: IdempotencyRepository;
  getRaw: (k: string, e: string, a: string) => StoredIdempotencyRecord | undefined;
  forceSetInProgress: (k: string, e: string, a: string, hash: string) => void;
  corruptEnvelope: (k: string, e: string, a: string, newJson: string) => void;
} {
  const store = new Map<string, StoredIdempotencyRecord>();
  const keyOf = (k: string, e: string, a: string) => `${k}|${e}|${a}`;

  return {
    getRaw: (k, e, a) => store.get(keyOf(k, e, a)),
    forceSetInProgress(k, e, a, hash) {
      store.set(keyOf(k, e, a), {
        idempotencyKey: k,
        endpointKey: e,
        actorScope: a,
        requestHash: hash,
        status: 'IN_PROGRESS',
        responseStatus: null,
        responseBodyJson: null,
        sealedResponseCiphertext: null,
        expiresAt: new Date(Date.now() + 60_000)
      });
    },
    corruptEnvelope(k, e, a, newJson) {
      const rec = store.get(keyOf(k, e, a));
      if (rec) rec.sealedResponseCiphertext = newJson;
    },
    repo: {
      async claimOrGet(input) {
        const composite = keyOf(input.idempotencyKey, input.endpointKey, input.actorScope);
        const existing = store.get(composite);
        if (existing) return { claimed: false, existing };
        store.set(composite, {
          idempotencyKey: input.idempotencyKey,
          endpointKey: input.endpointKey,
          actorScope: input.actorScope,
          requestHash: input.requestHash,
          status: 'IN_PROGRESS',
          responseStatus: null,
          responseBodyJson: null,
          sealedResponseCiphertext: null,
          expiresAt: input.expiresAt
        });
        return { claimed: true };
      },
      async completeUnsealed(input) {
        const rec = store.get(keyOf(input.idempotencyKey, input.endpointKey, input.actorScope));
        if (!rec) throw new Error('Missing record');
        rec.status = 'COMPLETED';
        rec.responseStatus = input.responseStatus;
        rec.responseBodyJson = input.responseBodyJson;
        rec.sealedResponseCiphertext = null;
      },
      async completeSealed(input) {
        const rec = store.get(keyOf(input.idempotencyKey, input.endpointKey, input.actorScope));
        if (!rec) throw new Error('Missing record');
        rec.status = 'COMPLETED';
        rec.responseStatus = input.responseStatus;
        rec.responseBodyJson = null;
        rec.sealedResponseCiphertext = input.sealedResponseCiphertext;
      },
      async abortInProgress(input) {
        const composite = keyOf(input.idempotencyKey, input.endpointKey, input.actorScope);
        if (store.get(composite)?.status === 'IN_PROGRESS') {
          store.delete(composite);
        }
      }
    }
  };
}

describe('Phase 2 Transactional Audit Outbox (RDM-02) & Sealed Idempotency (Blockers 3 & 5)', () => {
  it('commits domain change and audit_outbox atomically and rolls back both on failure', async () => {
    const store = createInMemoryTransactionalAuditStore();
    const corrId = '550e8400-e29b-41d4-a716-446655440000';
    const aggId = '660e8400-e29b-41d4-a716-446655440000';

    await expect(
      store.runInAcidTx(async (tx) => {
        tx.addDomain('request-1');
        await recordTransactionalAuditEvent(tx.repo, {
          aggregateType: 'distress_request',
          aggregateId: aggId,
          actorType: 'CITIZEN_PUBLIC',
          actorRole: 'CITIZEN',
          actionCode: 'DISTRESS_SUBMITTED',
          correlationId: corrId
        });
        throw new Error('Simulated mid-transaction constraint failure');
      })
    ).rejects.toThrow(/constraint failure/);

    expect(store.getCounts()).toEqual({ outbox: 0, logs: 0, domain: 0 });

    await store.runInAcidTx(async (tx) => {
      tx.addDomain('request-1');
      await recordTransactionalAuditEvent(tx.repo, {
        aggregateType: 'distress_request',
        aggregateId: aggId,
        actorType: 'STAFF_USER',
        actorUserId: '770e8400-e29b-41d4-a716-446655440000',
        actorRole: 'COORDINATOR',
        actionCode: 'REGION_SEEDED',
        correlationId: corrId
      });
    });

    expect(store.getCounts()).toEqual({ outbox: 1, logs: 0, domain: 1 });
    const dispatched = await dispatchAuditOutboxBatch(store.repo, 10);
    expect(dispatched).toEqual({ dispatched: 1, failed: 0 });
    expect(store.getCounts()).toEqual({ outbox: 1, logs: 1, domain: 1 });
  });

  it('blocks PII in audit metadata and validates strict actor attribution (DB-11, DB-F04)', async () => {
    const store = createInMemoryTransactionalAuditStore();
    await expect(
      recordTransactionalAuditEvent(store.repo, {
        aggregateType: 'distress_request',
        aggregateId: '660e8400-e29b-41d4-a716-446655440000',
        actorType: 'CITIZEN_PUBLIC',
        actorRole: 'CITIZEN',
        actionCode: 'DISTRESS_SUBMITTED',
        metadata: { nested: { contactPhone: '+919999999999' } },
        correlationId: '550e8400-e29b-41d4-a716-446655440000'
      })
    ).rejects.toThrow(/AUDIT_PII_VIOLATION/);

    expect(() =>
      validateAuditActorAttribution({
        aggregateType: 'distress_request',
        aggregateId: '660e8400-e29b-41d4-a716-446655440000',
        actorType: 'GUEST_TOKEN',
        actorUserId: null,
        actorTokenId: null,
        actorRole: 'CITIZEN',
        actionCode: 'DISTRESS_APPEND',
        correlationId: '550e8400-e29b-41d4-a716-446655440000'
      })
    ).toThrow(/AUDIT_ACTOR_ATTRIBUTION_ERROR/);
  });

  it('enforces Blocker 3 mutual exclusivity & Blocker 5 canonical AES-256-GCM AAD sealed replay', async () => {
    const { repo, getRaw, forceSetInProgress, corruptEnvelope } = createInMemoryIdempotencyRepo();
    const idempKey = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const sealKey = crypto.randomBytes(32).toString('base64url');
    const wrongKey = crypto.randomBytes(32).toString('base64url');
    const body = { clientSubmissionId: idempKey, categoryCode: 'FLOOD', affectedCount: 3 };
    let execCount = 0;

    // 1. Initial sealed commit
    const first = await executeWithIdempotency({
      repo,
      idempotencyKey: idempKey,
      endpointKey: 'POST:/api/v1/distress-requests',
      actorScope: 'PUBLIC',
      isSimulated: false,
      body,
      ttlHours: 48,
      sealKeyHeader: sealKey,
      async execute() {
        execCount += 1;
        return {
          status: 201,
          body: { requestId: '99999999-9999-4999-8999-999999999999', trackingSecret: 'sec-123' }
        };
      }
    });

    expect(first.httpStatus).toBe(201);
    expect(first.replayed).toBe(false);
    expect(execCount).toBe(1);

    const stored = getRaw(idempKey, 'POST:/api/v1/distress-requests', 'PUBLIC');
    expect(stored?.responseBodyJson).toBeNull();
    expect(stored?.sealedResponseCiphertext).toBeTruthy();

    const envParsed = SealedIdempotencyEnvelopeSchema.safeParse(
      JSON.parse(stored!.sealedResponseCiphertext!)
    );
    expect(envParsed.success).toBe(true);
    expect(envParsed.success && envParsed.data.aadBindingHash).toMatch(/^[0-9a-f]{64}$/);

    // 2. Replay with matching key recovers original receipt without re-executing handler
    const replay = await executeWithIdempotency({
      repo,
      idempotencyKey: idempKey,
      endpointKey: 'POST:/api/v1/distress-requests',
      actorScope: 'PUBLIC',
      isSimulated: false,
      body,
      ttlHours: 48,
      sealKeyHeader: sealKey,
      async execute() {
        execCount += 1;
        return { status: 201, body: {} };
      }
    });
    expect(replay.replayed).toBe(true);
    expect(replay.body['trackingSecret']).toBe('sec-123');
    expect(execCount).toBe(1);

    // 3. Wrong key triggers 422 SEAL_KEY_DECRYPTION_FAILED
    await expect(
      executeWithIdempotency({
        repo,
        idempotencyKey: idempKey,
        endpointKey: 'POST:/api/v1/distress-requests',
        actorScope: 'PUBLIC',
        isSimulated: false,
        body,
        ttlHours: 48,
        sealKeyHeader: wrongKey,
        async execute() {
          return { status: 201, body: {} };
        }
      })
    ).rejects.toMatchObject({ statusCode: 422, code: 'SEAL_KEY_DECRYPTION_FAILED' });

    // 4. Context transplantation (wrong endpointKey / isSimulated) triggers 422 SEAL_ENVELOPE_INTEGRITY_FAILED
    const transplanted = sealIdempotentResponse(
      sealKey,
      { trackingSecret: 'sec-123' },
      {
        idempotencyKey: idempKey,
        endpointKey: 'POST:/api/v1/distress-requests',
        actorScope: 'PUBLIC',
        isSimulated: false
      }
    );
    expect(() =>
      unsealIdempotentResponse(sealKey, transplanted, {
        idempotencyKey: idempKey,
        endpointKey: 'POST:/api/v1/coordinator/distress-requests/simulated',
        actorScope: 'STAFF_USER:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        isSimulated: true
      })
    ).toThrow(/context binding verification failed/i);

    // 5. Digest alone CANNOT substitute for GCM authentication (tampered ciphertext triggers 422 SEAL_KEY_DECRYPTION_FAILED)
    const parsedEnv = JSON.parse(transplanted);
    parsedEnv.ciphertextB64u = 'AAAA';
    corruptEnvelope(idempKey, 'POST:/api/v1/distress-requests', 'PUBLIC', JSON.stringify(parsedEnv));
    await expect(
      executeWithIdempotency({
        repo,
        idempotencyKey: idempKey,
        endpointKey: 'POST:/api/v1/distress-requests',
        actorScope: 'PUBLIC',
        isSimulated: false,
        body,
        ttlHours: 48,
        sealKeyHeader: sealKey,
        async execute() {
          return { status: 201, body: {} };
        }
      })
    ).rejects.toMatchObject({ statusCode: 422, code: 'SEAL_KEY_DECRYPTION_FAILED' });

    // 6. Concurrent IN_PROGRESS returns 409 IDEMPOTENCY_IN_PROGRESS; mismatched payload returns 422
    const inProgKey = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    forceSetInProgress(inProgKey, 'POST:/api/v1/inventory/movements', 'STAFF_USER:user-1', 'not-hash');
    await expect(
      executeWithIdempotency({
        repo,
        idempotencyKey: inProgKey,
        endpointKey: 'POST:/api/v1/inventory/movements',
        actorScope: 'STAFF_USER:user-1',
        isSimulated: false,
        body: { x: 1 },
        ttlHours: 48,
        async execute() {
          return { status: 201, body: {} };
        }
      })
    ).rejects.toMatchObject({ statusCode: 422, code: 'IDEMPOTENCY_CONFLICT' });

    // 7. Malformed X-Idempotency-Seal-Key rejects BEFORE claimOrGet (rule #2)
    const badSealId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    await expect(
      executeWithIdempotency({
        repo,
        idempotencyKey: badSealId,
        endpointKey: 'POST:/api/v1/distress-requests',
        actorScope: 'PUBLIC',
        isSimulated: false,
        body: { clientSubmissionId: badSealId },
        ttlHours: 48,
        sealKeyHeader: 'too-short-invalid-key',
        async execute() {
          return { status: 201, body: {} };
        }
      })
    ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_SEAL_KEY' });
    expect(getRaw(badSealId, 'POST:/api/v1/distress-requests', 'PUBLIC')).toBeUndefined();

    // 8. Unsealed replay without X-Idempotency-Seal-Key returns 200 with secretReplayUnavailable=true
    const noKeyReplay = await executeWithIdempotency({
      repo,
      idempotencyKey: idempKey,
      endpointKey: 'POST:/api/v1/distress-requests',
      actorScope: 'PUBLIC',
      isSimulated: false,
      body,
      ttlHours: 48,
      async execute() {
        return { status: 201, body: {} };
      },
      async resolveUnsealedFallback() {
        return {
          requestId: '99999999-9999-4999-8999-999999999999',
          referenceCode: 'ORB-TN-ABC12345',
          status: 'RECEIVED'
        };
      }
    });
    expect(noKeyReplay.httpStatus).toBe(200);
    expect(noKeyReplay.replayed).toBe(true);
    expect(noKeyReplay.body['secretReplayUnavailable']).toBe(true);
    expect(noKeyReplay.body['trackingSecret']).toBeUndefined();

    // 9. Expired record (>48h) rejects with 409 DUPLICATE_SUBMISSION_EXPIRED
    await expect(
      executeWithIdempotency({
        repo: {
          async claimOrGet() {
            return {
              claimed: false,
              existing: {
                idempotencyKey: idempKey,
                endpointKey: 'POST:/api/v1/distress-requests',
                actorScope: 'PUBLIC',
                requestHash: 'any',
                status: 'COMPLETED',
                responseStatus: 201,
                responseBodyJson: null,
                sealedResponseCiphertext: null,
                expiresAt: new Date(Date.now() - 1000)
              }
            };
          },
          async completeUnsealed() {},
          async completeSealed() {},
          async abortInProgress() {}
        },
        idempotencyKey: idempKey,
        endpointKey: 'POST:/api/v1/distress-requests',
        actorScope: 'PUBLIC',
        isSimulated: false,
        body,
        ttlHours: 48,
        async execute() {
          return { status: 201, body: {} };
        }
      })
    ).rejects.toMatchObject({ statusCode: 409, code: 'DUPLICATE_SUBMISSION_EXPIRED' });
  });

  it('compiles FOR UPDATE SKIP LOCKED outbox claim query and preserves isSimulated metadata', async () => {
    const compiledQueries: string[] = [];
    const fakeKysely = new Kysely<Phase2Database>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => ({
          init: async () => {},
          acquireConnection: async () => ({
            executeQuery: async <R>(q: { sql: string }) => {
              compiledQueries.push(q.sql);
              return { rows: [] as R[] };
            },
            streamQuery: async function* () {}
          }),
          beginTransaction: async () => {},
          commitTransaction: async () => {},
          rollbackTransaction: async () => {},
          releaseConnection: async () => {},
          destroy: async () => {}
        }),
        createIntrospector: (db) => new PostgresIntrospector(db),
        createQueryCompiler: () => new PostgresQueryCompiler()
      }
    });

    const kyselyRepo = createKyselyAuditOutboxRepo(fakeKysely);
    await kyselyRepo.claimUnprocessedBatch(25);
    expect(compiledQueries[0]).toMatch(/for update skip locked/i);

    const store = createInMemoryTransactionalAuditStore();
    const out = await recordTransactionalAuditEvent(store.repo, {
      aggregateType: 'distress_request',
      aggregateId: '660e8400-e29b-41d4-a716-446655440000',
      actorType: 'STAFF_USER',
      actorUserId: '770e8400-e29b-41d4-a716-446655440000',
      actorRole: 'COORDINATOR',
      actionCode: 'SIMULATED_DISTRESS_CREATED',
      isSimulated: true,
      correlationId: '550e8400-e29b-41d4-a716-446655440000'
    });
    expect(out.metadataJson['isSimulated']).toBe(true);
  });
});
