import { Router } from 'express';
import {
  LoginRequestSchema,
  PasswordForgotRequestSchema,
  PasswordResetRequestSchema,
  SessionInfoResponseSchema
} from '@orbitra/shared';
import { AppError } from '../../lib/errors.js';
import type { RequestWithCorrelation } from '../../middleware/correlationId.js';
import { recordTransactionalAuditEvent, type AuditOutboxRepository } from '../audit/index.js';
import { AdaptiveDualKeyRateLimiter } from '../distress/index.js';
import type { AuthRepository } from './authRepoTypes.js';
import {
  deriveSessionCsrfToken,
  generateOpaqueToken256,
  hashPasswordArgon2id,
  sha256Hex,
  verifyPasswordArgon2id
} from './passwordCrypto.js';
import {
  authorize,
  SESSION_ABSOLUTE_MS,
  SESSION_COOKIE_NAME,
  SESSION_IDLE_MS,
  type SessionRepository
} from './rbacGuard.js';

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export interface AuthRouterDeps {
  authRepo: AuthRepository;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  cookieSecure: boolean;
  auditRepo?: AuditOutboxRepository;
  /** Optional test/operational hook invoked ONLY on server when a reset token is generated. */
  onPasswordResetTokenIssued?: (userId: string, resetToken: string) => void;
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();
  const loginLimiter = new AdaptiveDualKeyRateLimiter({ maxPerDevice: 40, maxPerSubnet: 200 });

  router.post('/login', async (req, res) => {
    loginLimiter.consumeOrThrow({
      routeKey: 'auth_login',
      ip: req.ip,
      deviceToken: req.header('X-Client-Device-Token')
    });
    const body = LoginRequestSchema.parse(req.body);
    const correlationId = (req as RequestWithCorrelation).correlationId!;
    const user = await deps.authRepo.findUserByIdentifier(body.identifier);

    if (!user) {
      throw AppError.unauthorized('Invalid login credentials.');
    }
    if (user.accountStatus !== 'ACTIVE') {
      throw AppError.unauthorized('Account is suspended or deactivated.');
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw AppError.tooManyRequests(
        'Account temporarily locked after consecutive failed login attempts.'
      );
    }

    const passwordOk = await verifyPasswordArgon2id(user.passwordHash, body.password);
    if (!passwordOk) {
      const nextCount = user.failedLoginCount + 1;
      const lockedUntil =
        nextCount >= MAX_FAILED_LOGIN_ATTEMPTS ? new Date(Date.now() + LOCKOUT_DURATION_MS) : null;
      await deps.authRepo.recordFailedLoginAttempt(user.id, nextCount, lockedUntil);
      if (deps.auditRepo) {
        await recordTransactionalAuditEvent(deps.auditRepo, {
          aggregateType: 'session_security',
          aggregateId: user.id,
          actorType: 'STAFF_USER',
          actorUserId: user.id,
          actorRole: user.role,
          regionId: user.regionIds[0] ?? null,
          actionCode: lockedUntil ? 'AUTH_ACCOUNT_LOCKED' : 'AUTH_LOGIN_FAILED',
          metadata: { failedCount: nextCount },
          correlationId
        });
      }
      if (lockedUntil) {
        throw AppError.tooManyRequests(
          'Account temporarily locked after 5 consecutive failed login attempts.'
        );
      }
      throw AppError.unauthorized('Invalid login credentials.');
    }

    const rawSid = generateOpaqueToken256();
    const csrfToken = deriveSessionCsrfToken(deps.sessionSecret, rawSid);
    const nowMs = Date.now();
    const idleExpiresAt = new Date(nowMs + SESSION_IDLE_MS);
    const expiresAt = new Date(nowMs + SESSION_ABSOLUTE_MS);

    await deps.authRepo.recordSuccessfulLoginAndCreateSession({
      userId: user.id,
      role: user.role,
      regionId: user.regionIds[0] ?? null,
      tokenHash: sha256Hex(rawSid),
      csrfTokenHash: sha256Hex(csrfToken),
      idleExpiresAt,
      expiresAt,
      correlationId
    });

    res.cookie(SESSION_COOKIE_NAME, rawSid, {
      httpOnly: true,
      secure: deps.cookieSecure,
      sameSite: 'lax',
      path: '/api/v1',
      expires: expiresAt
    });

    const payload = SessionInfoResponseSchema.parse({
      userId: user.id,
      fullName: user.fullName,
      role: user.role,
      volunteerVerificationStatus: user.volunteerVerificationStatus,
      mustChangePassword: Boolean(user.mustChangePassword),
      permissions: user.permissions,
      regionIds: user.regionIds,
      csrfToken,
      idleExpiresAt: idleExpiresAt.toISOString(),
      expiresAt: expiresAt.toISOString()
    });
    res.status(200).json(payload);
  });

  router.post(
    '/logout',
    authorize(
      {
        sessionRepo: deps.sessionRepo,
        sessionSecret: deps.sessionSecret,
        ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
      },
      {
        allowedRoles: ['CITIZEN', 'VOLUNTEER', 'COORDINATOR', 'FIELD_RESPONDER', 'ADMINISTRATOR'],
        allowGlobalAdmin: true
      }
    ),
    async (req, res) => {
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      await deps.authRepo.revokeSessionByTokenHash({
        tokenHash: sha256Hex(principal.rawSessionToken),
        userId: principal.userId,
        role: principal.role,
        correlationId
      });
      res.clearCookie(SESSION_COOKIE_NAME, {
        httpOnly: true,
        secure: deps.cookieSecure,
        sameSite: 'lax',
        path: '/api/v1'
      });
      res.status(204).send();
    }
  );

  router.get(
    '/session',
    authorize(
      {
        sessionRepo: deps.sessionRepo,
        sessionSecret: deps.sessionSecret,
        ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
      },
      {
        allowedRoles: ['CITIZEN', 'VOLUNTEER', 'COORDINATOR', 'FIELD_RESPONDER', 'ADMINISTRATOR'],
        allowGlobalAdmin: true
      }
    ),
    (req, res) => {
      const p = req.authPrincipal!;
      const csrfToken = deriveSessionCsrfToken(deps.sessionSecret, p.rawSessionToken);
      const payload = SessionInfoResponseSchema.parse({
        userId: p.userId,
        fullName: p.fullName,
        role: p.role,
        volunteerVerificationStatus: p.volunteerVerificationStatus,
        mustChangePassword: Boolean(p.mustChangePassword),
        permissions: [...p.permissions],
        regionIds: [...p.regionIds],
        csrfToken,
        idleExpiresAt: p.idleExpiresAt.toISOString(),
        expiresAt: p.expiresAt.toISOString()
      });
      res.status(200).json(payload);
    }
  );

  router.post('/password/forgot', async (req, res) => {
    const body = PasswordForgotRequestSchema.parse(req.body);
    const correlationId = (req as RequestWithCorrelation).correlationId!;
    const user = await deps.authRepo.findUserByIdentifier(body.identifier);

    if (user && user.accountStatus === 'ACTIVE') {
      const rawResetToken = generateOpaqueToken256();
      const tokenHash = sha256Hex(rawResetToken);
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
      await deps.authRepo.createPasswordResetToken({
        userId: user.id,
        role: user.role,
        tokenHash,
        expiresAt,
        correlationId
      });
      deps.onPasswordResetTokenIssued?.(user.id, rawResetToken);
    }

    // Strictly anti-enumeration generic 202 acknowledgement (API-10)
    res.status(202).json({
      message: 'If an eligible account matches that identifier, recovery instructions have been issued.'
    });
  });

  router.post('/password/reset', async (req, res) => {
    const body = PasswordResetRequestSchema.parse(req.body);
    const correlationId = (req as RequestWithCorrelation).correlationId!;
    const newPasswordHash = await hashPasswordArgon2id(body.newPassword);

    const consumed = await deps.authRepo.consumePasswordResetTokenAndUpdatePassword({
      tokenHash: sha256Hex(body.resetToken),
      newPasswordHash,
      correlationId
    });
    if (!consumed) {
      throw AppError.badRequest('Invalid or expired password recovery token.');
    }

    res.status(200).json({ message: 'Password updated and all active sessions revoked.' });
  });

  return router;
}
