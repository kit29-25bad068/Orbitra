import { Router } from 'express';
import { z } from 'zod';
import {
  PERMISSION_CODES,
  RegionCreateRequestSchema,
  RegionPatchRequestSchema
} from '@orbitra/shared';
import { AppError } from '../../lib/errors.js';
import type { RequestWithCorrelation } from '../../middleware/correlationId.js';
import type { AuditOutboxRepository } from '../audit/index.js';
import { authorize, type SessionRepository } from '../auth/index.js';
import type { RegionsRepository } from './regionsRepo.js';

const UuidParamSchema = z.string().uuid();

export function createRegionsRouter(deps: {
  regionsRepo: RegionsRepository;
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

  router.get('/', async (_req, res) => {
    const items = await deps.regionsRepo.listActiveRegions();
    res.status(200).json({ items });
  });

  router.get('/:regionId', async (req, res) => {
    const idParsed = UuidParamSchema.safeParse(req.params['regionId']);
    if (!idParsed.success) {
      throw AppError.badRequest('regionId must be a valid UUID.');
    }
    const region = await deps.regionsRepo.getRegionById(idParsed.data);
    if (!region) {
      throw AppError.notFound('Region not found.');
    }
    res.status(200).json(region);
  });

  router.get('/:regionId/districts', async (req, res) => {
    const idParsed = UuidParamSchema.safeParse(req.params['regionId']);
    if (!idParsed.success) {
      throw AppError.badRequest('regionId must be a valid UUID.');
    }
    const items = await deps.regionsRepo.listDistrictsByRegion(idParsed.data);
    if (!items) {
      throw AppError.notFound('Region not found.');
    }
    res.status(200).json({ items });
  });

  router.get('/:regionId/districts/:districtId/localities', async (req, res) => {
    const regionParsed = UuidParamSchema.safeParse(req.params['regionId']);
    const districtParsed = UuidParamSchema.safeParse(req.params['districtId']);
    if (!regionParsed.success || !districtParsed.success) {
      throw AppError.badRequest('regionId and districtId must be valid UUIDs.');
    }
    const items = await deps.regionsRepo.listLocalitiesByDistrict(
      regionParsed.data,
      districtParsed.data
    );
    if (!items) {
      throw AppError.notFound('District not found in region.');
    }
    res.status(200).json({ items });
  });

  router.post(
    '/',
    authorize(guardDeps, {
      allowedRoles: ['ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ADMIN_REGIONS_MANAGE]
    }),
    async (req, res) => {
      const data = RegionCreateRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const created = await deps.regionsRepo.createRegion({
        data,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });
      res.status(201).json(created);
    }
  );

  router.patch(
    '/:regionId',
    authorize(guardDeps, {
      allowedRoles: ['ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ADMIN_REGIONS_MANAGE]
    }),
    async (req, res) => {
      const idParsed = UuidParamSchema.safeParse(req.params['regionId']);
      if (!idParsed.success) {
        throw AppError.badRequest('regionId must be a valid UUID.');
      }
      const data = RegionPatchRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const updated = await deps.regionsRepo.patchRegion({
        regionId: idParsed.data,
        data,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });
      if (!updated) {
        throw AppError.notFound('Region not found.');
      }
      res.status(200).json(updated);
    }
  );

  return router;
}
