import { Router } from 'express';
import { z } from 'zod';
import {
  AssignmentActionRequestSchema,
  AssignmentCompleteRequestSchema,
  AssignmentCreateRequestSchema,
  AssignmentReassignRequestSchema,
  AssignmentStatusPatchRequestSchema,
  FieldUpdateRequestSchema,
  PERMISSION_CODES,
  STANDARD_ERROR_CODES
} from '@orbitra/shared';
import { AppError } from '../../lib/errors.js';
import type { RequestWithCorrelation } from '../../middleware/correlationId.js';
import {
  executeWithIdempotency,
  type AuditOutboxRepository,
  type IdempotencyRepository
} from '../audit/index.js';
import { authorize, type SessionRepository } from '../auth/index.js';
import type { AssignmentsRepository } from './assignmentsRepoTypes.js';

const UuidSchema = z.string().uuid();

function parsePagination(query: Record<string, unknown>): { cursor?: string; limit: number } {
  const rawCursor = typeof query['cursor'] === 'string' ? query['cursor'].trim() : undefined;
  if (rawCursor && !UuidSchema.safeParse(rawCursor).success) {
    throw AppError.badRequest('cursor must be a valid UUID.');
  }
  const parsedLimit = z.coerce.number().int().min(1).max(100).default(50).safeParse(query['limit']);
  if (!parsedLimit.success) {
    throw AppError.badRequest('limit must be an integer between 1 and 100.');
  }
  return { ...(rawCursor ? { cursor: rawCursor } : {}), limit: parsedLimit.data };
}

function parseIncludeSimulated(raw: unknown): boolean {
  if (raw === undefined || raw === 'false' || raw === false) return false;
  if (raw === 'true' || raw === true) return true;
  throw AppError.badRequest('includeSimulated must be true or false.');
}

export interface AssignmentEventBroadcastInput {
  eventType: string;
  regionId: string;
  isSimulated: boolean;
  assignmentId: string;
  newStatus: string;
  summaryText: string;
}

export interface AssignmentsRouterDeps {
  assignmentsRepo: AssignmentsRepository;
  idempotencyRepo: IdempotencyRepository;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  idempotencyTtlHours?: number;
  auditRepo?: AuditOutboxRepository;
  resolveIncidentRegionId?: (incidentId: string) => Promise<string | null>;
  onAssignmentEvent?: (ev: AssignmentEventBroadcastInput) => void;
}

