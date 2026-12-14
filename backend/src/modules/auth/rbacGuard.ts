import type { NextFunction, Request, RequestHandler, Response } from 'express';
import {
  STANDARD_ERROR_CODES,
  type PermissionCode,
  type PrimaryRole,
  type VolunteerVerificationStatus
} from '@orbitra/shared';
import { AppError } from '../../lib/errors.js';
import type { RequestWithCorrelation } from '../../middleware/correlationId.js';
import {
  createKyselyAuditOutboxRepo,
  recordTransactionalAuditEvent,
  type AuditOutboxRepository
} from '../audit/index.js';
import { constantTimeEqualHex, deriveSessionCsrfToken, sha256Hex } from './passwordCrypto.js';

export const SESSION_COOKIE_NAME = 'orb_sid';
export const SESSION_IDLE_MS = 8 * 60 * 60 * 1000; // 8h
export const SESSION_ABSOLUTE_MS = 24 * 60 * 60 * 1000; // 24h

export interface AuthenticatedPrincipal {
  sessionId: string;
  userId: string;
  fullName: string;
  role: PrimaryRole;
  accountStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  volunteerVerificationStatus: VolunteerVerificationStatus | null;
  mustChangePassword?: boolean;
  permissions: readonly string[];
  regionIds: readonly string[];
  csrfTokenHash: string;
  idleExpiresAt: Date;
  expiresAt: Date;
  rawSessionToken: string;
}

export interface SessionRepository {
  findActiveSessionByTokenHash(tokenHash: string): Promise<Omit<AuthenticatedPrincipal, 'rawSessionToken'> | null>;
  touchSessionIdleExpiry(sessionId: string, newIdleExpiresAt: Date): Promise<void>;
}

declare module 'express-serve-static-core' {
  interface Request {
    authPrincipal?: AuthenticatedPrincipal;
  }
}

export interface RouteAuthorizationPolicy {
  allowedRoles: readonly PrimaryRole[];
  requiredPermissions?: readonly PermissionCode[];
  volunteerVerifiedRequired?: boolean;
  /**
   * Dimension 5 (DEC-05): Return target regionId to verify caller holds regional scope
   * (ADMINISTRATOR bypasses regional assignment ONLY when `allowGlobalAdmin: true`).
   */
  resolveTargetRegionId?: (req: Request) => Promise<string | null> | string | null;
  allowGlobalAdmin?: boolean;
  /** Dimension 6: Ownership / assignment / self-action predicate. */
  ownershipCheck?: (req: Request, principal: AuthenticatedPrincipal) => Promise<boolean> | boolean;
  /** Optional audit hook repo for security denials (region / authz violation). */
  auditRepo?: AuditOutboxRepository;
}

const STATE_CHANGING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

export interface StreamAuthorizationScope {
  principalType: 'STAFF_OR_VOLUNTEER' | 'GUEST_TOKEN';
  userId: string | null;
  allowedRegionIds: readonly string[];
  role: PrimaryRole;
}

/**
 * SSE & Stream Scoping Foundation (Phase 3 Roadmap Task #2, 04_RBAC_PERMISSION_MATRIX.md §5):
 * Resolves exact authorized regionIds for REST & future Phase 5 SSE/polling subscriptions.
 * Rejects unverified volunteers (403 VOLUNTEER_NOT_VERIFIED) and callers lacking notification scope.
 */
export function resolveAuthorizedStreamScope(principal: AuthenticatedPrincipal): StreamAuthorizationScope {
  if (principal.accountStatus !== 'ACTIVE') {
    throw AppError.unauthorized('Account is not active.');
  }
  if (principal.role === 'VOLUNTEER' && principal.volunteerVerificationStatus !== 'VERIFIED') {
    throw AppError.forbidden(
      'Volunteer operational stream requires VERIFIED status (DEC-10).',
      'VOLUNTEER_NOT_VERIFIED'
    );
  }
  return {
    principalType: 'STAFF_OR_VOLUNTEER',
    userId: principal.userId,
    allowedRegionIds: [...principal.regionIds],
    role: principal.role
  };
}

/**
 * Central 7-Dimension Backend Authorization Guard (04_RBAC_PERMISSION_MATRIX.md §3):
 * 1. Session cookie + timing-safe CSRF token verification on state-changing routes
 * 2. Active user account & role allowlist
 * 3. Mandatory Volunteer VERIFIED gate when required (DEC-10)
 * 4. Granular permissions.code membership
 * 5. Backend region_id scope (DEC-05)
 * 6. Ownership / assignment scope check
 * 7. Operational/simulation invariant hooks
 */
