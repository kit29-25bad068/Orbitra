import { z } from 'zod';

export const FieldErrorSchema = z.object({
  field: z.string().min(1),
  message: z.string().min(1)
});

export type FieldError = z.infer<typeof FieldErrorSchema>;

export const ConflictDetailsSchema = z.looseObject({
  serverCurrentStatus: z.string().optional(),
  preservedFieldUpdateId: z.string().uuid().optional(),
  syncConflictStatus: z.string().optional(),
  localCacheAction: z.enum(['PURGE_TASK_CACHE', 'KEEP_CACHE']).optional()
});

export type ConflictDetails = z.infer<typeof ConflictDetailsSchema>;

export const ErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    correlationId: z.string().uuid(),
    retryable: z.boolean(),
    fieldErrors: z.array(FieldErrorSchema).max(200).optional(),
    conflictDetails: ConflictDetailsSchema.optional()
  })
});

export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;

export const STANDARD_ERROR_CODES = {
  BAD_REQUEST: 'BAD_REQUEST',
  INVALID_SEAL_KEY: 'INVALID_SEAL_KEY',
  IDEMPOTENCY_KEY_MISMATCH: 'IDEMPOTENCY_KEY_MISMATCH',
  IDEMPOTENCY_IN_PROGRESS: 'IDEMPOTENCY_IN_PROGRESS',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  DUPLICATE_SUBMISSION_EXPIRED: 'DUPLICATE_SUBMISSION_EXPIRED',
  SEAL_KEY_DECRYPTION_FAILED: 'SEAL_KEY_DECRYPTION_FAILED',
  SEAL_ENVELOPE_INTEGRITY_FAILED: 'SEAL_ENVELOPE_INTEGRITY_FAILED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  FORBIDDEN_REGION: 'FORBIDDEN_REGION',
  SIMULATION_CREATION_DENIED: 'SIMULATION_CREATION_DENIED',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  OPTIMISTIC_LOCK_CONFLICT: 'OPTIMISTIC_LOCK_CONFLICT',
  ASSIGNMENT_CONFLICT: 'ASSIGNMENT_CONFLICT',
  OFFLINE_ASSIGNMENT_STALE_CONFLICT: 'OFFLINE_ASSIGNMENT_STALE_CONFLICT',
  INSUFFICIENT_INVENTORY: 'INSUFFICIENT_INVENTORY',
  INVALID_INCIDENT_TRANSITION: 'INVALID_INCIDENT_TRANSITION',
  VOLUNTEER_NOT_VERIFIED: 'VOLUNTEER_NOT_VERIFIED',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE'
} as const;

export type StandardErrorCode =
  (typeof STANDARD_ERROR_CODES)[keyof typeof STANDARD_ERROR_CODES];

export function isHttpStatusRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

export const HealthCheckStateSchema = z.enum(['OK', 'DEGRADED', 'DOWN']);
export type HealthCheckState = z.infer<typeof HealthCheckStateSchema>;

export const HealthResponseSchema = z.object({
  status: HealthCheckStateSchema,
  timestamp: z.string().datetime(),
  checks: z.object({
    database: HealthCheckStateSchema,
    postgis: HealthCheckStateSchema,
    worker: HealthCheckStateSchema
  })
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/**
 * Exact Sealed Replay Envelope & Deterministic Canonical AAD Contract (Blocker 5).
 * Both client PWA and Express backend derive the exact same UTF-8 AAD byte sequence:
 * ORBITRA:v1|<idempotency_key>|<endpoint_key>|<actor_scope>|<is_simulated>
 */
export const SealedIdempotencyEnvelopeSchema = z.object({
  v: z.literal(1),
  alg: z.literal('AES-256-GCM'),
  ivB64u: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
  tagB64u: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  ciphertextB64u: z.string().regex(/^[A-Za-z0-9_-]+$/),
  aadBindingHash: z.string().regex(/^[0-9a-f]{64}$/)
});

export type SealedIdempotencyEnvelope = z.infer<typeof SealedIdempotencyEnvelopeSchema>;

export const SealKeyHeaderSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export interface CanonicalAadInput {
  idempotencyKey: string;
  endpointKey: 'POST:/api/v1/distress-requests' | 'POST:/api/v1/coordinator/distress-requests/simulated' | string;
  actorScope: string;
  isSimulated: boolean;
}

export function buildCanonicalSealedAadString(input: CanonicalAadInput): string {
  const normalizedKey = input.idempotencyKey.trim().toLowerCase();
  const normalizedActorScope =
    input.actorScope === 'PUBLIC'
      ? 'PUBLIC'
      : input.actorScope.replace(/^(GUEST_TOKEN:|STAFF_USER:)(.+)$/i, (_, pfx, id) => `${pfx.toUpperCase()}${id.toLowerCase()}`);
  const simLiteral = input.isSimulated ? 'true' : 'false';
  return `ORBITRA:v1|${normalizedKey}|${input.endpointKey}|${normalizedActorScope}|${simLiteral}`;
}
