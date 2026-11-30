import { Router } from 'express';
import { z } from 'zod';
import {
  AlertCreateRequestSchema,
  AlertPatchRequestSchema,
  AlertSupersedeRequestSchema,
  AlertTranslationCreateRequestSchema,
  AlertTransitionRequestSchema,
  PERMISSION_CODES,
  STANDARD_ERROR_CODES,
  SUPPORTED_LOCALES
} from '@orbitra/shared';
import { AppError } from '../../lib/errors.js';
import type { RequestWithCorrelation } from '../../middleware/correlationId.js';
import { recordTransactionalAuditEvent, type AuditOutboxRepository } from '../audit/index.js';
import { authorize, type SessionRepository } from '../auth/index.js';
import type { AlertsRepository, AlertTransitionAction } from './alertsRepoTypes.js';

const UuidSchema = z.string().uuid();
const LocaleQuerySchema = z.enum(SUPPORTED_LOCALES).optional();

export interface AlertEventBroadcastInput {
  eventType: 'ALERT_PUBLISHED' | 'ALERT_WITHDRAWN' | 'ALERT_SUPERSEDED';
  regionId: string;
  isSimulated: boolean;
  alertId: string;
  newStatus: 'PUBLISHED' | 'WITHDRAWN' | 'SUPERSEDED';
  summaryText: string;
}

export interface AlertsRouterDeps {
  alertsRepo: AlertsRepository;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  auditRepo?: AuditOutboxRepository;
  onAlertBroadcast?: (event: AlertEventBroadcastInput) => void;
}

function parsePaginationQuery(req: { query: Record<string, unknown> }) {
  const rawCursor = req.query['cursor'];
  let cursor: string | undefined;
  if (rawCursor !== undefined && rawCursor !== '') {
    const cParsed = UuidSchema.safeParse(rawCursor);
    if (!cParsed.success) {
      throw AppError.badRequest('cursor must be a valid UUID.');
    }
    cursor = cParsed.data;
  }
  const limitParsed = z.coerce.number().int().min(1).max(100).default(25).safeParse(req.query['limit']);
  if (!limitParsed.success) {
    throw AppError.badRequest('limit must be an integer between 1 and 100.');
  }
  return { cursor, limit: limitParsed.data };
}

function parseIncludeSimulated(raw: unknown): boolean {
  if (raw === undefined || raw === '' || raw === 'false') return false;
  if (raw === 'true') return true;
  throw AppError.badRequest('includeSimulated must be true or false.');
}

