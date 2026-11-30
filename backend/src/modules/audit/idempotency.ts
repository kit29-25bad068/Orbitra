import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import { STANDARD_ERROR_CODES } from '@orbitra/shared';
import type { Phase2Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import {
  decodeAndValidateSealKey,
  sealIdempotentResponse,
  unsealIdempotentResponse
} from './sealedReplayCrypto.js';

const UuidSchema = z.string().uuid();

export interface StoredIdempotencyRecord {
  idempotencyKey: string;
  endpointKey: string;
  actorScope: string;
  requestHash: string;
  status: 'IN_PROGRESS' | 'COMPLETED';
  responseStatus: number | null;
  responseBodyJson: Record<string, unknown> | null;
  sealedResponseCiphertext: string | null;
  expiresAt: Date;
}

export interface IdempotencyRepository {
  claimOrGet(input: {
    idempotencyKey: string;
    endpointKey: string;
    actorScope: string;
    requestHash: string;
    expiresAt: Date;
  }): Promise<{ claimed: true } | { claimed: false; existing: StoredIdempotencyRecord }>;

  completeUnsealed(input: {
    idempotencyKey: string;
    endpointKey: string;
    actorScope: string;
    responseStatus: number;
    responseBodyJson: Record<string, unknown>;
  }): Promise<void>;

  completeSealed(input: {
    idempotencyKey: string;
    endpointKey: string;
    actorScope: string;
    responseStatus: number;
    sealedResponseCiphertext: string;
  }): Promise<void>;

  abortInProgress(input: {
    idempotencyKey: string;
    endpointKey: string;
    actorScope: string;
  }): Promise<void>;
}

export function computeCanonicalRequestHash(body: unknown): string {
  const normalized = canonicalizeJson(body ?? {});
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalizeJson(v)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalizeJson(v)}`).join(',')}}`;
}

export interface IdempotencyExecutionOptions<TRes extends Record<string, unknown>> {
  repo: IdempotencyRepository;
  idempotencyKey: string;
  endpointKey: string;
  actorScope: string;
  isSimulated: boolean;
  body: unknown;
  ttlHours: number;
  sealKeyHeader?: string | undefined;
  /** Runs inside domain handler when key is newly claimed; returns HTTP status & payload. */
  execute: () => Promise<{
    status: number;
    body: TRes;
    /** For sealed endpoints when X-Idempotency-Seal-Key is absent, return redacted non-secret replay body. */
    unsealedFallbackSummary?: Record<string, unknown>;
  }>;
  /** Resolves redacted non-secret replay summary when retry omits X-Idempotency-Seal-Key on a sealed row. */
  resolveUnsealedFallback?: () => Promise<Record<string, unknown>>;
}

export interface IdempotencyExecutionResult {
  httpStatus: number;
  replayed: boolean;
  body: Record<string, unknown>;
}

/**
 * Core Idempotency + Sealed Replay Coordinator (DB-10, Blocker 3, Blocker 5).
 * Guarantees mutual exclusivity between response_body_json and sealed_response_ciphertext.
 */
