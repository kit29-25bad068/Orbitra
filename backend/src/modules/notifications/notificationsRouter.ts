import { Router } from 'express';
import { z } from 'zod';
import {
  NotificationDetailResponseSchema,
  NotificationReadResponseSchema,
  PERMISSION_CODES
} from '@orbitra/shared';
import { AppError } from '../../lib/errors.js';
import type { AuditOutboxRepository } from '../audit/index.js';
import { authorize, type SessionRepository } from '../auth/index.js';
import type { NotificationsRepository } from './notificationsRepoTypes.js';

const UuidSchema = z.string().uuid();

export interface NotificationsRouterDeps {
  notificationsRepo: NotificationsRepository;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  auditRepo?: AuditOutboxRepository;
}

export function createNotificationsRouter(deps: NotificationsRouterDeps): Router {
  const router = Router();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  router.get(
    '/',
    authorize(guardDeps, {
      allowedRoles: ['VOLUNTEER', 'COORDINATOR', 'FIELD_RESPONDER', 'ADMINISTRATOR'],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const principal = req.authPrincipal!;
      const rawIncludeSim = req.query['includeSimulated'];
      let includeSimulated = false;
      if (rawIncludeSim === 'true') {
        if (!principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ)) {
          throw AppError.forbidden('simulation:read permission is required to view simulated notifications.');
        }
        includeSimulated = true;
      } else if (rawIncludeSim !== undefined && rawIncludeSim !== '' && rawIncludeSim !== 'false') {
        throw AppError.badRequest('includeSimulated must be true or false.');
      }

      const unreadOnly = req.query['unreadOnly'] === 'true';
      const limitParsed = z.coerce
        .number()
        .int()
        .min(1)
        .max(100)
        .default(30)
        .safeParse(req.query['limit']);
      if (!limitParsed.success) {
        throw AppError.badRequest('limit must be between 1 and 100.');
      }

      const result = await deps.notificationsRepo.listNotificationsForActor({
        userId: principal.userId,
        allowedRegionIds: [...principal.regionIds],
        allowGlobal: principal.role === 'ADMINISTRATOR',
        includeSimulated,
        unreadOnly,
        limit: limitParsed.data
      });
      res.status(200).json(result);
    }
  );

  router.post(
    '/:notificationId/read',
    authorize(guardDeps, {
      allowedRoles: ['VOLUNTEER', 'COORDINATOR', 'FIELD_RESPONDER', 'ADMINISTRATOR'],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const parsedId = UuidSchema.safeParse(req.params['notificationId']);
      if (!parsedId.success) {
        throw AppError.badRequest('notificationId must be a valid UUID.');
      }
      const principal = req.authPrincipal!;
      const updated = await deps.notificationsRepo.markNotificationRead({
        notificationId: parsedId.data,
        userId: principal.userId,
        allowedRegionIds: [...principal.regionIds],
        allowGlobal: principal.role === 'ADMINISTRATOR'
      });
      if (!updated) {
        throw AppError.notFound('Notification not found or outside authorized scope.');
      }
      res.status(200).json(NotificationReadResponseSchema.parse(updated));
    }
  );

  router.get(
    '/:notificationId/detail',
    authorize(guardDeps, {
      allowedRoles: ['VOLUNTEER', 'COORDINATOR', 'FIELD_RESPONDER', 'ADMINISTRATOR'],
      allowGlobalAdmin: true
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const parsedId = UuidSchema.safeParse(req.params['notificationId']);
      if (!parsedId.success) {
        throw AppError.badRequest('notificationId must be a valid UUID.');
      }
      const principal = req.authPrincipal!;
      const rawIncludeSim = req.query['includeSimulated'];
      let includeSimulated = false;
      if (rawIncludeSim === 'true') {
        if (!principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ)) {
          throw AppError.forbidden(
            'simulation:read permission is required to view simulated notifications.'
          );
        }
        includeSimulated = true;
      } else if (
        rawIncludeSim !== undefined &&
        rawIncludeSim !== '' &&
        rawIncludeSim !== 'false'
      ) {
        throw AppError.badRequest('includeSimulated must be true or false.');
      }

      const result = await deps.notificationsRepo.getNotificationDetailForActor({
        notificationId: parsedId.data,
        userId: principal.userId,
        role: principal.role,
        permissions: [...principal.permissions],
        allowedRegionIds: [...principal.regionIds],
        allowGlobal: principal.role === 'ADMINISTRATOR',
        volunteerVerificationStatus: principal.volunteerVerificationStatus ?? null,
        includeSimulated
      });
      if (result.status === 'FORBIDDEN_SIMULATION') {
        throw AppError.forbidden(
          'simulation:read permission is required to view simulated notifications.'
        );
      }
      if (result.status === 'NOT_FOUND') {
        throw AppError.notFound('Notification not found or outside authorized scope.');
      }

      res.status(200).json(NotificationDetailResponseSchema.parse(result.detail));
    }
  );

  return router;
}
