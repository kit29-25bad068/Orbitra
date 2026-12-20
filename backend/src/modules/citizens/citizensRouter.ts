import { Router } from 'express';
import { z } from 'zod';
import {
  CitizenChangePasswordRequestSchema,
  CitizenConsentUpdateSchema,
  CitizenDeletionRequestSchema,
  CitizenProfilePatchRequestSchema,
  CitizenRecoveryRequestResponseSchema,
  CitizenRecoveryRequestSchema,
  CitizenRegisterRequestSchema,
  CitizenSavedLocationCreateSchema,
  CitizenSavedLocationPatchSchema,
  SessionInfoResponseSchema
} from '@orbitra/shared';
import { AppError } from '../../lib/errors.js';
import type { RequestWithCorrelation } from '../../middleware/correlationId.js';
import type { AuditOutboxRepository } from '../audit/index.js';
import {
  authorize,
  deriveSessionCsrfToken,
  generateOpaqueToken256,
  hashPasswordArgon2id,
  SESSION_ABSOLUTE_MS,
  SESSION_COOKIE_NAME,
  SESSION_IDLE_MS,
  sha256Hex,
  verifyPasswordArgon2id,
  type AuthRepository,
  type SessionRepository
} from '../auth/index.js';
import { AdaptiveDualKeyRateLimiter } from '../distress/index.js';
import type { CitizenRepository } from './citizensRepoTypes.js';

const UuidSchema = z.string().uuid();

export interface CitizensRouterDeps {
  citizensRepo: CitizenRepository;
  authRepo: AuthRepository;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  cookieSecure: boolean;
  auditRepo?: AuditOutboxRepository;
}