export async function executeWithIdempotency<TRes extends Record<string, unknown>>(
  opts: IdempotencyExecutionOptions<TRes>
): Promise<IdempotencyExecutionResult> {
  const parsedKey = UuidSchema.safeParse(opts.idempotencyKey);
  if (!parsedKey.success) {
    throw AppError.badRequest(
      'Idempotency-Key header must be a valid UUID.',
      STANDARD_ERROR_CODES.BAD_REQUEST
    );
  }
  const normalizedKey = parsedKey.data.toLowerCase();

  // Rule #2 (05_API_SPECIFICATION.md §1.6): validate X-Idempotency-Seal-Key BEFORE DB claim or replay lookup
  if (opts.sealKeyHeader !== undefined) {
    decodeAndValidateSealKey(opts.sealKeyHeader).fill(0);
  }

  if (opts.body && typeof opts.body === 'object') {
    const bodyObj = opts.body as Record<string, unknown>;
    const clientRef =
      typeof bodyObj['clientSubmissionId'] === 'string'
        ? bodyObj['clientSubmissionId']
        : typeof bodyObj['clientUpdateId'] === 'string'
          ? bodyObj['clientUpdateId']
          : null;
    if (clientRef && clientRef.toLowerCase() !== normalizedKey) {
      throw AppError.badRequest(
        'Idempotency-Key header does not match body clientSubmissionId/clientUpdateId.',
        STANDARD_ERROR_CODES.IDEMPOTENCY_KEY_MISMATCH
      );
    }
  }

  const requestHash = computeCanonicalRequestHash(opts.body);
  const expiresAt = new Date(Date.now() + opts.ttlHours * 3_600_000);

  const claim = await opts.repo.claimOrGet({
    idempotencyKey: normalizedKey,
    endpointKey: opts.endpointKey,
    actorScope: opts.actorScope,
    requestHash,
    expiresAt
  });

  if (!claim.claimed) {
    const existing = claim.existing;
    if (existing.expiresAt.getTime() <= Date.now()) {
      throw AppError.conflict(
        'Idempotency window expired; matching prior submission cannot be replayed.',
        STANDARD_ERROR_CODES.DUPLICATE_SUBMISSION_EXPIRED
      );
    }
    if (existing.requestHash !== requestHash) {
      throw AppError.unprocessable(
        'Idempotency-Key was reused with a different request payload.',
        STANDARD_ERROR_CODES.IDEMPOTENCY_CONFLICT
      );
    }
    if (existing.status === 'IN_PROGRESS') {
      throw AppError.conflict(
        'A request with this Idempotency-Key is currently in progress.',
        STANDARD_ERROR_CODES.IDEMPOTENCY_IN_PROGRESS
      );
    }

    // Blocker 3 mutual exclusivity guarantees exactly ONE of sealedResponseCiphertext / responseBodyJson is non-null
    if (existing.sealedResponseCiphertext !== null && existing.responseBodyJson === null) {
      if (opts.sealKeyHeader) {
        const decrypted = unsealIdempotentResponse<Record<string, unknown>>(
          opts.sealKeyHeader,
          existing.sealedResponseCiphertext,
          {
            idempotencyKey: normalizedKey,
            endpointKey: opts.endpointKey,
            actorScope: opts.actorScope,
            isSimulated: opts.isSimulated
          }
        );
        return { httpStatus: existing.responseStatus ?? 201, replayed: true, body: decrypted };
      }

      if (opts.resolveUnsealedFallback) {
        const fallback = await opts.resolveUnsealedFallback();
        return {
          httpStatus: 200,
          replayed: true,
          body: { ...fallback, secretReplayUnavailable: true }
        };
      }

      throw AppError.badRequest(
        'Unsealed replay requires caller/domain lookup when X-Idempotency-Seal-Key is omitted on retry.',
        STANDARD_ERROR_CODES.BAD_REQUEST
      );
    }

    if (existing.responseBodyJson !== null && existing.sealedResponseCiphertext === null) {
      return {
        httpStatus: existing.responseStatus ?? 200,
        replayed: true,
        body: existing.responseBodyJson
      };
    }

    throw AppError.unprocessable(
      'Stored idempotency record violates payload mutual exclusivity.',
      STANDARD_ERROR_CODES.SEAL_ENVELOPE_INTEGRITY_FAILED
    );
  }

  try {
    const fresh = await opts.execute();
    if (opts.sealKeyHeader) {
      const sealedCiphertext = sealIdempotentResponse(opts.sealKeyHeader, fresh.body, {
        idempotencyKey: normalizedKey,
        endpointKey: opts.endpointKey,
        actorScope: opts.actorScope,
        isSimulated: opts.isSimulated
      });
      await opts.repo.completeSealed({
        idempotencyKey: normalizedKey,
        endpointKey: opts.endpointKey,
        actorScope: opts.actorScope,
        responseStatus: fresh.status,
        sealedResponseCiphertext: sealedCiphertext
      });
    } else {
      const storedBody = fresh.unsealedFallbackSummary ?? fresh.body;
      await opts.repo.completeUnsealed({
        idempotencyKey: normalizedKey,
        endpointKey: opts.endpointKey,
        actorScope: opts.actorScope,
        responseStatus: fresh.unsealedFallbackSummary ? 200 : fresh.status,
        responseBodyJson: storedBody
      });
    }
    return { httpStatus: fresh.status, replayed: false, body: fresh.body };
  } catch (err) {
    await opts.repo.abortInProgress({
      idempotencyKey: normalizedKey,
      endpointKey: opts.endpointKey,
      actorScope: opts.actorScope
    });
    throw err;
  }
}

