import { Router } from 'express';
import { z } from 'zod';
import {
  InventoryItemCreateRequestSchema,
  InventoryMovementRequestSchema,
  PERMISSION_CODES,
  ResourceCreateRequestSchema,
  ResourcePatchRequestSchema,
  STANDARD_ERROR_CODES,
  TeamCreateRequestSchema
} from '@orbitra/shared';
import { AppError } from '../../lib/errors.js';
import type { RequestWithCorrelation } from '../../middleware/correlationId.js';
import {
  executeWithIdempotency,
  type AuditOutboxRepository,
  type IdempotencyRepository
} from '../audit/index.js';
import { authorize, type SessionRepository } from '../auth/index.js';
import type { ResourcesRepository } from './resourcesRepoTypes.js';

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

export interface ResourcesRouterDeps {
  resourcesRepo: ResourcesRepository;
  idempotencyRepo: IdempotencyRepository;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  idempotencyTtlHours?: number;
  auditRepo?: AuditOutboxRepository;
}

export function createResourcesRouter(deps: ResourcesRouterDeps): Router {
  const router = Router();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  // GET /api/v1/resources
  router.get(
    '/',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.RESOURCES_MANAGE_REGION]
    }),
    async (req, res) => {
      const principal = req.authPrincipal!;
      const includeSimulated = parseIncludeSimulated(req.query['includeSimulated']);
      if (includeSimulated && !principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ)) {
        throw AppError.forbidden('Simulation read permission required.');
      }
      const { cursor, limit } = parsePagination(req.query as Record<string, unknown>);
      const result = await deps.resourcesRepo.listResources({
        regionIds: principal.regionIds,
        includeSimulated,
        cursor,
        limit
      });
      res.status(200).json({
        items: result.items,
        pagination: { nextCursor: result.nextCursor, hasMore: result.hasMore }
      });
    }
  );

  // POST /api/v1/resources
  router.post(
    '/',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.RESOURCES_MANAGE_REGION],
      resolveTargetRegionId: (req) =>
        typeof (req.body as Record<string, unknown> | undefined)?.['regionId'] === 'string'
          ? ((req.body as Record<string, unknown>)['regionId'] as string)
          : null
    }),
    async (req, res) => {
      const data = ResourceCreateRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      if (data.isSimulated && !principal.permissions.includes(PERMISSION_CODES.SIMULATION_CREATE)) {
        throw AppError.forbidden(
          'simulation:create permission is required to register simulated resources.',
          STANDARD_ERROR_CODES.SIMULATION_CREATION_DENIED
        );
      }
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const created = await deps.resourcesRepo.createResource({
        regionId: data.regionId,
        categoryId: data.categoryId,
        name: data.name,
        resourceType: data.resourceType,
        capabilities: data.capabilities,
        isSimulated: data.isSimulated,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });
      res.status(201).json(created);
    }
  );

  // GET /api/v1/resources/:resourceId (OA-08 + DEF-02 semantics)
  router.get(
    '/:resourceId',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.RESOURCES_MANAGE_REGION]
    }),
    async (req, res) => {
      const parsedId = UuidSchema.safeParse(req.params['resourceId']);
      if (!parsedId.success) throw AppError.badRequest('resourceId must be a valid UUID.');
      const resourceId = parsedId.data;
      const principal = req.authPrincipal!;
      const includeSimulated = parseIncludeSimulated(req.query['includeSimulated']);
      const hasSimRead = principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ);

      const meta = await deps.resourcesRepo.getResourceScopeMeta(resourceId);
      if (!meta || (meta.isSimulated && !(includeSimulated && hasSimRead))) {
        throw AppError.notFound('Resource not found.');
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

      const detail = await deps.resourcesRepo.getResourceById({
        resourceId,
        includeSimulated: includeSimulated && hasSimRead
      });
      if (!detail) throw AppError.notFound('Resource not found.');
      res.status(200).json(detail);
    }
  );

  // PATCH /api/v1/resources/:resourceId
  router.patch(
    '/:resourceId',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.RESOURCES_MANAGE_REGION],
      resolveTargetRegionId: async (req) => {
        const parsedId = UuidSchema.safeParse(req.params['resourceId']);
        if (!parsedId.success) throw AppError.badRequest('resourceId must be a valid UUID.');
        const meta = await deps.resourcesRepo.getResourceScopeMeta(parsedId.data);
        return meta?.regionId ?? null;
      }
    }),
    async (req, res) => {
      const resourceId = UuidSchema.parse(req.params['resourceId']);
      const data = ResourcePatchRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      const updated = await deps.resourcesRepo.patchResource({
        resourceId,
        expectedVersion: data.version,
        currentStatus: data.currentStatus,
        reason: data.reason,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });
      res.status(200).json(updated);
    }
  );

  return router;
}