export function createAssignmentsRouter(deps: AssignmentsRouterDeps): Router {
  const router = Router();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  // GET /api/v1/assignments
  router.get(
    '/',
    authorize(guardDeps, {
      allowedRoles: ['VOLUNTEER', 'FIELD_RESPONDER', 'COORDINATOR'],
      volunteerVerifiedRequired: true,
      requiredPermissions: []
    }),
    async (req, res) => {
      const principal = req.authPrincipal!;
      const includeSimulated = parseIncludeSimulated(req.query['includeSimulated']);
      const { cursor, limit } = parsePagination(req.query as Record<string, unknown>);

      if (principal.role === 'COORDINATOR') {
        if (!principal.permissions.includes(PERMISSION_CODES.ASSIGNMENTS_DISPATCH)) {
          throw AppError.forbidden('Missing assignments:dispatch permission.');
        }
        const hasSimRead = principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ);
        if (includeSimulated && !hasSimRead) {
          throw AppError.forbidden('Simulation read permission required.');
        }
        const result = await deps.assignmentsRepo.listAssignmentsForCoordinator({
          regionIds: principal.regionIds,
          includeSimulated,
          cursor,
          limit
        });
        res.status(200).json({
          items: result.items,
          pagination: { nextCursor: result.nextCursor, hasMore: result.hasMore }
        });
        return;
      }

      if (!principal.permissions.includes(PERMISSION_CODES.ASSIGNMENTS_EXECUTE_ASSIGNED)) {
        throw AppError.forbidden('Missing assignments:execute_assigned permission.');
      }
      if (includeSimulated) {
        throw AppError.forbidden('Responders and volunteers cannot view simulated assignments.');
      }

      const result = await deps.assignmentsRepo.listActiveAssignmentsForResponder({
        userId: principal.userId,
        cursor,
        limit
      });
      res.status(200).json({
        items: result.items,
        pagination: { nextCursor: result.nextCursor, hasMore: result.hasMore }
      });
    }
  );

  // POST /api/v1/assignments
  router.post(
    '/',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.ASSIGNMENTS_DISPATCH],
      resolveTargetRegionId: async (req) => {
        const rawIncId = (req.body as Record<string, unknown> | undefined)?.['incidentId'];
        if (typeof rawIncId !== 'string' || !UuidSchema.safeParse(rawIncId).success) {
          return null;
        }
        if (deps.resolveIncidentRegionId) {
          return deps.resolveIncidentRegionId(rawIncId);
        }
        return null;
      }
    }),
    async (req, res) => {
      const data = AssignmentCreateRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      if (data.isSimulated && !principal.permissions.includes(PERMISSION_CODES.SIMULATION_CREATE)) {
        throw AppError.forbidden(
          'simulation:create permission is required to dispatch simulated assignments.',
          STANDARD_ERROR_CODES.SIMULATION_CREATION_DENIED
        );
      }
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const created = await deps.assignmentsRepo.createAssignment({
        incidentId: data.incidentId,
        resourceId: data.resourceId,
        instructions: data.instructions,
        memberUserIds: data.memberUserIds,
        isSimulated: data.isSimulated,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });

      deps.onAssignmentEvent?.({
        eventType: 'ASSIGNMENT_DISPATCHED',
        regionId: created.regionId,
        isSimulated: created.isSimulated,
        assignmentId: created.id,
        newStatus: created.status,
        summaryText: `Assignment ${created.id.slice(0, 8)} dispatched (${created.priorityBand}).`
      });

      res.status(201).json(created);
    }
  );

  // GET /api/v1/assignments/eligible-staff (region-scoped active responders & VERIFIED volunteers)
  router.get(
    '/eligible-staff',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR', 'ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ASSIGNMENTS_DISPATCH],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const principal = req.authPrincipal!;
      const items = await deps.assignmentsRepo.listEligibleDispatchStaff({
        regionIds: principal.regionIds,
        isGlobalAdmin: principal.role === 'ADMINISTRATOR'
      });
      res.status(200).json({ items });
    }
  );

  // GET /api/v1/assignments/:assignmentId (OA-08 + DEF-02 + active-member PII revocation)
  router.get(
    '/:assignmentId',
    authorize(guardDeps, {
      allowedRoles: ['VOLUNTEER', 'FIELD_RESPONDER', 'COORDINATOR'],
      volunteerVerifiedRequired: true,
      requiredPermissions: []
    }),
    async (req, res) => {
      const parsedId = UuidSchema.safeParse(req.params['assignmentId']);
      if (!parsedId.success) throw AppError.badRequest('assignmentId must be a valid UUID.');
      const assignmentId = parsedId.data;
      const principal = req.authPrincipal!;
      const includeSimulated = parseIncludeSimulated(req.query['includeSimulated']);
      const hasSimRead =
        principal.role === 'COORDINATOR' &&
        principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ);

      const meta = await deps.assignmentsRepo.getAssignmentScopeMeta(assignmentId);
      if (!meta || (meta.isSimulated && !(includeSimulated && hasSimRead))) {
        throw AppError.notFound('Assignment not found.');
      }

      if (principal.role === 'COORDINATOR') {
        if (!principal.permissions.includes(PERMISSION_CODES.ASSIGNMENTS_DISPATCH)) {
          throw AppError.forbidden('Missing assignments:dispatch permission.');
        }
        if (!principal.regionIds.includes(meta.regionId)) {
          throw AppError.forbidden(
            'Assignment falls outside caller assigned region(s).',
            STANDARD_ERROR_CODES.FORBIDDEN_REGION
          );
        }
        if (includeSimulated && !hasSimRead) {
          throw AppError.forbidden('Simulation read permission required.');
        }
      } else {
        if (!principal.permissions.includes(PERMISSION_CODES.ASSIGNMENTS_EXECUTE_ASSIGNED)) {
          throw AppError.forbidden('Missing assignments:execute_assigned permission.');
        }
        if (includeSimulated) {
          throw AppError.forbidden('Simulation read permission required.');
        }
        const isActiveMember = await deps.assignmentsRepo.isActiveAssignmentMember(
          assignmentId,
          principal.userId
        );
        if (
          !isActiveMember ||
          (meta.status !== 'ASSIGNED' && meta.status !== 'ACCEPTED' && meta.status !== 'IN_PROGRESS')
        ) {
          throw AppError.forbidden(
            'Active task access revoked or not assigned to caller.'
          );
        }
      }

      const detail = await deps.assignmentsRepo.getAssignmentDetail({
        assignmentId,
        includeSimulated: includeSimulated && hasSimRead,
        includeConflictNotes: principal.role === 'COORDINATOR'
      });
      if (!detail) throw AppError.notFound('Assignment not found.');
      res.status(200).json(detail);
    }
  );

  // POST /api/v1/assignments/:assignmentId/accept
  router.post(
    '/:assignmentId/accept',
    authorize(guardDeps, {
      allowedRoles: ['VOLUNTEER', 'FIELD_RESPONDER'],
      volunteerVerifiedRequired: true,
      requiredPermissions: [PERMISSION_CODES.ASSIGNMENTS_EXECUTE_ASSIGNED]
    }),
    async (req, res) => {
      const parsedId = UuidSchema.safeParse(req.params['assignmentId']);
      if (!parsedId.success) throw AppError.badRequest('assignmentId must be a valid UUID.');
      const data = AssignmentActionRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      const updated = await deps.assignmentsRepo.acceptAssignment({
        assignmentId: parsedId.data,
        expectedVersion: data.version,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });

      deps.onAssignmentEvent?.({
        eventType: 'ASSIGNMENT_ACCEPTED',
        regionId: updated.regionId,
        isSimulated: updated.isSimulated,
        assignmentId: updated.id,
        newStatus: updated.status,
        summaryText: `Assignment ${updated.id.slice(0, 8)} accepted by responder.`
      });

      res.status(200).json(updated);
    }
  );

  // POST /api/v1/assignments/:assignmentId/decline
  router.post(
    '/:assignmentId/decline',
    authorize(guardDeps, {
      allowedRoles: ['VOLUNTEER', 'FIELD_RESPONDER'],
      volunteerVerifiedRequired: true,
      requiredPermissions: [PERMISSION_CODES.ASSIGNMENTS_EXECUTE_ASSIGNED]
    }),
    async (req, res) => {
      const parsedId = UuidSchema.safeParse(req.params['assignmentId']);
      if (!parsedId.success) throw AppError.badRequest('assignmentId must be a valid UUID.');
      const data = AssignmentActionRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      const updated = await deps.assignmentsRepo.declineAssignment({
        assignmentId: parsedId.data,
        expectedVersion: data.version,
        reason: data.reason,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });

      deps.onAssignmentEvent?.({
        eventType: 'ASSIGNMENT_DECLINED',
        regionId: updated.regionId,
        isSimulated: updated.isSimulated,
        assignmentId: updated.id,
        newStatus: updated.status,
        summaryText: `Assignment ${updated.id.slice(0, 8)} declined by responder; resource released.`
      });

      res.status(200).json(updated);
    }
  );

  // POST /api/v1/assignments/:assignmentId/reassign
  router.post(
    '/:assignmentId/reassign',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.ASSIGNMENTS_DISPATCH],
      resolveTargetRegionId: async (req) => {
        const parsedId = UuidSchema.safeParse(req.params['assignmentId']);
        if (!parsedId.success) throw AppError.badRequest('assignmentId must be a valid UUID.');
        const meta = await deps.assignmentsRepo.getAssignmentScopeMeta(parsedId.data);
        return meta?.regionId ?? null;
      }
    }),
    async (req, res) => {
      const assignmentId = UuidSchema.parse(req.params['assignmentId']);
      const data = AssignmentReassignRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      const replacement = await deps.assignmentsRepo.reassignAssignment({
        assignmentId,
        expectedVersion: data.version,
        newResourceId: data.newResourceId,
        newMemberUserIds: data.newMemberUserIds,
        reason: data.reason,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });

      deps.onAssignmentEvent?.({
        eventType: 'ASSIGNMENT_REASSIGNED',
        regionId: replacement.regionId,
        isSimulated: replacement.isSimulated,
        assignmentId: replacement.id,
        newStatus: replacement.status,
        summaryText: `Assignment ${assignmentId.slice(0, 8)} reassigned to new assignment ${replacement.id.slice(0, 8)}.`
      });

      res.status(200).json(replacement);
    }
  );

  // POST /api/v1/assignments/:assignmentId/cancel
  router.post(
    '/:assignmentId/cancel',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.ASSIGNMENTS_DISPATCH],
      resolveTargetRegionId: async (req) => {
        const parsedId = UuidSchema.safeParse(req.params['assignmentId']);
        if (!parsedId.success) throw AppError.badRequest('assignmentId must be a valid UUID.');
        const meta = await deps.assignmentsRepo.getAssignmentScopeMeta(parsedId.data);
        return meta?.regionId ?? null;
      }
    }),
    async (req, res) => {
      const assignmentId = UuidSchema.parse(req.params['assignmentId']);
      const data = AssignmentActionRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      const cancelled = await deps.assignmentsRepo.cancelAssignment({
        assignmentId,
        expectedVersion: data.version,
        reason: data.reason,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });

      deps.onAssignmentEvent?.({
        eventType: 'ASSIGNMENT_CANCELLED',
        regionId: cancelled.regionId,
        isSimulated: cancelled.isSimulated,
        assignmentId: cancelled.id,
        newStatus: cancelled.status,
        summaryText: `Assignment ${cancelled.id.slice(0, 8)} cancelled by coordinator.`
      });

      res.status(200).json(cancelled);
    }
  );

  // PATCH /api/v1/assignments/:assignmentId/status
  router.patch(
    '/:assignmentId/status',
    authorize(guardDeps, {
      allowedRoles: ['VOLUNTEER', 'FIELD_RESPONDER'],
      volunteerVerifiedRequired: true,
      requiredPermissions: [PERMISSION_CODES.ASSIGNMENTS_EXECUTE_ASSIGNED]
    }),
    async (req, res) => {
      const parsedId = UuidSchema.safeParse(req.params['assignmentId']);
      if (!parsedId.success) throw AppError.badRequest('assignmentId must be a valid UUID.');
      const data = AssignmentStatusPatchRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      const updated = await deps.assignmentsRepo.patchAssignmentStatus({
        assignmentId: parsedId.data,
        expectedVersion: data.version,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });

      deps.onAssignmentEvent?.({
        eventType: 'ASSIGNMENT_IN_PROGRESS',
        regionId: updated.regionId,
        isSimulated: updated.isSimulated,
        assignmentId: updated.id,
        newStatus: updated.status,
        summaryText: `Assignment ${updated.id.slice(0, 8)} is now IN_PROGRESS.`
      });

      res.status(200).json(updated);
    }
  );

  // POST /api/v1/assignments/:assignmentId/field-updates (API-07, RDM-03)
  router.post(
    '/:assignmentId/field-updates',
    authorize(guardDeps, {
      allowedRoles: ['VOLUNTEER', 'FIELD_RESPONDER'],
      volunteerVerifiedRequired: true,
      requiredPermissions: [PERMISSION_CODES.ASSIGNMENTS_EXECUTE_ASSIGNED]
    }),
    async (req, res) => {
      const parsedId = UuidSchema.safeParse(req.params['assignmentId']);
      if (!parsedId.success) throw AppError.badRequest('assignmentId must be a valid UUID.');
      const idempotencyKey = req.header('Idempotency-Key')?.trim() ?? '';
      if (!idempotencyKey) {
        throw AppError.badRequest('Idempotency-Key header is required.', STANDARD_ERROR_CODES.BAD_REQUEST);
      }

      const data = FieldUpdateRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const meta = await deps.assignmentsRepo.getAssignmentScopeMeta(parsedId.data);
      if (!meta || meta.isSimulated) {
        throw AppError.notFound('Assignment not found.');
      }

      const endpointKey = `POST:/api/v1/assignments/${parsedId.data}/field-updates`;
      const actorScope = `STAFF_USER:${principal.userId}`;
      try {
        const result = await executeWithIdempotency({
          repo: deps.idempotencyRepo,
          idempotencyKey,
          endpointKey,
          actorScope,
          isSimulated: meta.isSimulated,
          body: data,
          ttlHours: deps.idempotencyTtlHours ?? 48,
          execute: async () => {
            const responseBody = await deps.assignmentsRepo.submitFieldUpdate({
              assignmentId: parsedId.data,
              clientUpdateId: data.clientUpdateId,
              reportedStatus: data.reportedStatus,
              progressNote: data.progressNote,
              clientRecordedAt: new Date(data.clientRecordedAt),
              actorUserId: principal.userId,
              actorRole: principal.role,
              correlationId
            });
            return { status: 201, body: responseBody };
          }
        });
        if (result.replayed) {
          res.setHeader('X-Idempotency-Replay', 'true');
        }
        res.status(result.httpStatus).json(result.body);
      } catch (err) {
        if (err instanceof AppError && err.code === STANDARD_ERROR_CODES.OFFLINE_ASSIGNMENT_STALE_CONFLICT) {
          deps.onAssignmentEvent?.({
            eventType: 'CONFLICT_NOTE_PRESERVED',
            regionId: meta.regionId,
            isSimulated: meta.isSimulated,
            assignmentId: parsedId.data,
            newStatus: meta.status,
            summaryText: `Offline responder note preserved for coordinator review on assignment ${parsedId.data.slice(0, 8)}.`
          });
        }
        throw err;
      }
    }
  );

  // POST /api/v1/assignments/:assignmentId/complete
  router.post(
    '/:assignmentId/complete',
    authorize(guardDeps, {
      allowedRoles: ['VOLUNTEER', 'FIELD_RESPONDER'],
      volunteerVerifiedRequired: true,
      requiredPermissions: [PERMISSION_CODES.ASSIGNMENTS_EXECUTE_ASSIGNED]
    }),
    async (req, res) => {
      const parsedId = UuidSchema.safeParse(req.params['assignmentId']);
      if (!parsedId.success) throw AppError.badRequest('assignmentId must be a valid UUID.');
      const idempotencyKey = req.header('Idempotency-Key')?.trim() ?? '';
      if (!idempotencyKey) {
        throw AppError.badRequest('Idempotency-Key header is required.', STANDARD_ERROR_CODES.BAD_REQUEST);
      }

      const data = AssignmentCompleteRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const meta = await deps.assignmentsRepo.getAssignmentScopeMeta(parsedId.data);
      if (!meta || meta.isSimulated) {
        throw AppError.notFound('Assignment not found.');
      }

      const endpointKey = `POST:/api/v1/assignments/${parsedId.data}/complete`;
      const actorScope = `STAFF_USER:${principal.userId}`;
      const result = await executeWithIdempotency({
        repo: deps.idempotencyRepo,
        idempotencyKey,
        endpointKey,
        actorScope,
        isSimulated: meta.isSimulated,
        body: data,
        ttlHours: deps.idempotencyTtlHours ?? 48,
        execute: async () => {
          const completed = await deps.assignmentsRepo.completeAssignment({
            assignmentId: parsedId.data,
            expectedVersion: data.version,
            summary: data.summary,
            householdOutcomes: data.householdOutcomes,
            actorUserId: principal.userId,
            actorRole: principal.role,
            correlationId
          });
          deps.onAssignmentEvent?.({
            eventType: 'ASSIGNMENT_COMPLETED',
            regionId: completed.regionId,
            isSimulated: completed.isSimulated,
            assignmentId: completed.id,
            newStatus: completed.status,
            summaryText: `Assignment ${completed.id.slice(0, 8)} completed with all household outcomes recorded.`
          });
          return { status: 200, body: completed };
        }
      });

      if (result.replayed) {
        res.setHeader('X-Idempotency-Replay', 'true');
      }
      res.status(result.httpStatus).json(result.body);
    }
  );

  // POST /api/v1/assignments/:assignmentId/conflict-notes/:updateId/resolve
  router.post(
    '/:assignmentId/conflict-notes/:updateId/resolve',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.ASSIGNMENTS_DISPATCH],
      resolveTargetRegionId: async (req) => {
        const parsedId = UuidSchema.safeParse(req.params['assignmentId']);
        if (!parsedId.success) throw AppError.badRequest('assignmentId must be a valid UUID.');
        const meta = await deps.assignmentsRepo.getAssignmentScopeMeta(parsedId.data);
        return meta?.regionId ?? null;
      }
    }),
    async (req, res) => {
      const assignmentId = UuidSchema.parse(req.params['assignmentId']);
      const updateParsed = UuidSchema.safeParse(req.params['updateId']);
      if (!updateParsed.success) throw AppError.badRequest('updateId must be a valid UUID.');
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      const resolved = await deps.assignmentsRepo.resolveConflictNote({
        assignmentId,
        updateId: updateParsed.data,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });
      if (!resolved) {
        throw AppError.notFound('Conflict note update not found.');
      }
      res.status(200).json(resolved);
    }
  );

  return router;
}