export function createKyselyIdempotencyRepo(db: Kysely<Phase2Database>): IdempotencyRepository {
  return {
    async claimOrGet(input) {
      const inserted = await db
        .insertInto('idempotency_records')
        .values({
          idempotency_key: input.idempotencyKey,
          endpoint_key: input.endpointKey,
          actor_scope: input.actorScope,
          request_hash: input.requestHash,
          status: 'IN_PROGRESS',
          response_status: null,
          response_body_json: null,
          sealed_response_ciphertext: null,
          expires_at: input.expiresAt
        })
        .onConflict((oc) =>
          oc.columns(['idempotency_key', 'endpoint_key', 'actor_scope']).doNothing()
        )
        .returning(['id'])
        .executeTakeFirst();

      if (inserted) {
        return { claimed: true };
      }

      const existing = await db
        .selectFrom('idempotency_records')
        .selectAll()
        .where('idempotency_key', '=', input.idempotencyKey)
        .where('endpoint_key', '=', input.endpointKey)
        .where('actor_scope', '=', input.actorScope)
        .executeTakeFirstOrThrow();

      return {
        claimed: false,
        existing: {
          idempotencyKey: existing.idempotency_key,
          endpointKey: existing.endpoint_key,
          actorScope: existing.actor_scope,
          requestHash: existing.request_hash,
          status: existing.status,
          responseStatus: existing.response_status,
          responseBodyJson: existing.response_body_json,
          sealedResponseCiphertext: existing.sealed_response_ciphertext,
          expiresAt: existing.expires_at
        }
      };
    },

    async completeUnsealed(input) {
      await db
        .updateTable('idempotency_records')
        .set({
          status: 'COMPLETED',
          response_status: input.responseStatus,
          response_body_json: input.responseBodyJson,
          sealed_response_ciphertext: null,
          updated_at: new Date()
        })
        .where('idempotency_key', '=', input.idempotencyKey)
        .where('endpoint_key', '=', input.endpointKey)
        .where('actor_scope', '=', input.actorScope)
        .execute();
    },

    async completeSealed(input) {
      await db
        .updateTable('idempotency_records')
        .set({
          status: 'COMPLETED',
          response_status: input.responseStatus,
          response_body_json: null,
          sealed_response_ciphertext: input.sealedResponseCiphertext,
          updated_at: new Date()
        })
        .where('idempotency_key', '=', input.idempotencyKey)
        .where('endpoint_key', '=', input.endpointKey)
        .where('actor_scope', '=', input.actorScope)
        .execute();
    },

    async abortInProgress(input) {
      await db
        .deleteFrom('idempotency_records')
        .where('idempotency_key', '=', input.idempotencyKey)
        .where('endpoint_key', '=', input.endpointKey)
        .where('actor_scope', '=', input.actorScope)
        .where('status', '=', 'IN_PROGRESS')
        .execute();
    }
  };
}

/**
 * Reusable Express pre-validation hook requiring a valid UUIDv4 Idempotency-Key header
 * matching any clientSubmissionId / clientUpdateId body field.
 */
export function requireIdempotencyHeaders(): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const rawKey = req.header('Idempotency-Key');
    const parsed = UuidSchema.safeParse(rawKey);
    if (!parsed.success) {
      next(AppError.badRequest('Missing or invalid UUID Idempotency-Key header.'));
      return;
    }
    const body = req.body as Record<string, unknown> | undefined;
    const bodyId =
      typeof body?.['clientSubmissionId'] === 'string'
        ? body['clientSubmissionId']
        : typeof body?.['clientUpdateId'] === 'string'
          ? body['clientUpdateId']
          : null;
    if (bodyId && bodyId.toLowerCase() !== parsed.data.toLowerCase()) {
      next(
        AppError.badRequest(
          'Idempotency-Key header must match clientSubmissionId/clientUpdateId.',
          STANDARD_ERROR_CODES.IDEMPOTENCY_KEY_MISMATCH
        )
      );
      return;
    }
    next();
  };
}
