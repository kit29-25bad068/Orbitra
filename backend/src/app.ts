import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import type { AppConfig } from './config/env.js';
import { createLogger } from './lib/logger.js';
import { correlationIdMiddleware } from './middleware/correlationId.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createStrictJsonParser } from './middleware/payloadLimit.js';
import { createRequestLoggerMiddleware } from './middleware/requestLogger.js';
import {
  type AdminGovernanceRepository,
  type AuditOutboxRepository,
  type IdempotencyRepository
} from './modules/audit/index.js';
import {
  createCoordinatorAlertsRouter,
  createPublicAndLifecycleAlertsRouter,
  createTranslationsRouter,
  type AlertsRepository
} from './modules/alerts/index.js';
import {
  createAuthRouter,
  createCoordinatorVolunteerVerifyRouter,
  createVolunteersRouter,
  type AdminUsersRepository,
  type AuthRepository,
  type SessionRepository
} from './modules/auth/index.js';
import { createCitizensRouter, type CitizenRepository } from './modules/citizens/index.js';
import {
  createCoordinatorDistressRouter,
  createPublicDistressRouter,
  type AdaptiveDualKeyRateLimiter,
  type DistressRepository
} from './modules/distress/index.js';
import { createHealthRouter, type ReadinessProbeDeps } from './modules/health/index.js';
import { createIncidentsRouter, type IncidentsRepository } from './modules/incidents/index.js';
import {
  createEventsRouter,
  createNotificationsRouter,
  type NotificationsRepository,
  type SseEventBus
} from './modules/notifications/index.js';
import {
  createAssignmentsRouter,
  type AssignmentsRepository
} from './modules/assignments/index.js';
import {
  createInventoryRouter,
  createResourcesRouter,
  createTeamsRouter,
  type ResourcesRepository
} from './modules/resources/index.js';
import {
  createAudioClipsRouter,
  createPreparednessRouter,
  createSheltersRouter,
  type PreparednessRepository
} from './modules/preparedness/index.js';
import {
  createRegionsRouter,
  type RegionAssignmentsRepository,
  type RegionsRepository
} from './modules/regions/index.js';
import { createAdminRouter, createAnalyticsRouter } from './routes/adminRouter.js';

export interface Phase3RouteDeps {
  authRepo: AuthRepository;
  sessionRepo: SessionRepository;
  regionsRepo: RegionsRepository;
  sessionSecret: string;
  auditRepo?: AuditOutboxRepository;
  onPasswordResetTokenIssued?: (userId: string, resetToken: string) => void;
}

export interface Phase4RouteDeps {
  preparednessRepo: PreparednessRepository;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  auditRepo?: AuditOutboxRepository;
}

export interface Phase5RouteDeps {
  alertsRepo: AlertsRepository;
  eventBus: SseEventBus;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  auditRepo?: AuditOutboxRepository;
}

export interface Phase6RouteDeps {
  distressRepo: DistressRepository;
  incidentsRepo: IncidentsRepository;
  idempotencyRepo: IdempotencyRepository;
  eventBus: SseEventBus;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  guestTokenHmacKey: string;
  auditRepo?: AuditOutboxRepository;
  rateLimiter?: AdaptiveDualKeyRateLimiter;
}

export interface Phase7RouteDeps {
  resourcesRepo: ResourcesRepository;
  assignmentsRepo: AssignmentsRepository;
  idempotencyRepo: IdempotencyRepository;
  eventBus: SseEventBus;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  auditRepo?: AuditOutboxRepository;
  resolveIncidentRegionId?: (incidentId: string) => Promise<string | null>;
}

export interface Phase9RouteDeps {
  notificationsRepo: NotificationsRepository;
  governanceRepo: AdminGovernanceRepository;
  adminUsersRepo: AdminUsersRepository;
  regionAssignmentsRepo: RegionAssignmentsRepository;
  citizensRepo?: CitizenRepository;
  idempotencyRepo: IdempotencyRepository;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  auditRepo: AuditOutboxRepository;
}

export interface CreateAppOptions {
  config: AppConfig;
  logger?: Logger;
  readinessDeps: ReadinessProbeDeps;
  citizensRepo?: CitizenRepository;
  phase3Deps?: Phase3RouteDeps;
  phase4Deps?: Phase4RouteDeps;
  phase5Deps?: Phase5RouteDeps;
  phase6Deps?: Phase6RouteDeps;
  phase7Deps?: Phase7RouteDeps;
  phase9Deps?: Phase9RouteDeps;
}