export function createTeamsRouter(deps: ResourcesRouterDeps): Router {
  const router = Router();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  // GET /api/v1/teams
  router.get(
    '/',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.RESOURCES_MANAGE_REGION]
    }),
    async (req, res) => {
      const principal = req.authPrincipal!;
      const includeSimulated = parseIncludeSimulated(req.query['includeSimulated']);
      if (includeSimulated && !principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ)) {
        throw AppError.forbidden('Simulation read permission required.');
      }
      const { cursor, limit } = parsePagination(req.query as Record<string, unknown>);
      const result = await deps.resourcesRepo.listTeams({
        regionIds: principal.regionIds,
        includeSimulated,
        cursor,
        limit
      });
      res.status(200).json({
        items: result.items,
        pagination: { nextCursor: result.nextCursor, hasMore: result.hasMore }
      });
    }
  );

  // POST /api/v1/teams
  router.post(
    '/',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.RESOURCES_MANAGE_REGION],
      resolveTargetRegionId: (req) =>
        typeof (req.body as Record<string, unknown> | undefined)?.['regionId'] === 'string'
          ? ((req.body as Record<string, unknown>)['regionId'] as string)
          : null
    }),
    async (req, res) => {
      const data = TeamCreateRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      if (data.isSimulated && !principal.permissions.includes(PERMISSION_CODES.SIMULATION_CREATE)) {
        throw AppError.forbidden(
          'simulation:create permission is required to create simulated response teams.',
          STANDARD_ERROR_CODES.SIMULATION_CREATION_DENIED
        );
      }
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const created = await deps.resourcesRepo.createTeam({
        regionId: data.regionId,
        resourceId: data.resourceId,
        teamName: data.teamName,
        teamLeadUserId: data.teamLeadUserId,
        memberUserIds: data.memberUserIds,
        isSimulated: data.isSimulated,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });
      res.status(201).json(created);
    }
  );

  // GET /api/v1/teams/:teamId (OA-08 + DEF-02)
  router.get(
    '/:teamId',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.RESOURCES_MANAGE_REGION]
    }),
    async (req, res) => {
      const parsedId = UuidSchema.safeParse(req.params['teamId']);
      if (!parsedId.success) throw AppError.badRequest('teamId must be a valid UUID.');
      const teamId = parsedId.data;
      const principal = req.authPrincipal!;
      const includeSimulated = parseIncludeSimulated(req.query['includeSimulated']);
      const hasSimRead = principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ);

      const meta = await deps.resourcesRepo.getTeamScopeMeta(teamId);
      if (!meta || (meta.isSimulated && !(includeSimulated && hasSimRead))) {
        throw AppError.notFound('Team not found.');
      }
      if (!principal.regionIds.includes(meta.regionId)) {
        throw AppError.forbidden(
          'Requested team falls outside caller assigned region(s).',
          STANDARD_ERROR_CODES.FORBIDDEN_REGION
        );
      }
      if (includeSimulated && !hasSimRead) {
        throw AppError.forbidden('Simulation read permission required.');
      }

      const detail = await deps.resourcesRepo.getTeamById({
        teamId,
        includeSimulated: includeSimulated && hasSimRead
      });
      if (!detail) throw AppError.notFound('Team not found.');
      res.status(200).json(detail);
    }
  );

  return router;
}

