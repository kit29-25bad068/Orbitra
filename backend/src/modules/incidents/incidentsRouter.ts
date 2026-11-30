import { Router } from 'express';
import { z } from 'zod';
import {
  IncidentCreateRequestSchema,
  IncidentLinkRequestSchema,
  IncidentMutationAckSchema,
  IncidentStatusPatchRequestSchema,
  IncidentUnlinkRequestSchema,
  IncidentVerifyRequestSchema,
  PERMISSION_CODES,
  PriorityReviewRequestSchema,
  STANDARD_ERROR_CODES,
  type IncidentMutationAck,
  type IncidentSummary
} from '@orbitra/shared';
import { AppError } from '../../lib/errors.js';
import type { RequestWithCorrelation } from '../../middleware/correlationId.js';
import type { AuditOutboxRepository } from '../audit/index.js';
import { authorize, type AuthenticatedPrincipal, type SessionRepository } from '../auth/index.js';
import type { IncidentsRepository } from './incidentsRepoTypes.js';

const UuidSchema = z.string().uuid();

export interface IncidentEventBroadcastInput {
  eventType: string;
  regionId: string;
  isSimulated: boolean;
  incidentId: string;
  newStatus: string;
  summaryText: string;
}

export interface IncidentsRouterDeps {
  incidentsRepo: IncidentsRepository;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  auditRepo?: AuditOutboxRepository;
  onIncidentEvent?: (ev: IncidentEventBroadcastInput) => void;
}

function parseIncludeSimulated(raw: unknown): boolean {
  if (raw === undefined || raw === '' || raw === 'false') return false;
  if (raw === 'true') return true;
  throw AppError.badRequest('includeSimulated must be true or false.');
}

function parsePagination(req: { query: Record<string, unknown> }) {
  const rawCursor = req.query['cursor'];
  let cursor: string | undefined;
  if (rawCursor !== undefined && rawCursor !== '') {
    const parsed = UuidSchema.safeParse(rawCursor);
    if (!parsed.success) throw AppError.badRequest('cursor must be a valid UUID.');
    cursor = parsed.data;
  }
  const limitParsed = z.coerce.number().int().min(1).max(100).default(25).safeParse(req.query['limit']);
  if (!limitParsed.success) throw AppError.badRequest('limit must be between 1 and 100.');
  return { cursor, limit: limitParsed.data };
}

/**
 * AUD-FIN-01 projection rule:
 * Simulated incident mutations return strictly { id, status, version } (IncidentMutationAck)
 * when the authorized mutating Coordinator lacks `simulation:read`.
 */
function projectIncidentMutationResponse(
  summary: IncidentSummary,
  principal: AuthenticatedPrincipal
): IncidentSummary | IncidentMutationAck {
  if (summary.isSimulated && !principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ)) {
    return IncidentMutationAckSchema.parse({
      id: summary.id,
      status: summary.status,
      version: summary.version
    });
  }
  return summary;
}