export function createPublicAndLifecycleAlertsRouter(deps: AlertsRouterDeps): Router {
  const router = Router();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  // PUBLIC read — strictly PUBLISHED non-simulated non-expired alerts + reviewed human translations (OA-06, OA-08)
  router.get('/', async (req, res) => {
    const rawRegion = req.query['regionId'];
    let regionId: string | undefined;
    if (rawRegion !== undefined && rawRegion !== '') {
      const parsed = UuidSchema.safeParse(rawRegion);
      if (!parsed.success) throw AppError.badRequest('regionId must be a valid UUID.');
      regionId = parsed.data;
    }
    const langParsed = LocaleQuerySchema.safeParse(req.query['lang']);
    if (!langParsed.success) {
      throw AppError.badRequest('lang must be a supported ORBITRA locale.');
    }
    const { cursor, limit } = parsePaginationQuery(req);

    const page = await deps.alertsRepo.listPublicAlerts({
      ...(regionId ? { regionId } : {}),
      ...(langParsed.data ? { lang: langParsed.data } : {}),
      ...(cursor ? { cursor } : {}),
      limit
    });
    res.status(200).json({
      items: page.items,
      pagination: { nextCursor: page.nextCursor, hasMore: page.hasMore }
    });
  });

  router.get('/:alertId', async (req, res) => {
    const alertId = UuidSchema.safeParse(req.params['alertId']);
    if (!alertId.success) throw AppError.badRequest('alertId must be a valid UUID.');
    const found = await deps.alertsRepo.getPublicAlert(alertId.data);
    if (!found) {
      throw AppError.notFound('Published non-simulated alert not found.');
    }
    res.status(200).json(found);
  });

  // Author Draft
  router.post(
    '/',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR', 'ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ALERTS_AUTHOR],
      allowGlobalAdmin: true,
      resolveTargetRegionId: (req) => {
        const body = req.body as Record<string, unknown> | undefined;
        const parsed = UuidSchema.safeParse(body?.['regionId']);
        return parsed.success ? parsed.data : null;
      }
    }),
    async (req, res) => {
      const data = AlertCreateRequestSchema.parse(req.body);
      const p = req.authPrincipal!;
      if (data.isSimulated && !p.permissions.includes(PERMISSION_CODES.SIMULATION_CREATE)) {
        throw AppError.forbidden('Simulation create permission required.');
      }
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const created = await deps.alertsRepo.createAlertDraft({
        data,
        actorUserId: p.userId,
        actorRole: p.role,
        correlationId
      });
      res.status(201).json(created);
    }
  );

  // Patch Draft / Validation
  router.patch(
    '/:alertId',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR', 'ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ALERTS_AUTHOR],
      allowGlobalAdmin: true,
      resolveTargetRegionId: async (req) => {
        const parsed = UuidSchema.safeParse(req.params['alertId']);
        if (!parsed.success) throw AppError.badRequest('alertId must be a valid UUID.');
        return deps.alertsRepo.getAlertRegionId(parsed.data);
      }
    }),
    async (req, res) => {
      const alertId = UuidSchema.parse(req.params['alertId']);
      const data = AlertPatchRequestSchema.parse(req.body);
      const p = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const updated = await deps.alertsRepo.patchAlertDraft({
        alertId,
        data,
        actorUserId: p.userId,
        actorRole: p.role,
        correlationId
      });
      if (!updated) throw AppError.notFound('Alert not found.');
      res.status(200).json(updated);
    }
  );

  function mountTransition(
    subPath: string,
    action: AlertTransitionAction,
    requiredPermission: (typeof PERMISSION_CODES)[keyof typeof PERMISSION_CODES]
  ) {
    router.post(
      `/:alertId/${subPath}`,
      authorize(guardDeps, {
        allowedRoles: ['COORDINATOR', 'ADMINISTRATOR'],
        requiredPermissions: [requiredPermission],
        allowGlobalAdmin: true,
        resolveTargetRegionId: async (req) => {
          const parsed = UuidSchema.safeParse(req.params['alertId']);
          if (!parsed.success) throw AppError.badRequest('alertId must be a valid UUID.');
          return deps.alertsRepo.getAlertRegionId(parsed.data);
        }
      }),
      async (req, res) => {
        const alertId = UuidSchema.parse(req.params['alertId']);
        const body = AlertTransitionRequestSchema.parse(req.body);
        const p = req.authPrincipal!;
        const correlationId = (req as RequestWithCorrelation).correlationId!;
        let updated;
        try {
          updated = await deps.alertsRepo.transitionAlertLifecycle({
            alertId,
            action,
            version: body.version,
            reason: body.reason ?? null,
            actorUserId: p.userId,
            actorRole: p.role,
            correlationId
          });
        } catch (err) {
          if (err instanceof AppError && err.statusCode === 403 && deps.auditRepo) {
            await recordTransactionalAuditEvent(deps.auditRepo, {
              aggregateType: 'alert',
              aggregateId: alertId,
              actorType: 'STAFF_USER',
              actorUserId: p.userId,
              actorRole: p.role,
              regionId: p.regionIds[0] ?? null,
              actionCode: 'ALERT_TWO_PERSON_VIOLATION_DENIED',
              metadata: { action, message: err.message },
              correlationId
            });
          }
          throw err;
        }
        if (!updated) throw AppError.notFound('Alert not found.');

        if (
          deps.onAlertBroadcast &&
          (updated.status === 'PUBLISHED' || updated.status === 'WITHDRAWN')
        ) {
          deps.onAlertBroadcast({
            eventType: updated.status === 'PUBLISHED' ? 'ALERT_PUBLISHED' : 'ALERT_WITHDRAWN',
            regionId: updated.regionId,
            isSimulated: updated.isSimulated,
            alertId: updated.id,
            newStatus: updated.status,
            summaryText: updated.isSimulated
              ? `[SIMULATED] ${updated.severity}: ${updated.officialTitle}`
              : `${updated.severity}: ${updated.officialTitle}`
          });
        }

        res.status(200).json(updated);
      }
    );
  }

  mountTransition('validate', 'VALIDATE', PERMISSION_CODES.ALERTS_VALIDATE);
  mountTransition('submit-review', 'SUBMIT_REVIEW', PERMISSION_CODES.ALERTS_VALIDATE);
  mountTransition('review', 'REVIEW', PERMISSION_CODES.ALERTS_REVIEW);
  mountTransition('authorize', 'AUTHORIZE', PERMISSION_CODES.ALERTS_AUTHORIZE_PUBLISH);
  mountTransition('publish', 'PUBLISH', PERMISSION_CODES.ALERTS_AUTHORIZE_PUBLISH);
  mountTransition('withdraw', 'WITHDRAW', PERMISSION_CODES.ALERTS_WITHDRAW);

  // Supersede Published Alert -> Replacement Draft (inheriting regionId & isSimulated per Add #2)
  router.post(
    '/:alertId/supersede',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR', 'ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ALERTS_AUTHOR],
      allowGlobalAdmin: true,
      resolveTargetRegionId: async (req) => {
        const parsed = UuidSchema.safeParse(req.params['alertId']);
        if (!parsed.success) throw AppError.badRequest('alertId must be a valid UUID.');
        return deps.alertsRepo.getAlertRegionId(parsed.data);
      }
    }),
    async (req, res) => {
      const alertId = UuidSchema.parse(req.params['alertId']);
      const data = AlertSupersedeRequestSchema.parse(req.body);
      const p = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const created = await deps.alertsRepo.supersedeAlert({
        alertId,
        data,
        actorUserId: p.userId,
        actorRole: p.role,
        correlationId
      });
      if (!created) throw AppError.notFound('Parent alert not found.');
      if (deps.onAlertBroadcast) {
        deps.onAlertBroadcast({
          eventType: 'ALERT_SUPERSEDED',
          regionId: created.regionId,
          isSimulated: created.isSimulated,
          alertId,
          newStatus: 'SUPERSEDED',
          summaryText: created.isSimulated
            ? `[SIMULATED] SUPERSEDED: ${created.officialTitle}`
            : `SUPERSEDED: ${created.officialTitle}`
        });
      }
      res.status(201).json(created);
    }
  );

  // Create Alert Translation Draft
  router.post(
    '/:alertId/translations',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR', 'ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ALERTS_AUTHOR],
      allowGlobalAdmin: true,
      resolveTargetRegionId: async (req) => {
        const parsed = UuidSchema.safeParse(req.params['alertId']);
        if (!parsed.success) throw AppError.badRequest('alertId must be a valid UUID.');
        return deps.alertsRepo.getAlertRegionId(parsed.data);
      }
    }),
    async (req, res) => {
      const alertId = UuidSchema.parse(req.params['alertId']);
      const data = AlertTranslationCreateRequestSchema.parse(req.body);
      const p = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const created = await deps.alertsRepo.createAlertTranslation({
        alertId,
        data,
        actorUserId: p.userId,
        actorRole: p.role,
        correlationId
      });
      if (!created) throw AppError.notFound('Alert not found.');
      res.status(201).json(created);
    }
  );

  return router;
}