export function createInventoryRouter(deps: ResourcesRouterDeps): Router {
  const router = Router();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  // GET /api/v1/inventory
  router.get(
    '/',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.INVENTORY_MOVE_REGION]
    }),
    async (req, res) => {
      const principal = req.authPrincipal!;
      const includeSimulated = parseIncludeSimulated(req.query['includeSimulated']);
      if (includeSimulated && !principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ)) {
        throw AppError.forbidden('Simulation read permission required.');
      }
      const { cursor, limit } = parsePagination(req.query as Record<string, unknown>);
      const result = await deps.resourcesRepo.listInventoryItems({
        regionIds: principal.regionIds,
        includeSimulated,
        cursor,
        limit
      });
      res.status(200).json({
        items: result.items,
        pagination: { nextCursor: result.nextCursor, hasMore: result.hasMore }
      });
    }
  );

  // POST /api/v1/inventory/items
  router.post(
    '/items',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.INVENTORY_MOVE_REGION],
      resolveTargetRegionId: (req) =>
        typeof (req.body as Record<string, unknown> | undefined)?.['regionId'] === 'string'
          ? ((req.body as Record<string, unknown>)['regionId'] as string)
          : null
    }),
    async (req, res) => {
      const data = InventoryItemCreateRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      if (data.isSimulated && !principal.permissions.includes(PERMISSION_CODES.SIMULATION_CREATE)) {
        throw AppError.forbidden(
          'simulation:create permission is required to register simulated inventory items.',
          STANDARD_ERROR_CODES.SIMULATION_CREATION_DENIED
        );
      }
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const created = await deps.resourcesRepo.createInventoryItem({
        regionId: data.regionId,
        categoryId: data.categoryId,
        itemName: data.itemName,
        unit: data.unit,
        initialQuantityOnHand: data.initialQuantityOnHand,
        isSimulated: data.isSimulated,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });
      res.status(201).json(created);
    }
  );

  // GET /api/v1/inventory/items/:itemId (OA-08 + DEF-02)
  router.get(
    '/items/:itemId',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.INVENTORY_MOVE_REGION]
    }),
    async (req, res) => {
      const parsedId = UuidSchema.safeParse(req.params['itemId']);
      if (!parsedId.success) throw AppError.badRequest('itemId must be a valid UUID.');
      const itemId = parsedId.data;
      const principal = req.authPrincipal!;
      const includeSimulated = parseIncludeSimulated(req.query['includeSimulated']);
      const hasSimRead = principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ);

      const meta = await deps.resourcesRepo.getInventoryItemScopeMeta(itemId);
      if (!meta || (meta.isSimulated && !(includeSimulated && hasSimRead))) {
        throw AppError.notFound('Inventory item not found.');
      }
      if (!principal.regionIds.includes(meta.regionId)) {
        throw AppError.forbidden(
          'Requested inventory item falls outside caller assigned region(s).',
          STANDARD_ERROR_CODES.FORBIDDEN_REGION
        );
      }
      if (includeSimulated && !hasSimRead) {
        throw AppError.forbidden('Simulation read permission required.');
      }

      const detail = await deps.resourcesRepo.getInventoryItemById({
        itemId,
        includeSimulated: includeSimulated && hasSimRead
      });
      if (!detail) throw AppError.notFound('Inventory item not found.');
      res.status(200).json(detail);
    }
  );

  // POST /api/v1/inventory/movements (OA-07 + DB-F05 scoped idempotency)
  router.post(
    '/movements',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.INVENTORY_MOVE_REGION],
      resolveTargetRegionId: async (req) => {
        const rawItemId = (req.body as Record<string, unknown> | undefined)?.['inventoryItemId'];
        if (typeof rawItemId !== 'string' || !UuidSchema.safeParse(rawItemId).success) {
          return null;
        }
        const meta = await deps.resourcesRepo.getInventoryItemScopeMeta(rawItemId);
        return meta?.regionId ?? null;
      }
    }),
    async (req, res) => {
      const idempotencyKey = req.header('Idempotency-Key')?.trim() ?? '';
      if (!idempotencyKey) {
        throw AppError.badRequest('Idempotency-Key header is required.', STANDARD_ERROR_CODES.BAD_REQUEST);
      }

      const data = InventoryMovementRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const meta = await deps.resourcesRepo.getInventoryItemScopeMeta(data.inventoryItemId);
      if (!meta) {
        throw AppError.notFound('Inventory item not found.');
      }
      if (!principal.regionIds.includes(meta.regionId)) {
        throw AppError.forbidden(
          'Inventory item falls outside caller assigned region(s).',
          STANDARD_ERROR_CODES.FORBIDDEN_REGION
        );
      }

      const endpointKey = 'POST:/api/v1/inventory/movements';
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
          const responseBody = await deps.resourcesRepo.recordInventoryMovement({
            movement: data,
            idempotencyKey: idempotencyKey.toLowerCase(),
            endpointKey,
            actorScope,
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
    }
  );

  return router;
}