export function createIncidentsRouter(deps: IncidentsRouterDeps): Router {
  const router = Router();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  // 8. List Incidents (GET /api/v1/incidents)
  router.get(
    '/',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.INCIDENTS_MANAGE_REGION]
    }),
    async (req, res) => {
      const principal = req.authPrincipal!;
      const includeSimulated = parseIncludeSimulated(req.query['includeSimulated']);
      if (includeSimulated && !principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ)) {
        throw AppError.forbidden('Simulation read permission required.');
      }

      const { cursor, limit } = parsePagination(req);
      const page = await deps.incidentsRepo.listIncidents({
        regionIds: principal.regionIds,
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

  // 9. Create Incident (POST /api/v1/incidents)
  router.post(
    '/',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.INCIDENTS_MANAGE_REGION],
      resolveTargetRegionId: (req) => {
        const body = req.body as Record<string, unknown> | undefined;
        const parsed = UuidSchema.safeParse(body?.['regionId']);
        return parsed.success ? parsed.data : null;
      }
    }),
    async (req, res) => {
      const data = IncidentCreateRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      if (data.isSimulated && !principal.permissions.includes(PERMISSION_CODES.SIMULATION_CREATE)) {
        throw AppError.forbidden('Simulation create permission required.');
      }
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      const created = await deps.incidentsRepo.createIncident({
        regionId: data.regionId,
        districtId: data.districtId,
        title: data.title,
        hazardCategory: data.hazardCategory,
        isSimulated: data.isSimulated,
        distressRequestIds: data.distressRequestIds,
        actorUserId: principal.userId,
        actorRole: principal.role,
        incidentCodePrefix: 'INC',
        correlationId
      });

      deps.onIncidentEvent?.({
        eventType: 'INCIDENT_CREATED',
        regionId: created.regionId,
        isSimulated: created.isSimulated,
        incidentId: created.id,
        newStatus: created.status,
        summaryText: `${created.isSimulated ? '[SIMULATED] ' : ''}${created.incidentCode}: ${created.title}`
      });

      res.status(201).json(projectIncidentMutationResponse(created, principal));
    }
  );

  // 10. Single Incident Detail (GET /api/v1/incidents/:incidentId — OA-08 404)
  router.get(
    '/:incidentId',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.INCIDENTS_MANAGE_REGION]
    }),
    async (req, res) => {
      const parsedId = UuidSchema.safeParse(req.params['incidentId']);
      if (!parsedId.success) throw AppError.badRequest('incidentId must be a valid UUID.');
      const incidentId = parsedId.data;
      const principal = req.authPrincipal!;
      const includeSimulated = parseIncludeSimulated(req.query['includeSimulated']);
      const hasSimRead = principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ);

      const meta = await deps.incidentsRepo.getIncidentScopeMeta(incidentId);
      // OA-08: Querying simulated incident UUID without both includeSimulated=true AND simulation:read returns 404 BEFORE region check
      if (!meta || (meta.isSimulated && !(includeSimulated && hasSimRead))) {
        throw AppError.notFound('Incident not found.');
      }

      if (!principal.regionIds.includes(meta.regionId)) {
        throw AppError.forbidden(
          'Requested resource falls outside caller assigned region(s).',
          STANDARD_ERROR_CODES.FORBIDDEN_REGION
        );
      }

      if (includeSimulated && !hasSimRead) {
        throw AppError.forbidden('Simulation read permission required.');
      }

      const found = await deps.incidentsRepo.getIncidentSummary({
        incidentId,
        includeSimulated: includeSimulated && hasSimRead
      });
      if (!found) {
        throw AppError.notFound('Incident not found.');
      }
      res.status(200).json(found);
    }
  );

  // 11. Transition Incident Status (PATCH /api/v1/incidents/:incidentId/status)
  router.patch(
    '/:incidentId/status',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.INCIDENTS_MANAGE_REGION],
      resolveTargetRegionId: async (req) => {
        const parsedId = UuidSchema.safeParse(req.params['incidentId']);
        if (!parsedId.success) throw AppError.badRequest('incidentId must be a valid UUID.');
        const meta = await deps.incidentsRepo.getIncidentScopeMeta(parsedId.data);
        return meta?.regionId ?? null;
      }
    }),
    async (req, res) => {
      const incidentId = UuidSchema.parse(req.params['incidentId']);
      const data = IncidentStatusPatchRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      const updated = await deps.incidentsRepo.patchIncidentStatus({
        incidentId,
        targetStatus: data.status,
        expectedVersion: data.version,
        ...(data.reasonCode ? { reasonCode: data.reasonCode } : {}),
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });

      deps.onIncidentEvent?.({
        eventType: 'INCIDENT_STATUS_CHANGED',
        regionId: updated.regionId,
        isSimulated: updated.isSimulated,
        incidentId: updated.id,
        newStatus: updated.status,
        summaryText: `${updated.isSimulated ? '[SIMULATED] ' : ''}${updated.incidentCode} -> ${updated.status}`
      });

      res.status(200).json(projectIncidentMutationResponse(updated, principal));
    }
  );

  // 12. Verify Incident (POST /api/v1/incidents/:incidentId/verify)
  router.post(
    '/:incidentId/verify',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.INCIDENTS_MANAGE_REGION],
      resolveTargetRegionId: async (req) => {
        const parsedId = UuidSchema.safeParse(req.params['incidentId']);
        if (!parsedId.success) throw AppError.badRequest('incidentId must be a valid UUID.');
        const meta = await deps.incidentsRepo.getIncidentScopeMeta(parsedId.data);
        return meta?.regionId ?? null;
      }
    }),
    async (req, res) => {
      const incidentId = UuidSchema.parse(req.params['incidentId']);
      const data = IncidentVerifyRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      const verified = await deps.incidentsRepo.verifyIncident({
        incidentId,
        verificationMethod: data.verificationMethod,
        ...(data.notes ? { notes: data.notes } : {}),
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });

      deps.onIncidentEvent?.({
        eventType: 'INCIDENT_VERIFIED',
        regionId: verified.regionId,
        isSimulated: verified.isSimulated,
        incidentId: verified.id,
        newStatus: verified.status,
        summaryText: `${verified.isSimulated ? '[SIMULATED] ' : ''}${verified.incidentCode} verified`
      });

      res.status(200).json(projectIncidentMutationResponse(verified, principal));
    }
  );

  // 13. Duplicate Suggestions (GET /api/v1/incidents/:incidentId/duplicate-suggestions — OA-08 404)
  router.get(
    '/:incidentId/duplicate-suggestions',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.INCIDENTS_MANAGE_REGION]
    }),
    async (req, res) => {
      const parsedId = UuidSchema.safeParse(req.params['incidentId']);
      if (!parsedId.success) throw AppError.badRequest('incidentId must be a valid UUID.');
      const incidentId = parsedId.data;
      const principal = req.authPrincipal!;
      const includeSimulated = parseIncludeSimulated(req.query['includeSimulated']);
      const hasSimRead = principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ);

      const meta = await deps.incidentsRepo.getIncidentScopeMeta(incidentId);
      if (!meta || (meta.isSimulated && !(includeSimulated && hasSimRead))) {
        throw AppError.notFound('Incident not found.');
      }

      if (!principal.regionIds.includes(meta.regionId)) {
        throw AppError.forbidden(
          'Requested resource falls outside caller assigned region(s).',
          STANDARD_ERROR_CODES.FORBIDDEN_REGION
        );
      }

      if (includeSimulated && !hasSimRead) {
        throw AppError.forbidden('Simulation read permission required.');
      }

      const items = await deps.incidentsRepo.getDuplicateSuggestions({
        incidentId,
        includeSimulated: includeSimulated && hasSimRead
      });
      if (!items) {
        throw AppError.notFound('Incident not found.');
      }
      res.status(200).json({ items });
    }
  );

  // 14. Link Distress Request to Incident (POST /api/v1/incidents/:incidentId/requests)
  router.post(
    '/:incidentId/requests',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.INCIDENTS_MANAGE_REGION],
      resolveTargetRegionId: async (req) => {
        const parsedId = UuidSchema.safeParse(req.params['incidentId']);
        if (!parsedId.success) throw AppError.badRequest('incidentId must be a valid UUID.');
        const meta = await deps.incidentsRepo.getIncidentScopeMeta(parsedId.data);
        return meta?.regionId ?? null;
      }
    }),
    async (req, res) => {
      const incidentId = UuidSchema.parse(req.params['incidentId']);
      const data = IncidentLinkRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      const linked = await deps.incidentsRepo.linkDistressRequest({
        incidentId,
        distressRequestId: data.distressRequestId,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });

      res.status(200).json({
        message: linked.relinked
          ? 'Distress request re-linked to incident cleanly (household preserved).'
          : 'Distress request linked to incident cleanly.'
      });
    }
  );

  // 15. Unlink Distress Request from Incident (DELETE /api/v1/incidents/:incidentId/requests/:requestId)
  router.delete(
    '/:incidentId/requests/:requestId',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.INCIDENTS_MANAGE_REGION],
      resolveTargetRegionId: async (req) => {
        const parsedId = UuidSchema.safeParse(req.params['incidentId']);
        if (!parsedId.success) throw AppError.badRequest('incidentId must be a valid UUID.');
        const meta = await deps.incidentsRepo.getIncidentScopeMeta(parsedId.data);
        return meta?.regionId ?? null;
      }
    }),
    async (req, res) => {
      const incidentId = UuidSchema.parse(req.params['incidentId']);
      const requestIdParsed = UuidSchema.safeParse(req.params['requestId']);
      if (!requestIdParsed.success) throw AppError.badRequest('requestId must be a valid UUID.');
      const data = IncidentUnlinkRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      const unlinked = await deps.incidentsRepo.unlinkDistressRequest({
        incidentId,
        distressRequestId: requestIdParsed.data,
        reason: data.reason,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });
      if (!unlinked) {
        throw AppError.notFound('Active incident-distress request link not found.');
      }

      res.status(200).json({
        message: 'Distress request unlinked from incident while preserving household record.'
      });
    }
  );

  // 16. Coordinator Priority Override (POST /api/v1/incidents/:incidentId/priority-review)
  router.post(
    '/:incidentId/priority-review',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.INCIDENTS_OVERRIDE_PRIORITY],
      resolveTargetRegionId: async (req) => {
        const parsedId = UuidSchema.safeParse(req.params['incidentId']);
        if (!parsedId.success) throw AppError.badRequest('incidentId must be a valid UUID.');
        const meta = await deps.incidentsRepo.getIncidentScopeMeta(parsedId.data);
        return meta?.regionId ?? null;
      }
    }),
    async (req, res) => {
      const incidentId = UuidSchema.parse(req.params['incidentId']);
      const data = PriorityReviewRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      const updated = await deps.incidentsRepo.overridePriority({
        incidentId,
        overrideScore: data.overrideScore,
        overrideBand: data.overrideBand,
        overrideReason: data.overrideReason,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });

      deps.onIncidentEvent?.({
        eventType: 'INCIDENT_PRIORITY_OVERRIDDEN',
        regionId: updated.regionId,
        isSimulated: updated.isSimulated,
        incidentId: updated.id,
        newStatus: updated.status,
        summaryText: `Incident ${updated.incidentCode} priority overridden to ${updated.priorityBand} (${updated.effectivePriorityScore}).`
      });

      const hasSimRead = principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ);
      if (updated.isSimulated && !hasSimRead) {
        const ack: IncidentMutationAck = IncidentMutationAckSchema.parse({
          id: updated.id,
          status: updated.status,
          version: updated.version
        });
        res.status(200).json(ack);
        return;
      }

      res.status(200).json(updated);
    }
  );

  return router;
}