export function resolveTrustProxySetting(
  config: Pick<AppConfig, 'NODE_ENV' | 'TRUST_PROXY_HOPS' | 'TRUST_PROXY_CIDRS'>
): number | string[] {
  if (config.TRUST_PROXY_CIDRS && config.TRUST_PROXY_CIDRS.trim().length > 0) {
    const cidrs = config.TRUST_PROXY_CIDRS.split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (cidrs.length > 0) {
      return cidrs;
    }
  }
  if (config.TRUST_PROXY_HOPS !== undefined) {
    return config.TRUST_PROXY_HOPS;
  }
  return config.NODE_ENV === 'production' || config.NODE_ENV === 'staging' ? 1 : 0;
}

export function createApp(opts: CreateAppOptions): Express {
  const logger = opts.logger ?? createLogger({ level: opts.config.LOG_LEVEL });
  const app = express();
  app.set('trust proxy', resolveTrustProxySetting(opts.config));

  const allowedOrigins = new Set<string>([opts.config.APP_ORIGIN]);
  if (opts.config.ALLOWED_ORIGINS) {
    for (const raw of opts.config.ALLOWED_ORIGINS.split(',')) {
      const trimmed = raw.trim();
      if (trimmed) {
        allowedOrigins.add(trimmed);
      }
    }
  }
  if (opts.config.NODE_ENV === 'development') {
    for (const port of [5173, 5174, 5175, 5176, 5177]) {
      allowedOrigins.add(`http://localhost:${port}`);
    }
  }

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
      allowedHeaders: [
        'Content-Type',
        'X-CSRF-Token',
        'X-Correlation-Id',
        'Idempotency-Key',
        'X-Idempotency-Seal-Key',
        'X-Reference-Code',
        'Authorization',
        'X-Client-Device-Token',
        'Last-Event-ID'
      ]
    })
  );
  app.use(cookieParser());
  app.use(correlationIdMiddleware);
  app.use(createRequestLoggerMiddleware(logger));
  app.use(createStrictJsonParser(opts.config.JSON_BODY_LIMIT_BYTES));

  // Phase 2 Foundation Routes (/api/v1/health/live & /api/v1/health/ready)
  app.use('/api/v1/health', createHealthRouter(opts.readinessDeps));

  // Phase 3 Routes (/api/v1/auth, /api/v1/volunteers, /api/v1/coordinator/volunteers, /api/v1/regions)
  if (opts.phase3Deps) {
    const cookieSecure = opts.config.COOKIE_SECURE ?? (opts.config.NODE_ENV === 'production');
    const {
      authRepo,
      sessionRepo,
      regionsRepo,
      sessionSecret,
      auditRepo,
      onPasswordResetTokenIssued
    } = opts.phase3Deps;

    app.use(
      '/api/v1/auth',
      createAuthRouter({
        authRepo,
        sessionRepo,
        sessionSecret,
        cookieSecure,
        ...(auditRepo ? { auditRepo } : {}),
        ...(onPasswordResetTokenIssued ? { onPasswordResetTokenIssued } : {})
      })
    );
    app.use(
      '/api/v1/volunteers',
      createVolunteersRouter({
        authRepo,
        sessionRepo,
        sessionSecret,
        ...(auditRepo ? { auditRepo } : {})
      })
    );
    app.use(
      '/api/v1/coordinator/volunteers',
      createCoordinatorVolunteerVerifyRouter({
        authRepo,
        sessionRepo,
        sessionSecret,
        ...(auditRepo ? { auditRepo } : {})
      })
    );
    app.use(
      '/api/v1/regions',
      createRegionsRouter({
        regionsRepo,
        sessionRepo,
        sessionSecret,
        ...(auditRepo ? { auditRepo } : {})
      })
    );
    if (opts.citizensRepo) {
      app.use(
        '/api/v1/citizens',
        createCitizensRouter({
          citizensRepo: opts.citizensRepo,
          authRepo,
          sessionRepo,
          sessionSecret,
          cookieSecure,
          ...(auditRepo ? { auditRepo } : {})
        })
      );
    }
  }

  // Phase 4 Routes (/api/v1/preparedness, /api/v1/audio-clips, /api/v1/shelters)
  if (opts.phase4Deps) {
    const { preparednessRepo, sessionRepo, sessionSecret, auditRepo } = opts.phase4Deps;
    app.use(
      '/api/v1/preparedness',
      createPreparednessRouter({
        preparednessRepo,
        sessionRepo,
        sessionSecret,
        ...(auditRepo ? { auditRepo } : {})
      })
    );
    app.use('/api/v1/audio-clips', createAudioClipsRouter({ preparednessRepo }));
    app.use(
      '/api/v1/shelters',
      createSheltersRouter({
        preparednessRepo,
        sessionRepo,
        sessionSecret,
        ...(auditRepo ? { auditRepo } : {})
      })
    );
  }

  // Phase 5 Routes (/api/v1/alerts, /api/v1/coordinator/alerts, /api/v1/translations, /api/v1/events)
  if (opts.phase5Deps) {
    const { alertsRepo, eventBus, sessionRepo, sessionSecret, auditRepo } = opts.phase5Deps;
    const alertDeps = {
      alertsRepo,
      sessionRepo,
      sessionSecret,
      ...(auditRepo ? { auditRepo } : {}),
      onAlertBroadcast: (ev: {
        eventType: 'ALERT_PUBLISHED' | 'ALERT_WITHDRAWN' | 'ALERT_SUPERSEDED';
        regionId: string;
        isSimulated: boolean;
        alertId: string;
        newStatus: 'PUBLISHED' | 'WITHDRAWN' | 'SUPERSEDED';
        summaryText: string;
      }) => {
        eventBus.publish({
          eventType: ev.eventType,
          regionId: ev.regionId,
          isSimulated: ev.isSimulated,
          entityType: 'ALERT',
          entityId: ev.alertId,
          newStatus: ev.newStatus,
          summaryText: ev.summaryText
        });
      }
    };
    app.use('/api/v1/alerts', createPublicAndLifecycleAlertsRouter(alertDeps));
    app.use('/api/v1/coordinator/alerts', createCoordinatorAlertsRouter(alertDeps));
    app.use('/api/v1/translations', createTranslationsRouter(alertDeps));
  }

  // Phase 6 Routes (/api/v1/distress-requests, /api/v1/coordinator/distress-requests, /api/v1/incidents)
  if (opts.phase6Deps) {
    const {
      distressRepo,
      incidentsRepo,
      idempotencyRepo,
      eventBus,
      sessionRepo,
      sessionSecret,
      guestTokenHmacKey,
      auditRepo,
      rateLimiter
    } = opts.phase6Deps;
    const distressDeps = {
      distressRepo,
      idempotencyRepo,
      sessionRepo,
      sessionSecret,
      guestTokenHmacKey,
      idempotencyTtlHours: opts.config.IDEMPOTENCY_TTL_HOURS,
      ...(auditRepo ? { auditRepo } : {}),
      ...(rateLimiter ? { rateLimiter } : {}),
      ...(opts.citizensRepo
        ? {
            resolveCitizenProfileSnapshot: (input: {
              userId: string;
              savedLocationId?: string | null | undefined;
            }) => opts.citizensRepo!.buildConsentedDistressSnapshot(input)
          }
        : {}),
      onDistressEvent: (ev: {
        eventType: string;
        regionId: string;
        isSimulated: boolean;
        distressRequestId: string;
        newStatus: string;
        summaryText: string;
      }) => {
        eventBus.publish({
          eventType: ev.eventType,
          regionId: ev.regionId,
          isSimulated: ev.isSimulated,
          entityType: 'DISTRESS_REQUEST',
          entityId: ev.distressRequestId,
          newStatus: ev.newStatus,
          summaryText: ev.summaryText
        });
        if (opts.phase9Deps?.notificationsRepo) {
          void opts.phase9Deps.notificationsRepo
            .createNotificationWithDeliveryLog({
              regionId: ev.regionId,
              recipientUserId: null,
              distressRequestId: ev.distressRequestId,
              alertId: null,
              channel: 'IN_APP',
              eventType: ev.eventType,
              isSimulated: ev.isSimulated,
              payload: { newStatus: ev.newStatus, summaryText: ev.summaryText },
              deliveryStatus: 'DELIVERED',
              providerResponseCode: 'IN_APP_STORED'
            })
            .catch(() => undefined);
          if (!opts.config.SMS_ENABLED) {
            void opts.phase9Deps.notificationsRepo
              .createNotificationWithDeliveryLog({
                regionId: ev.regionId,
                recipientUserId: null,
                distressRequestId: ev.distressRequestId,
                alertId: null,
                channel: 'SMS_DEFERRED',
                eventType: ev.eventType,
                isSimulated: ev.isSimulated,
                payload: { newStatus: ev.newStatus, summaryText: ev.summaryText },
                deliveryStatus: 'DEFERRED_DISABLED',
                providerResponseCode: 'SMS_DISABLED'
              })
              .catch(() => undefined);
          }
        }
      }
    };
    app.use('/api/v1/distress-requests', createPublicDistressRouter(distressDeps));
    app.use('/api/v1/coordinator/distress-requests', createCoordinatorDistressRouter(distressDeps));
    app.use(
      '/api/v1/incidents',
      createIncidentsRouter({
        incidentsRepo,
        sessionRepo,
        sessionSecret,
        ...(auditRepo ? { auditRepo } : {}),
        onIncidentEvent: (ev) => {
          eventBus.publish({
            eventType: ev.eventType,
            regionId: ev.regionId,
            isSimulated: ev.isSimulated,
            entityType: 'INCIDENT',
            entityId: ev.incidentId,
            newStatus: ev.newStatus,
            summaryText: ev.summaryText
          });
        }
      })
    );
  }

  // Shared Dual-Auth Events SSE / Polling (/api/v1/events) for Phase 5 Staff + Phase 6 Guest + Phase 7 Ops
  const eventSourceDeps = opts.phase7Deps ?? opts.phase6Deps ?? opts.phase5Deps;
  if (eventSourceDeps) {
    app.use(
      '/api/v1/events',
      createEventsRouter({
        eventBus: eventSourceDeps.eventBus,
        sessionRepo: eventSourceDeps.sessionRepo,
        sessionSecret: eventSourceDeps.sessionSecret,
        ...(eventSourceDeps.auditRepo ? { auditRepo: eventSourceDeps.auditRepo } : {}),
        ...(opts.phase6Deps
          ? {
              verifyGuestStreamCredential: async ({ referenceCode, trackingSecret, correlationId }) =>
                opts.phase6Deps!.distressRepo.authenticateGuestTokenWithLockout({
                  referenceCode,
                  trackingSecret,
                  hmacKey: opts.phase6Deps!.guestTokenHmacKey,
                  correlationId
                })
            }
          : {})
      })
    );
  }

  // Phase 7 Routes (/api/v1/resources, /api/v1/teams, /api/v1/inventory, /api/v1/assignments)
  if (opts.phase7Deps) {
    const {
      resourcesRepo,
      assignmentsRepo,
      idempotencyRepo,
      eventBus,
      sessionRepo,
      sessionSecret,
      auditRepo,
      resolveIncidentRegionId
    } = opts.phase7Deps;
    const resDeps = {
      resourcesRepo,
      idempotencyRepo,
      sessionRepo,
      sessionSecret,
      idempotencyTtlHours: opts.config.IDEMPOTENCY_TTL_HOURS,
      ...(auditRepo ? { auditRepo } : {})
    };
    app.use('/api/v1/resources', createResourcesRouter(resDeps));
    app.use('/api/v1/teams', createTeamsRouter(resDeps));
    app.use('/api/v1/inventory', createInventoryRouter(resDeps));
    app.use(
      '/api/v1/assignments',
      createAssignmentsRouter({
        assignmentsRepo,
        idempotencyRepo,
        sessionRepo,
        sessionSecret,
        idempotencyTtlHours: opts.config.IDEMPOTENCY_TTL_HOURS,
        ...(auditRepo ? { auditRepo } : {}),
        ...(resolveIncidentRegionId
          ? { resolveIncidentRegionId }
          : opts.phase6Deps
            ? {
                resolveIncidentRegionId: async (incidentId: string) => {
                  const meta = await opts.phase6Deps!.incidentsRepo.getIncidentScopeMeta(incidentId);
                  return meta?.regionId ?? null;
                }
              }
            : {}),
        onAssignmentEvent: (ev) => {
          eventBus.publish({
            eventType: ev.eventType,
            regionId: ev.regionId,
            isSimulated: ev.isSimulated,
            entityType: 'ASSIGNMENT',
            entityId: ev.assignmentId,
            newStatus: ev.newStatus,
            summaryText: ev.summaryText
          });
        }
      })
    );
  }

  // Phase 9 Routes (/api/v1/notifications, /api/v1/analytics/overview, /api/v1/admin/*)
  if (opts.phase9Deps) {
    const p9 = opts.phase9Deps;
    app.use(
      '/api/v1/notifications',
      createNotificationsRouter({
        notificationsRepo: p9.notificationsRepo,
        sessionRepo: p9.sessionRepo,
        sessionSecret: p9.sessionSecret,
        auditRepo: p9.auditRepo
      })
    );
    app.use(
      '/api/v1/analytics',
      createAnalyticsRouter({
        governanceRepo: p9.governanceRepo,
        adminUsersRepo: p9.adminUsersRepo,
        regionAssignmentsRepo: p9.regionAssignmentsRepo,
        idempotencyRepo: p9.idempotencyRepo,
        idempotencyTtlHours: opts.config.IDEMPOTENCY_TTL_HOURS,
        sessionRepo: p9.sessionRepo,
        sessionSecret: p9.sessionSecret,
        auditRepo: p9.auditRepo
      })
    );
    const adminCitizensRepo = p9.citizensRepo ?? opts.citizensRepo;
    app.use(
      '/api/v1/admin',
      createAdminRouter({
        governanceRepo: p9.governanceRepo,
        adminUsersRepo: p9.adminUsersRepo,
        regionAssignmentsRepo: p9.regionAssignmentsRepo,
        ...(adminCitizensRepo ? { citizensRepo: adminCitizensRepo } : {}),
        idempotencyRepo: p9.idempotencyRepo,
        idempotencyTtlHours: opts.config.IDEMPOTENCY_TTL_HOURS,
        sessionRepo: p9.sessionRepo,
        sessionSecret: p9.sessionSecret,
        auditRepo: p9.auditRepo
      })
    );
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