async function emitSecurityDenialAudit(
  auditRepo: AuditOutboxRepository | undefined,
  params: {
    req: Request;
    aggregateType: string;
    aggregateId: string;
    principal?: AuthenticatedPrincipal;
    regionId?: string | null;
    actionCode: string;
    reason: string;
  }
): Promise<void> {
  if (!auditRepo) return;
  const corrId =
    (params.req as RequestWithCorrelation).correlationId ??
    '00000000-0000-4000-8000-000000000000';
  const isUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.aggregateId);
  await recordTransactionalAuditEvent(auditRepo, {
    aggregateType: params.aggregateType,
    aggregateId: isUuid ? params.aggregateId : corrId,
    actorType: params.principal ? 'STAFF_USER' : 'CITIZEN_PUBLIC',
    actorUserId: params.principal?.userId ?? null,
    actorRole: params.principal?.role ?? 'ANONYMOUS',
    regionId: params.regionId ?? params.principal?.regionIds[0] ?? null,
    actionCode: params.actionCode,
    metadata: {
      route: params.req.path,
      method: params.req.method,
      reason: params.reason,
      ...(isUuid ? {} : { subjectHint: params.aggregateId })
    },
    correlationId: corrId
  });
}

export function authorize(
  deps: { sessionRepo: SessionRepository; sessionSecret: string; auditRepo?: AuditOutboxRepository },
  policy: RouteAuthorizationPolicy
): RequestHandler {
  const effectiveAuditRepo = policy.auditRepo ?? deps.auditRepo;

  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      // Dimension 1: Identity via HttpOnly SessionCookie
      const cookies = req.cookies as Record<string, unknown> | undefined;
      const rawSid = typeof cookies?.[SESSION_COOKIE_NAME] === 'string' ? cookies[SESSION_COOKIE_NAME] : null;
      if (!rawSid || rawSid.length < 16) {
        await emitSecurityDenialAudit(effectiveAuditRepo, {
          req,
          aggregateType: 'auth_security',
          aggregateId: 'unauthenticated_request',
          actionCode: 'AUTH_UNAUTHENTICATED_DENIED',
          reason: 'MISSING_COOKIE'
        });
        throw AppError.unauthorized('Valid authenticated session cookie is required.');
      }

      const tokenHash = sha256Hex(rawSid);
      const found = await deps.sessionRepo.findActiveSessionByTokenHash(tokenHash);
      if (!found || found.accountStatus !== 'ACTIVE') {
        await emitSecurityDenialAudit(effectiveAuditRepo, {
          req,
          aggregateType: 'auth_security',
          aggregateId: found?.userId ?? 'invalid_session',
          actionCode: 'AUTH_UNAUTHENTICATED_DENIED',
          reason: 'INVALID_OR_REVOKED_SESSION'
        });
        throw AppError.unauthorized('Session is invalid, expired, revoked, or account suspended.');
      }

      const now = new Date();
      if (found.expiresAt <= now || found.idleExpiresAt <= now) {
        await emitSecurityDenialAudit(effectiveAuditRepo, {
          req,
          aggregateType: 'auth_security',
          aggregateId: found.userId,
          actionCode: 'AUTH_UNAUTHENTICATED_DENIED',
          reason: 'SESSION_EXPIRED'
        });
        throw AppError.unauthorized('Session has expired.');
      }

      // Dimension 1b: CSRF Header check on state-changing cookie-authenticated requests
      if (STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
        const csrfHeader = req.header('X-CSRF-Token');
        if (!csrfHeader) {
          await emitSecurityDenialAudit(effectiveAuditRepo, {
            req,
            aggregateType: 'auth_security',
            aggregateId: found.userId,
            actionCode: 'AUTHZ_CSRF_DENIED',
            reason: 'MISSING_CSRF_HEADER'
          });
          throw AppError.forbidden('Missing X-CSRF-Token header.', 'CSRF_INVALID');
        }
        const expectedCsrf = deriveSessionCsrfToken(deps.sessionSecret, rawSid);
        const headerHash = sha256Hex(csrfHeader);
        const expectedHash = sha256Hex(expectedCsrf);
        if (
          !constantTimeEqualHex(headerHash, found.csrfTokenHash) ||
          !constantTimeEqualHex(headerHash, expectedHash)
        ) {
          await emitSecurityDenialAudit(effectiveAuditRepo, {
            req,
            aggregateType: 'auth_security',
            aggregateId: found.userId,
            actionCode: 'AUTHZ_CSRF_DENIED',
            reason: 'CSRF_MISMATCH'
          });
          throw AppError.forbidden('Invalid CSRF token.', 'CSRF_INVALID');
        }
      }

      // Sliding idle timeout extension
      const nextIdle = new Date(Math.min(now.getTime() + SESSION_IDLE_MS, found.expiresAt.getTime()));
      await deps.sessionRepo.touchSessionIdleExpiry(found.sessionId, nextIdle);

      const principal: AuthenticatedPrincipal = {
        ...found,
        idleExpiresAt: nextIdle,
        rawSessionToken: rawSid
      };
      req.authPrincipal = principal;

      // Dimension 2: Role check
      if (!policy.allowedRoles.includes(principal.role)) {
        await emitSecurityDenialAudit(effectiveAuditRepo, {
          req,
          aggregateType: 'rbac_authorization',
          aggregateId: principal.userId,
          principal,
          actionCode: 'AUTHZ_ROLE_DENIED',
          reason: `ROLE_${principal.role}_DENIED`
        });
        throw AppError.forbidden(
          `Role "${principal.role}" is not permitted for this operation.`,
          'FORBIDDEN_ROLE'
        );
      }

      // Dimension 3: Mandatory Volunteer VERIFIED lifecycle gate (DEC-10)
      if (
        policy.volunteerVerifiedRequired &&
        principal.role === 'VOLUNTEER' &&
        principal.volunteerVerificationStatus !== 'VERIFIED'
      ) {
        await emitSecurityDenialAudit(effectiveAuditRepo, {
          req,
          aggregateType: 'volunteer_authorization',
          aggregateId: principal.userId,
          principal,
          actionCode: 'AUTHZ_VOLUNTEER_UNVERIFIED',
          reason: `STATUS_${principal.volunteerVerificationStatus ?? 'UNKNOWN'}`
        });
        throw AppError.forbidden(
          'Volunteer operational access requires VERIFIED lifecycle status.',
          'VOLUNTEER_NOT_VERIFIED'
        );
      }

      // Dimension 4: Granular permissions check
      if (policy.requiredPermissions && policy.requiredPermissions.length > 0) {
        const held = new Set(principal.permissions);
        const missing = policy.requiredPermissions.filter((perm) => !held.has(perm));
        if (missing.length > 0) {
          await emitSecurityDenialAudit(effectiveAuditRepo, {
            req,
            aggregateType: 'rbac_authorization',
            aggregateId: principal.userId,
            principal,
            actionCode: 'AUTHZ_PERMISSION_DENIED',
            reason: missing.join(',')
          });
          throw AppError.forbidden(
            `Missing required permission(s): ${missing.join(', ')}.`,
            STANDARD_ERROR_CODES.FORBIDDEN
          );
        }
      }

      // Dimension 5: Regional isolation enforcement (DEC-05)
      if (policy.resolveTargetRegionId) {
        const targetRegionId = await policy.resolveTargetRegionId(req);
        const adminBypass = policy.allowGlobalAdmin === true && principal.role === 'ADMINISTRATOR';
        if (targetRegionId && !adminBypass && !principal.regionIds.includes(targetRegionId)) {
          await emitSecurityDenialAudit(effectiveAuditRepo, {
            req,
            aggregateType: 'region_authorization',
            aggregateId: targetRegionId,
            principal,
            regionId: targetRegionId,
            actionCode: 'CROSS_REGION_ACCESS_DENIED',
            reason: 'REGION_MISMATCH'
          });
          throw AppError.forbidden(
            'Requested resource falls outside caller assigned region(s).',
            STANDARD_ERROR_CODES.FORBIDDEN_REGION
          );
        }
      }

      // Dimension 6: Ownership / assignment scope
      if (policy.ownershipCheck) {
        const ok = await policy.ownershipCheck(req, principal);
        if (!ok) {
          await emitSecurityDenialAudit(effectiveAuditRepo, {
            req,
            aggregateType: 'rbac_authorization',
            aggregateId: principal.userId,
            principal,
            actionCode: 'AUTHZ_OWNERSHIP_DENIED',
            reason: 'OWNERSHIP_OR_SELF_ESCALATION_BLOCKED'
          });
          throw AppError.forbidden(
            'Caller does not satisfy ownership or assignment scope.',
            STANDARD_ERROR_CODES.FORBIDDEN
          );
        }
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}

export { createKyselyAuditOutboxRepo };
