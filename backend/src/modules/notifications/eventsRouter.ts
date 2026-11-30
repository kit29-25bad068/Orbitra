import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { PERMISSION_CODES, SsePollResponseSchema } from '@orbitra/shared';
import { AppError } from '../../lib/errors.js';
import type { RequestWithCorrelation } from '../../middleware/correlationId.js';
import type { AuditOutboxRepository } from '../audit/index.js';
import {
  authorize,
  resolveAuthorizedStreamScope,
  type AuthenticatedPrincipal,
  type SessionRepository
} from '../auth/index.js';
import {
  isEventAuthorizedForScope,
  type SseEventBus,
  type StreamFilterScope
} from './sseEventBus.js';

export interface GuestStreamCredentialVerifier {
  (input: {
    referenceCode: string;
    trackingSecret: string;
    correlationId: string;
  }): Promise<{ distressRequestId: string; regionId: string; isSimulated: boolean }>;
}

export interface EventsRouterDeps {
  eventBus: SseEventBus;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  auditRepo?: AuditOutboxRepository;
  verifyGuestStreamCredential?: GuestStreamCredentialVerifier;
}

function buildStreamFilterScope(principal: AuthenticatedPrincipal): StreamFilterScope {
  const baseScope = resolveAuthorizedStreamScope(principal);
  const canViewSimulated =
    (baseScope.role === 'COORDINATOR' || baseScope.role === 'ADMINISTRATOR') &&
    principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ);

  return {
    allowAllRegions: baseScope.role === 'ADMINISTRATOR',
    allowedRegionIds: baseScope.allowedRegionIds,
    allowSimulated: canViewSimulated
  };
}

function parseBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match && match[1] ? match[1].trim() : null;
}

export function createEventsRouter(deps: EventsRouterDeps): Router {
  const router = Router();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  const staffAuthMiddleware = authorize(guardDeps, {
    allowedRoles: ['VOLUNTEER', 'FIELD_RESPONDER', 'COORDINATOR', 'ADMINISTRATOR'],
    volunteerVerifiedRequired: true,
    requiredPermissions: [PERMISSION_CODES.NOTIFICATIONS_READ_OWN],
    allowGlobalAdmin: true
  });

  async function resolveDualAuthStreamScope(
    req: Request,
    res: Response
  ): Promise<StreamFilterScope> {
    const authHeader = req.header('Authorization');
    const refCodeHeader = req.header('X-Reference-Code')?.trim();
    if (authHeader !== undefined || refCodeHeader !== undefined) {
      const secret = parseBearerToken(authHeader);
      if (!secret || !refCodeHeader || !deps.verifyGuestStreamCredential) {
        throw AppError.unauthorized('Guest stream requires Authorization Bearer token and X-Reference-Code.');
      }
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const verified = await deps.verifyGuestStreamCredential({
        referenceCode: refCodeHeader,
        trackingSecret: secret,
        correlationId
      });
      return {
        allowAllRegions: false,
        allowedRegionIds: [verified.regionId],
        allowSimulated: verified.isSimulated,
        guestDistressRequestId: verified.distressRequestId
      };
    }

    await new Promise<void>((resolve, reject) => {
      staffAuthMiddleware(req, res, (err?: unknown) => {
        if (err) reject(err);
        else resolve();
      });
    });
    return buildStreamFilterScope(req.authPrincipal!);
  }

  // Fetch-based authorized SSE stream (GET /api/v1/events) with dual Guest / Staff auth (OA-04, DEC-05, DEC-10)
  router.get('/', async (req, res, next: NextFunction) => {
    try {
      const scope = await resolveDualAuthStreamScope(req, res);

      const rawLastId = req.header('Last-Event-ID');
      let lastEventSeq = 0;
      if (rawLastId !== undefined && rawLastId !== '') {
        const parsed = z.coerce.number().int().min(0).safeParse(rawLastId);
        if (!parsed.success) {
          throw AppError.badRequest('Last-Event-ID header must be a non-negative integer.');
        }
        lastEventSeq = parsed.data;
      }

      const replay = deps.eventBus.pollSince(lastEventSeq, scope);

      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const safeWrite = (chunk: string) => {
        if (!res.writableEnded && !res.destroyed) {
          res.write(chunk);
        }
      };

      if (replay.resyncRequired) {
        safeWrite(
          `event: resync_required\ndata: ${JSON.stringify({ resyncRequired: true, latestEventSeq: replay.latestEventSeq })}\n\n`
        );
      } else {
        for (const ev of replay.events) {
          safeWrite(`id: ${ev.eventSeq}\nevent: ${ev.eventType}\ndata: ${JSON.stringify(ev)}\n\n`);
        }
      }

      const unsubscribe = deps.eventBus.subscribe((ev) => {
        if (!isEventAuthorizedForScope(ev, scope)) return;
        safeWrite(`id: ${ev.eventSeq}\nevent: ${ev.eventType}\ndata: ${JSON.stringify(ev)}\n\n`);
      });

      const keepaliveTimer = setInterval(() => {
        safeWrite(': keepalive\n\n');
      }, 25_000);

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        clearInterval(keepaliveTimer);
        unsubscribe();
      };
      req.on('close', cleanup);
      res.on('close', cleanup);
    } catch (err) {
      next(err);
    }
  });

  // Authorized polling fallback (GET /api/v1/events/poll?sinceEventId=...) matching exact SSE RBAC/scope
  router.get('/poll', async (req, res, next: NextFunction) => {
    try {
      const scope = await resolveDualAuthStreamScope(req, res);

      const rawSince = req.query['sinceEventId'];
      const parsed = z.coerce.number().int().min(0).default(0).safeParse(rawSince);
      if (!parsed.success) {
        throw AppError.badRequest('sinceEventId query parameter must be a non-negative integer.');
      }

      const replay = deps.eventBus.pollSince(parsed.data, scope);
      const body = SsePollResponseSchema.parse(replay);
      res.status(200).json(body);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