export function createCitizensRouter(deps: CitizensRouterDeps): Router {
  const router = Router();
  const limiter = new AdaptiveDualKeyRateLimiter({ maxPerDevice: 12, maxPerSubnet: 40 });
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  // 1. Optional Citizen Registration (POST /api/v1/citizens/register)
  router.post('/register', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    limiter.consumeOrThrow({
      routeKey: 'citizen_register',
      ip: req.ip,
      deviceToken: req.header('X-Client-Device-Token')
    });

    const data = CitizenRegisterRequestSchema.parse(req.body);
    const correlationId = (req as RequestWithCorrelation).correlationId!;
    const passwordHash = await hashPasswordArgon2id(data.password);

    const registered = await deps.citizensRepo.registerCitizen({
      fullName: data.fullName,
      phone: data.phone,
      email: data.email ?? null,
      passwordHash,
      consentVersion: data.consentVersion,
      correlationId
    });

    const rawSid = generateOpaqueToken256();
    const csrfToken = deriveSessionCsrfToken(deps.sessionSecret, rawSid);
    const nowMs = Date.now();
    const idleExpiresAt = new Date(nowMs + SESSION_IDLE_MS);
    const expiresAt = new Date(nowMs + SESSION_ABSOLUTE_MS);

    await deps.authRepo.recordSuccessfulLoginAndCreateSession({
      userId: registered.userId,
      role: 'CITIZEN',
      regionId: null,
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

    const session = SessionInfoResponseSchema.parse({
      userId: registered.userId,
      fullName: registered.fullName,
      role: 'CITIZEN',
      volunteerVerificationStatus: null,
      mustChangePassword: false,
      permissions: registered.permissions,
      regionIds: [],
      csrfToken,
      idleExpiresAt: idleExpiresAt.toISOString(),
      expiresAt: expiresAt.toISOString()
    });

    res.status(201).json({ session, profile: registered.profile });
  });

  // 2. Anti-enumeration Recovery Request (POST /api/v1/citizens/recovery-request)
  router.post('/recovery-request', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    limiter.consumeOrThrow({
      routeKey: 'citizen_recovery',
      ip: req.ip,
      deviceToken: req.header('X-Client-Device-Token')
    });
    const body = CitizenRecoveryRequestSchema.parse(req.body);
    const correlationId = (req as RequestWithCorrelation).correlationId!;

    await deps.citizensRepo.createRecoveryRequestIfEligible({
      identifier: body.identifier,
      contactHint: body.contactHint,
      correlationId
    });

    res.status(202).json(
      CitizenRecoveryRequestResponseSchema.parse({
        recoveryMethod: 'ADMIN_ASSISTED_VERIFICATION',
        message:
          'Automated SMS/email recovery is disabled in MVP. If an eligible citizen account matches, your request has been queued for Administrator-assisted identity verification.'
      })
    );
  });

  // 3. Get Own Citizen Profile
  router.get(
    '/me/profile',
    authorize(guardDeps, { allowedRoles: ['CITIZEN'] }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const profile = await deps.citizensRepo.getCitizenProfile(req.authPrincipal!.userId);
      if (!profile) throw AppError.notFound('Citizen profile not found.');
      res.status(200).json(profile);
    }
  );

  // 4. Update Own Citizen Profile
  router.patch(
    '/me/profile',
    authorize(guardDeps, { allowedRoles: ['CITIZEN'] }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const patch = CitizenProfilePatchRequestSchema.parse(req.body);
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const updated = await deps.citizensRepo.patchCitizenProfile({
        userId: req.authPrincipal!.userId,
        patch,
        correlationId
      });
      if (!updated) throw AppError.notFound('Citizen profile not found.');
      res.status(200).json(updated);
    }
  );

  // 5. Update Consent Record
  router.post(
    '/me/consent',
    authorize(guardDeps, { allowedRoles: ['CITIZEN'] }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const consent = CitizenConsentUpdateSchema.parse(req.body);
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const updated = await deps.citizensRepo.recordCitizenConsent({
        userId: req.authPrincipal!.userId,
        consent,
        correlationId
      });
      if (!updated) throw AppError.notFound('Citizen profile not found.');
      res.status(200).json(updated);
    }
  );

  // 6. Request Account / Profile Deletion (honest retention-aware response)
  router.post(
    '/me/deletion-request',
    authorize(guardDeps, { allowedRoles: ['CITIZEN'] }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const body = CitizenDeletionRequestSchema.parse(req.body);
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const result = await deps.citizensRepo.recordDeletionRequest({
        userId: req.authPrincipal!.userId,
        reason: body.reason,
        correlationId
      });
      if (!result) throw AppError.notFound('Citizen profile not found.');
      res.status(202).json(result);
    }
  );

  // 7. Change Password (supports forced password change after admin recovery)
  router.post(
    '/me/password',
    authorize(guardDeps, { allowedRoles: ['CITIZEN'] }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const body = CitizenChangePasswordRequestSchema.parse(req.body);
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const newPasswordHash = await hashPasswordArgon2id(body.newPassword);

      await deps.citizensRepo.changeCitizenPassword({
        userId: req.authPrincipal!.userId,
        currentPassword: body.currentPassword,
        newPasswordHash,
        verifyCurrentPassword: verifyPasswordArgon2id,
        correlationId
      });

      res.status(200).json({ message: 'Password updated successfully.' });
    }
  );

  // 8. Saved Locations CRUD
  router.get(
    '/me/locations',
    authorize(guardDeps, { allowedRoles: ['CITIZEN'] }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const items = await deps.citizensRepo.listSavedLocations(req.authPrincipal!.userId);
      res.status(200).json({ items });
    }
  );

  router.post(
    '/me/locations',
    authorize(guardDeps, { allowedRoles: ['CITIZEN'] }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const data = CitizenSavedLocationCreateSchema.parse(req.body);
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const created = await deps.citizensRepo.createSavedLocation({
        userId: req.authPrincipal!.userId,
        data,
        correlationId
      });
      res.status(201).json(created);
    }
  );

  router.patch(
    '/me/locations/:locationId',
    authorize(guardDeps, { allowedRoles: ['CITIZEN'] }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const parsedId = UuidSchema.safeParse(req.params['locationId']);
      if (!parsedId.success) throw AppError.badRequest('locationId must be a valid UUID.');
      const patch = CitizenSavedLocationPatchSchema.parse(req.body);
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const updated = await deps.citizensRepo.patchSavedLocation({
        userId: req.authPrincipal!.userId,
        locationId: parsedId.data,
        patch,
        correlationId
      });
      if (!updated) throw AppError.notFound('Saved location not found.');
      res.status(200).json(updated);
    }
  );

  router.delete(
    '/me/locations/:locationId',
    authorize(guardDeps, { allowedRoles: ['CITIZEN'] }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const parsedId = UuidSchema.safeParse(req.params['locationId']);
      if (!parsedId.success) throw AppError.badRequest('locationId must be a valid UUID.');
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const deleted = await deps.citizensRepo.deleteSavedLocation({
        userId: req.authPrincipal!.userId,
        locationId: parsedId.data,
        correlationId
      });
      if (!deleted) throw AppError.notFound('Saved location not found.');
      res.status(204).send();
    }
  );

  // 9. Own Citizen Emergency History (strict ownership + zero internal responder/coordinator notes)
  router.get(
    '/me/distress-requests',
    authorize(guardDeps, { allowedRoles: ['CITIZEN'] }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const items = await deps.citizensRepo.listCitizenDistressHistory(req.authPrincipal!.userId);
      res.status(200).json({ items });
    }
  );

  router.get(
    '/me/distress-requests/:requestId',
    authorize(guardDeps, { allowedRoles: ['CITIZEN'] }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const parsedId = UuidSchema.safeParse(req.params['requestId']);
      if (!parsedId.success) throw AppError.badRequest('requestId must be a valid UUID.');
      const detail = await deps.citizensRepo.getCitizenDistressStatus(
        req.authPrincipal!.userId,
        parsedId.data
      );
      if (!detail) throw AppError.notFound('Emergency report not found for this Citizen account.');
      res.status(200).json(detail);
    }
  );

  return router;
}
