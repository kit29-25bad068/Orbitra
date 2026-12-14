import { Router } from 'express';
import { z } from 'zod';
import {
  AdminCitizenRecoveryIssueRequestSchema,
  AdminCitizenRecoveryIssueResponseSchema,
  AdminUserCreateRequestSchema,
  AdminUserCreateResponseSchema,
  AdminUserPatchRequestSchema,
  PERMISSION_CODES,
  PrimaryRoleSchema,
  RegionAssignmentCreateRequestSchema,
  SimulationPurgeRequestSchema,
  SystemConfigPatchRequestSchema
} from '@orbitra/shared';
import { AppError } from '../lib/errors.js';
import type { RequestWithCorrelation } from '../middleware/correlationId.js';
import {
  executeWithIdempotency,
  requireIdempotencyHeaders,
  type AdminGovernanceRepository,
  type AuditOutboxRepository,
  type IdempotencyRepository
} from '../modules/audit/index.js';
import {
  authorize,
  generateOpaqueToken256,
  sha256Hex,
  type AdminUsersRepository,
  type SessionRepository
} from '../modules/auth/index.js';
import type { CitizenRepository } from '../modules/citizens/index.js';
import type { RegionAssignmentsRepository } from '../modules/regions/index.js';

const UuidSchema = z.string().uuid();

export interface Phase9RoutesDeps {
  governanceRepo: AdminGovernanceRepository;
  adminUsersRepo: AdminUsersRepository;
  regionAssignmentsRepo: RegionAssignmentsRepository;
  citizensRepo?: CitizenRepository;
  idempotencyRepo: IdempotencyRepository;
  idempotencyTtlHours: number;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  auditRepo: AuditOutboxRepository;
}

export function createAnalyticsRouter(deps: Phase9RoutesDeps): Router {
  const router = Router();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    auditRepo: deps.auditRepo
  };

  // GET /api/v1/analytics/overview (COORDINATOR regional analytics:read_region OR ADMINISTRATOR platform analytics:read_platform)
  // Opt-in ?includeSimulated=true gated strictly on simulation:read (Option B RBAC)
  router.get(
    '/overview',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR', 'ADMINISTRATOR'],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const principal = req.authPrincipal!;
      const isPlatform = principal.permissions.includes(PERMISSION_CODES.ANALYTICS_READ_PLATFORM);
      const isRegional = principal.permissions.includes(PERMISSION_CODES.ANALYTICS_READ_REGION);

      if (principal.role === 'ADMINISTRATOR' && !isPlatform) {
        throw AppError.forbidden('analytics:read_platform permission required.');
      }
      if (principal.role === 'COORDINATOR' && !isRegional && !isPlatform) {
        throw AppError.forbidden('analytics:read_region permission required.');
      }

      const rawIncludeSim = req.query['includeSimulated'];
      const hasSimRead = principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ);
      let includeSimulated = false;
      if (rawIncludeSim === 'true') {
        if (!hasSimRead) {
          throw AppError.forbidden(
            'simulation:read permission is required to include simulated records in analytics.'
          );
        }
        includeSimulated = true;
      } else if (rawIncludeSim !== undefined && rawIncludeSim !== '' && rawIncludeSim !== 'false') {
        throw AppError.badRequest('includeSimulated must be true or false.');
      }

      const result = await deps.governanceRepo.queryRegionalAnalytics({
        allowedRegionIds: [...principal.regionIds],
        allowGlobal: isPlatform && principal.role === 'ADMINISTRATOR',
        includeSimulated,
        simulationReadAuthorized: hasSimRead
      });

      res.status(200).json(result);
    }
  );

  return router;
}

