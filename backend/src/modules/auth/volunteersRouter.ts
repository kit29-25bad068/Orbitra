import { Router } from 'express';
import { z } from 'zod';
import {
  PERMISSION_CODES,
  VolunteerPatchRequestSchema,
  VolunteerRegisterRequestSchema,
  VolunteerVerifyRequestSchema
} from '@orbitra/shared';
import { AppError } from '../../lib/errors.js';
import type { RequestWithCorrelation } from '../../middleware/correlationId.js';
import type { AuditOutboxRepository } from '../audit/index.js';
import type { AuthRepository } from './authRepoTypes.js';
import { hashPasswordArgon2id } from './passwordCrypto.js';
import { authorize, type SessionRepository } from './rbacGuard.js';

const UuidParamSchema = z.string().uuid();

export function createVolunteersRouter(deps: {
  authRepo: AuthRepository;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  auditRepo?: AuditOutboxRepository;
}): Router {
  const router = Router();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  router.post('/register', async (req, res) => {
    const body = VolunteerRegisterRequestSchema.parse(req.body);
    const correlationId = (req as RequestWithCorrelation).correlationId!;
    const passwordHash = await hashPasswordArgon2id(body.password);

    const profile = await deps.authRepo.registerVolunteer({
      fullName: body.fullName,
      phone: body.phone,
      email: body.email ?? null,
      passwordHash,
      regionId: body.regionId,
      skills: body.skills,
      correlationId
    });
    res.status(201).json(profile);
  });

  router.get(
    '/me',
    authorize(guardDeps, { allowedRoles: ['VOLUNTEER'] }),
    async (req, res) => {
      const profile = await deps.authRepo.getVolunteerProfile(req.authPrincipal!.userId);
      if (!profile) throw AppError.notFound('Volunteer profile not found.');
      res.status(200).json(profile);
    }
  );

  router.patch(
    '/me',
    authorize(guardDeps, { allowedRoles: ['VOLUNTEER'] }),
    async (req, res) => {
      const body = VolunteerPatchRequestSchema.parse(req.body);
      const updated = await deps.authRepo.patchVolunteerProfile({
        userId: req.authPrincipal!.userId,
        skills: body.skills,
        availabilityStatus: body.availabilityStatus
      });
      if (!updated) throw AppError.notFound('Volunteer profile not found.');
      res.status(200).json(updated);
    }
  );

  // Operational Volunteer Endpoint: STRICTLY requires VERIFIED status for VOLUNTEER (DEC-10)
  router.get(
    '/opportunities',
    authorize(guardDeps, {
      allowedRoles: ['VOLUNTEER', 'COORDINATOR', 'ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.VOLUNTEERS_READ_OPPORTUNITIES],
      volunteerVerifiedRequired: true,
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      const principal = req.authPrincipal!;
      const items = await deps.authRepo.listVerifiedVolunteerOpportunities(principal.regionIds);
      res.status(200).json({
        items,
        pagination: {
          nextCursor: null,
          hasMore: false
        }
      });
    }
  );

  return router;
}

export function createCoordinatorVolunteerVerifyRouter(deps: {
  authRepo: AuthRepository;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  auditRepo?: AuditOutboxRepository;
}): Router {
  const router = Router();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  router.get(
    '/',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR', 'ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.VOLUNTEERS_REVIEW],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const principal = req.authPrincipal!;
      const items = await deps.authRepo.listVolunteersForCoordinator({
        regionIds: principal.regionIds,
        isGlobalAdmin: principal.role === 'ADMINISTRATOR'
      });
      res.status(200).json({ items });
    }
  );

  router.post(
    '/:userId/verify',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR', 'ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.VOLUNTEERS_REVIEW],
      allowGlobalAdmin: true,
      resolveTargetRegionId: async (req) => {
        const parsed = UuidParamSchema.safeParse(req.params['userId']);
        if (!parsed.success) throw AppError.badRequest('userId must be a valid UUID.');
        return deps.authRepo.getVolunteerRegionId(parsed.data);
      },
      ownershipCheck: (req, principal) => req.params['userId'] !== principal.userId
    }),
    async (req, res) => {
      const targetUserId = UuidParamSchema.parse(req.params['userId']);
      const body = VolunteerVerifyRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      const volRegionId = await deps.authRepo.getVolunteerRegionId(targetUserId);
      if (!volRegionId) {
        throw AppError.notFound('Volunteer profile or regional assignment not found.');
      }

      const updated = await deps.authRepo.verifyVolunteerLifecycle({
        targetUserId,
        targetStatus: body.targetStatus,
        reviewNotes: body.reviewNotes ?? null,
        reviewerUserId: principal.userId,
        reviewerRole: principal.role,
        regionId: volRegionId,
        correlationId
      });
      if (!updated) throw AppError.notFound('Volunteer profile not found.');

      res.status(200).json(updated);
    }
  );

  return router;
}
