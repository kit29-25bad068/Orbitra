import { AppError } from '../../lib/errors.js';

export const GUEST_TOKEN_INITIAL_TTL_DAYS = 90;
export const GUEST_TOKEN_REFRESH_THRESHOLD_DAYS = 15;
export const GUEST_TOKEN_REFRESH_EXTENSION_DAYS = 30;
export const GUEST_TOKEN_UNLINKED_MAX_DAYS = 180;
export const GUEST_TOKEN_CLOSURE_TTL_DAYS = 30;
export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Intake rule (Doc 03 §1.2): initial token expiry is strictly created_at + 90 days.
 */
export function computeInitialTokenExpiry(createdAt: Date): Date {
  return new Date(createdAt.getTime() + GUEST_TOKEN_INITIAL_TTL_DAYS * DAY_MS);
}

/**
 * Extended active window rule (Doc 03 §1.2):
 * When closed_at IS NULL and an active token is within 15 days of expiry, refresh to
 * GREATEST(expires_at, now + 30d). Unlinked requests are capped at created_at + 180 days;
 * requests actively linked to an unclosed incident refresh without the unlinked 180-day cap
 * until incident closure sets closed_at + 30 days.
 */
export function computeUnclosedTokenRefreshExpiry(params: {
  requestCreatedAt: Date;
  closedAt: Date | null;
  currentExpiresAt: Date;
  isLinkedToActiveIncident: boolean;
  now?: Date;
}): Date | null {
  if (params.closedAt !== null) {
    return null;
  }
  const now = params.now ?? new Date();
  const remainingMs = params.currentExpiresAt.getTime() - now.getTime();
  if (remainingMs > GUEST_TOKEN_REFRESH_THRESHOLD_DAYS * DAY_MS) {
    return null;
  }

  const candidateMs = Math.max(
    params.currentExpiresAt.getTime(),
    now.getTime() + GUEST_TOKEN_REFRESH_EXTENSION_DAYS * DAY_MS
  );

  if (!params.isLinkedToActiveIncident) {
    const unlinkedMaxMs = params.requestCreatedAt.getTime() + GUEST_TOKEN_UNLINKED_MAX_DAYS * DAY_MS;
    const cappedMs = Math.min(unlinkedMaxMs, candidateMs);
    return cappedMs > params.currentExpiresAt.getTime() ? new Date(cappedMs) : null;
  }

  return candidateMs > params.currentExpiresAt.getTime() ? new Date(candidateMs) : null;
}

/**
 * Post-closure rule (04_RBAC_PERMISSION_MATRIX.md §2.1, Doc 03 §1.2):
 * Upon closure, token expiry is deterministically set to closed_at + 30 days.
 */
export function computeClosureTokenExpiry(closedAt: Date): Date {
  return new Date(closedAt.getTime() + GUEST_TOKEN_CLOSURE_TTL_DAYS * DAY_MS);
}

/**
 * Revocation + reissue boundary enforcement:
 * - Closed requests preserve strict closed_at + 30d boundary (reissuance rejected once expired).
 * - Unclosed unlinked requests respect created_at + 180d maximum retention window.
 * - Unclosed incident-linked requests allow up to now + 90d until closure stamps closed_at + 30d.
 */
export function computeReissueTokenExpiry(params: {
  requestCreatedAt: Date;
  closedAt: Date | null;
  previousExpiresAt: Date | null;
  isLinkedToActiveIncident: boolean;
  now?: Date;
}): Date {
  const now = params.now ?? new Date();
  if (params.closedAt !== null) {
    const closureBoundaryMs =
      params.closedAt.getTime() + GUEST_TOKEN_CLOSURE_TTL_DAYS * DAY_MS;
    if (closureBoundaryMs <= now.getTime()) {
      throw AppError.conflict(
        'Cannot reissue guest tracking token after the 30-day post-closure tracking window has expired.',
        'GUEST_TOKEN_CLOSURE_WINDOW_EXPIRED'
      );
    }
    return new Date(closureBoundaryMs);
  }

  const baselineMs = Math.max(
    params.previousExpiresAt?.getTime() ?? 0,
    now.getTime() + GUEST_TOKEN_INITIAL_TTL_DAYS * DAY_MS
  );

  if (!params.isLinkedToActiveIncident) {
    const unlinkedMaxMs =
      params.requestCreatedAt.getTime() + GUEST_TOKEN_UNLINKED_MAX_DAYS * DAY_MS;
    if (unlinkedMaxMs <= now.getTime()) {
      throw AppError.conflict(
        'Cannot reissue guest tracking token beyond the 180-day unlinked request retention boundary.',
        'GUEST_TOKEN_UNLINKED_WINDOW_EXPIRED'
      );
    }
    return new Date(Math.min(unlinkedMaxMs, baselineMs));
  }

  return new Date(baselineMs);
}