export function createAdminRouter(deps: Phase9RoutesDeps): Router {
  const router = Router();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    auditRepo: deps.auditRepo
  };

  // 1. GET /api/v1/admin/users
  router.get(
    '/users',
    authorize(guardDeps, {
      allowedRoles: ['ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ADMIN_USERS_MANAGE],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const roleFilterRaw = req.query['role'];
      const roleFilter =
        typeof roleFilterRaw === 'string' && roleFilterRaw
          ? PrimaryRoleSchema.parse(roleFilterRaw)
          : undefined;
      const items = await deps.adminUsersRepo.listUsers({ role: roleFilter });
      res.status(200).json({ items });
    }
  );

  // 2. POST /api/v1/admin/users (OA-02: never creates a session or sets cookies)
  router.post(
    '/users',
    authorize(guardDeps, {
      allowedRoles: ['ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ADMIN_USERS_MANAGE],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const data = AdminUserCreateRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const created = await deps.adminUsersRepo.createUserNoSession({
        data,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });
      res.status(201).json(AdminUserCreateResponseSchema.parse(created));
    }
  );

  // 3. PATCH /api/v1/admin/users/:userId
  router.patch(
    '/users/:userId',
    authorize(guardDeps, {
      allowedRoles: ['ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ADMIN_USERS_MANAGE],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const parsedId = UuidSchema.safeParse(req.params['userId']);
      if (!parsedId.success) throw AppError.badRequest('userId must be a valid UUID.');
      const patch = AdminUserPatchRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const updated = await deps.adminUsersRepo.patchUser({
        userId: parsedId.data,
        patch,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });
      res.status(200).json(updated);
    }
  );

  // 4. GET /api/v1/admin/regions/assignments
  router.get(
    '/regions/assignments',
    authorize(guardDeps, {
      allowedRoles: ['ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ADMIN_REGIONS_MANAGE],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const userId =
        typeof req.query['userId'] === 'string' && req.query['userId']
          ? UuidSchema.parse(req.query['userId'])
          : undefined;
      const regionId =
        typeof req.query['regionId'] === 'string' && req.query['regionId']
          ? UuidSchema.parse(req.query['regionId'])
          : undefined;
      const items = await deps.regionAssignmentsRepo.listAssignments({
        ...(userId ? { userId } : {}),
        ...(regionId ? { regionId } : {}),
        includeRevoked: req.query['includeRevoked'] === 'true'
      });
      res.status(200).json({ items });
    }
  );

  // 5. POST /api/v1/admin/regions/assignments
  router.post(
    '/regions/assignments',
    authorize(guardDeps, {
      allowedRoles: ['ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ADMIN_REGIONS_MANAGE],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const data = RegionAssignmentCreateRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const created = await deps.regionAssignmentsRepo.createAssignment({
        data,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });
      res.status(201).json(created);
    }
  );

  // 6. DELETE /api/v1/admin/regions/assignments/:assignmentId
  router.delete(
    '/regions/assignments/:assignmentId',
    authorize(guardDeps, {
      allowedRoles: ['ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ADMIN_REGIONS_MANAGE],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const parsedId = UuidSchema.safeParse(req.params['assignmentId']);
      if (!parsedId.success) throw AppError.badRequest('assignmentId must be a valid UUID.');
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const revoked = await deps.regionAssignmentsRepo.revokeAssignment({
        assignmentId: parsedId.data,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });
      if (!revoked) throw AppError.notFound('Region assignment not found.');
      res.status(200).json(revoked);
    }
  );

  // 7. GET /api/v1/admin/audit-logs (COORDINATOR regional OR ADMINISTRATOR global, admin:audit_read)
  router.get(
    '/audit-logs',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR', 'ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ADMIN_AUDIT_READ],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const principal = req.authPrincipal!;
      const regionId =
        typeof req.query['regionId'] === 'string' && req.query['regionId']
          ? UuidSchema.parse(req.query['regionId'])
          : undefined;
      if (
        regionId &&
        principal.role !== 'ADMINISTRATOR' &&
        !principal.regionIds.includes(regionId)
      ) {
        throw AppError.forbidden('Requested regionId is outside coordinator assigned scope.');
      }
      const actionCode =
        typeof req.query['actionCode'] === 'string' && req.query['actionCode']
          ? req.query['actionCode'].slice(0, 80)
          : undefined;
      const limit = z.coerce.number().int().min(1).max(200).default(50).parse(req.query['limit']);
      const items = await deps.governanceRepo.queryAuditLogs({
        allowedRegionIds: [...principal.regionIds],
        allowGlobal: principal.role === 'ADMINISTRATOR',
        regionId,
        actionCode,
        limit
      });
      res.status(200).json({ items });
    }
  );

  // 8. GET /api/v1/admin/jobs/dlq (ADMINISTRATOR only, admin:system_manage, redacted errors)
  router.get(
    '/jobs/dlq',
    authorize(guardDeps, {
      allowedRoles: ['ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ADMIN_SYSTEM_MANAGE],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const status =
        typeof req.query['status'] === 'string' && req.query['status']
          ? z.enum(['QUEUED', 'CLAIMED', 'COMPLETED', 'FAILED', 'DEAD_LETTER']).parse(req.query['status'])
          : undefined;
      const limit = z.coerce.number().int().min(1).max(200).default(50).parse(req.query['limit']);
      const items = await deps.governanceRepo.listDlqJobs({ status, limit });
      res.status(200).json({ items });
    }
  );

  // 9. POST /api/v1/admin/simulated-data/purge (OA-09 dryRun vs confirmationPhrase="PURGE SIMULATED DATA" + Idempotency-Key + CSRF)
  router.post(
    '/simulated-data/purge',
    authorize(guardDeps, {
      allowedRoles: ['ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ADMIN_SYSTEM_MANAGE],
      allowGlobalAdmin: true
    }),
    requireIdempotencyHeaders(),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const data = SimulationPurgeRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const idempotencyKey = req.header('Idempotency-Key')!;

      const idemResult = await executeWithIdempotency({
        repo: deps.idempotencyRepo,
        idempotencyKey,
        endpointKey: 'POST:/api/v1/admin/simulated-data/purge',
        actorScope: `STAFF_USER:${principal.userId}`,
        isSimulated: false,
        body: req.body,
        ttlHours: deps.idempotencyTtlHours,
        execute: async () => ({
          status: 200,
          body: (await deps.governanceRepo.executeSimulatedPurge({
            dryRun: data.dryRun,
            regionId: data.regionId ?? null,
            actorUserId: principal.userId,
            actorRole: principal.role,
            correlationId
          })) as unknown as Record<string, unknown>
        })
      });

      res.status(idemResult.httpStatus).json(idemResult.body);
    }
  );

  // 10. GET & PATCH /api/v1/admin/config (keeps AI_ENABLED=false, SMS_ENABLED=false, EXTERNAL_ALERT_AUTO_PUBLISH=false)
  router.get(
    '/config',
    authorize(guardDeps, {
      allowedRoles: ['ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ADMIN_SYSTEM_MANAGE],
      allowGlobalAdmin: true
    }),
    async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const cfg = await deps.governanceRepo.getSystemConfig();
      res.status(200).json(cfg);
    }
  );

  router.patch(
    '/config',
    authorize(guardDeps, {
      allowedRoles: ['ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ADMIN_SYSTEM_MANAGE],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const patch = SystemConfigPatchRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const updated = await deps.governanceRepo.updateSystemConfig({
        patch,
        actorUserId: principal.userId,
        actorRole: principal.role,
        correlationId
      });
      res.status(200).json(updated);
    }
  );

  // 11. Admin-Assisted Citizen Account Recovery (GET requests + POST issue single-use recovery token)
  router.get(
    '/citizens/recovery-requests',
    authorize(guardDeps, {
      allowedRoles: ['ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ADMIN_USERS_MANAGE],
      allowGlobalAdmin: true
    }),
    async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!deps.citizensRepo) {
        res.status(200).json({ items: [] });
        return;
      }
      const items = await deps.citizensRepo.listAdminCitizenRecoveryRequests();
      res.status(200).json({ items });
    }
  );

  router.post(
    '/citizens/:userId/recovery-token',
    authorize(guardDeps, {
      allowedRoles: ['ADMINISTRATOR'],
      requiredPermissions: [PERMISSION_CODES.ADMIN_USERS_MANAGE],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!deps.citizensRepo) {
        throw AppError.notFound('Citizen recovery service unavailable.');
      }
      const parsedId = UuidSchema.safeParse(req.params['userId']);
      if (!parsedId.success) throw AppError.badRequest('userId must be a valid UUID.');

      const data = AdminCitizenRecoveryIssueRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      const rawToken = generateOpaqueToken256();
      const tokenHash = sha256Hex(rawToken);
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

      const issued = await deps.citizensRepo.issueAdminCitizenRecoveryToken({
        targetUserId: parsedId.data,
        adminUserId: principal.userId,
        adminRole: principal.role,
        verificationMethod: data.verificationMethod,
        verificationNotes: data.verificationNotes,
        requirePasswordChangeOnNextLogin: data.requirePasswordChangeOnNextLogin,
        tokenHash,
        expiresAt,
        correlationId
      });
      if (!issued) {
        throw AppError.notFound('Citizen account not found.');
      }

      res.status(201).json(
        AdminCitizenRecoveryIssueResponseSchema.parse({
          userId: issued.userId,
          recoveryToken: rawToken,
          expiresAt: issued.expiresAt,
          mustChangePassword: issued.mustChangePassword
        })
      );
    }
  );

  return router;
}