export function createCoordinatorAlertsRouter(deps: AlertsRouterDeps): Router {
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
      requiredPermissions: [PERMISSION_CODES.ALERTS_AUTHOR],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      const p = req.authPrincipal!;
      const includeSimulated = parseIncludeSimulated(req.query['includeSimulated']);
      if (includeSimulated && !p.permissions.includes(PERMISSION_CODES.SIMULATION_READ)) {
        throw AppError.forbidden('Simulation read permission required.');
      }
      const { cursor, limit } = parsePaginationQuery(req);
      const page = await deps.alertsRepo.listStaffAlerts({
        regionIds: p.regionIds,
        allowGlobalAdmin: p.role === 'ADMINISTRATOR',
        includeSimulated,
        ...(cursor ? { cursor } : {}),
        limit
      });
      res.status(200).json({
        items: page.items,
        pagination: { nextCursor: page.nextCursor, hasMore: page.hasMore }
      });
    }
  );

  router.get(
    '/:alertId',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR', 'ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ALERTS_AUTHOR],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      const p = req.authPrincipal!;
      const alertParsed = UuidSchema.safeParse(req.params['alertId']);
      if (!alertParsed.success) throw AppError.badRequest('alertId must be a valid UUID.');
      const alertId = alertParsed.data;
      const includeSimulated = parseIncludeSimulated(req.query['includeSimulated']);
      const hasSimPerm = p.permissions.includes(PERMISSION_CODES.SIMULATION_READ);

      // OA-08: Querying a simulated record's UUID without both includeSimulated=true AND simulation:read permission returns 404 (no existence or cross-region oracle)
      const found = await deps.alertsRepo.getStaffAlert({
        alertId,
        includeSimulated: includeSimulated && hasSimPerm
      });
      if (!found) {
        throw AppError.notFound('Alert not found.');
      }

      const allowGlobalAdmin = p.role === 'ADMINISTRATOR';
      if (!allowGlobalAdmin && !p.regionIds.includes(found.regionId)) {
        if (deps.auditRepo) {
          await recordTransactionalAuditEvent(deps.auditRepo, {
            aggregateType: 'region_authorization',
            aggregateId: found.regionId,
            actorType: 'STAFF_USER',
            actorUserId: p.userId,
            actorRole: p.role,
            regionId: found.regionId,
            actionCode: 'CROSS_REGION_ACCESS_DENIED',
            metadata: { route: req.path, method: req.method, reason: 'REGION_MISMATCH' },
            correlationId:
              (req as RequestWithCorrelation).correlationId ??
              '00000000-0000-4000-8000-000000000000'
          });
        }
        throw AppError.forbidden(
          'Requested resource falls outside caller assigned region(s).',
          STANDARD_ERROR_CODES.FORBIDDEN_REGION
        );
      }

      res.status(200).json(found);
    }
  );

  return router;
}

export function createTranslationsRouter(deps: AlertsRouterDeps): Router {
  const router = Router();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  router.post(
    '/:translationId/approve',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR', 'ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.TRANSLATIONS_APPROVE],
      allowGlobalAdmin: true,
      resolveTargetRegionId: async (req) => {
        const parsed = UuidSchema.safeParse(req.params['translationId']);
        if (!parsed.success) throw AppError.badRequest('translationId must be a valid UUID.');
        return deps.alertsRepo.getTranslationRegionId(parsed.data);
      }
    }),
    async (req, res) => {
      const translationId = UuidSchema.parse(req.params['translationId']);
      const p = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const updated = await deps.alertsRepo.approveAlertTranslation({
        translationId,
        reviewerUserId: p.userId,
        reviewerRole: p.role,
        correlationId
      });
      if (!updated) throw AppError.notFound('Alert translation not found.');
      res.status(200).json(updated);
    }
  );

  return router;
}
