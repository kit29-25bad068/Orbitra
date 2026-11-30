import { Router } from 'express';
import { z } from 'zod';
import {
  PERMISSION_CODES,
  PreparednessGuideCreateRequestSchema,
  ShelterCreateRequestSchema,
  ShelterStatusPatchRequestSchema,
  SUPPORTED_LOCALES
} from '@orbitra/shared';
import { AppError } from '../../lib/errors.js';
import type { RequestWithCorrelation } from '../../middleware/correlationId.js';
import type { AuditOutboxRepository } from '../audit/index.js';
import { authorize, type SessionRepository } from '../auth/index.js';
import type { PreparednessRepository } from './preparednessRepo.js';

const UuidSchema = z.string().uuid();
const LocaleQuerySchema = z.enum(SUPPORTED_LOCALES).optional();

export interface PreparednessRouterDeps {
  preparednessRepo: PreparednessRepository;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  auditRepo?: AuditOutboxRepository;
}

export function createPreparednessRouter(deps: PreparednessRouterDeps): Router {
  const router = Router();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  router.get('/guides', async (req, res) => {
    const langParsed = LocaleQuerySchema.safeParse(req.query['lang']);
    if (!langParsed.success) {
      throw AppError.badRequest('lang query parameter must be a supported ORBITRA locale.');
    }
    const items = await deps.preparednessRepo.listReviewedGuides(langParsed.data);
    res.status(200).json({ items });
  });

  router.post(
    '/guides',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR', 'ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.PREPAREDNESS_MANAGE],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      const data = PreparednessGuideCreateRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const created = await deps.preparednessRepo.createReviewedGuide({
        data,
        actorUserId: principal.userId,
        actorRole: principal.role,
        regionId: principal.regionIds[0] ?? null,
        correlationId
      });
      res.status(201).json(created);
    }
  );

  router.get('/contacts', async (req, res) => {
    const rawRegionId = req.query['regionId'];
    let regionId: string | undefined;
    if (rawRegionId !== undefined && rawRegionId !== '') {
      const parsed = UuidSchema.safeParse(rawRegionId);
      if (!parsed.success) {
        throw AppError.badRequest('regionId query parameter must be a valid UUID.');
      }
      regionId = parsed.data;
    }
    const items = await deps.preparednessRepo.listActiveContacts(regionId);
    res.status(200).json({ items });
  });

  return router;
}

export function createAudioClipsRouter(deps: {
  preparednessRepo: PreparednessRepository;
}): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const langParsed = LocaleQuerySchema.safeParse(req.query['lang']);
    if (!langParsed.success) {
      throw AppError.badRequest('lang query parameter must be a supported ORBITRA locale.');
    }
    // Enforce OA-05 / DEC-07 invariant regardless of adapter source
    const clips = (await deps.preparednessRepo.listPublicAudioClips(langParsed.data)).filter(
      (c) => c.isReviewed === true && c.isSimulated === false
    );
    res.status(200).json({ items: clips });
  });

  return router;
}

export function createSheltersRouter(deps: PreparednessRouterDeps): Router {
  const router = Router();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  router.get('/', async (req, res) => {
    const regionParsed = UuidSchema.safeParse(req.query['regionId']);
    if (!regionParsed.success) {
      throw AppError.badRequest('regionId query parameter is required and must be a valid UUID.');
    }

    const rawCursor = req.query['cursor'];
    let cursor: string | undefined;
    if (rawCursor !== undefined && rawCursor !== '') {
      const cParsed = UuidSchema.safeParse(rawCursor);
      if (!cParsed.success) {
        throw AppError.badRequest('cursor must be a valid UUID.');
      }
      cursor = cParsed.data;
    }

    const rawLimit = req.query['limit'];
    const limitParsed = z.coerce.number().int().min(1).max(100).default(25).safeParse(rawLimit);
    if (!limitParsed.success) {
      throw AppError.badRequest('limit must be an integer between 1 and 100.');
    }

    const page = await deps.preparednessRepo.listShelters({
      regionId: regionParsed.data,
      limit: limitParsed.data,
      ...(cursor ? { cursor } : {})
    });
    res.status(200).json({
      items: page.items,
      pagination: {
        nextCursor: page.nextCursor,
        hasMore: page.hasMore
      }
    });
  });

  router.post(
    '/',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR', 'ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.SHELTERS_MANAGE],
      allowGlobalAdmin: true,
      resolveTargetRegionId: (req) => {
        const bodyObj = req.body as Record<string, unknown> | undefined;
        const parsed = UuidSchema.safeParse(bodyObj?.['regionId']);
        return parsed.success ? parsed.data : null;
      }
    }),
    async (req, res) => {
      const data = ShelterCreateRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const created = await deps.preparednessRepo.createShelter({
        data,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });
      res.status(201).json(created);
    }
  );

  router.patch(
    '/:shelterId/status',
    authorize(guardDeps, {
      allowedRoles: ['VOLUNTEER', 'COORDINATOR', 'ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.SHELTERS_UPDATE_STATUS],
      volunteerVerifiedRequired: true,
      allowGlobalAdmin: true,
      resolveTargetRegionId: async (req) => {
        const idParsed = UuidSchema.safeParse(req.params['shelterId']);
        if (!idParsed.success) throw AppError.badRequest('shelterId must be a valid UUID.');
        return deps.preparednessRepo.getShelterRegionId(idParsed.data);
      }
    }),
    async (req, res) => {
      const shelterId = UuidSchema.parse(req.params['shelterId']);
      const data = ShelterStatusPatchRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const updated = await deps.preparednessRepo.patchShelterStatus({
        shelterId,
        data,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });
      if (!updated) {
        throw AppError.notFound('Shelter not found.');
      }
      res.status(200).json(updated);
    }
  );

  return router;
}
