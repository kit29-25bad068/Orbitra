import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  computeSuggestedDistressPriority,
  DistressAppendRequestSchema,
  DistressCreateResponseSchema,
  DistressTrackRequestSchema,
  PERMISSION_CODES,
  PublicDistressCreateRequestSchema,
  RevokeTokenRequestSchema,
  RevokeTokenResponseSchema,
  SimulatedDistressCreateRequestSchema,
  STANDARD_ERROR_CODES
} from '@orbitra/shared';
import { AppError } from '../../lib/errors.js';
import type { RequestWithCorrelation } from '../../middleware/correlationId.js';
import {
  executeWithIdempotency,
  requireIdempotencyHeaders,
  type AuditOutboxRepository,
  type IdempotencyRepository
} from '../audit/index.js';
import {
  authorize,
  generateGuestReferenceCode,
  generateGuestTrackingSecret,
  hashGuestTrackingSecret,
  SESSION_COOKIE_NAME,
  sha256Hex,
  type AuthenticatedPrincipal,
  type SessionRepository
} from '../auth/index.js';
import { AdaptiveDualKeyRateLimiter } from './adaptiveRateLimiter.js';
import type { DistressRepository } from './distressRepoTypes.js';
import { computeInitialTokenExpiry } from './guestTokenLifecycle.js';

const UuidSchema = z.string().uuid();

export interface DistressEventBroadcastInput {
  eventType: string;
  regionId: string;
  isSimulated: boolean;
  distressRequestId: string;
  newStatus: string;
  summaryText: string;
}

export interface DistressRouterDeps {
  distressRepo: DistressRepository;
  idempotencyRepo: IdempotencyRepository;
  sessionRepo: SessionRepository;
  sessionSecret: string;
  guestTokenHmacKey: string;
  idempotencyTtlHours: number;
  auditRepo?: AuditOutboxRepository;
  rateLimiter?: AdaptiveDualKeyRateLimiter;
  resolveCitizenProfileSnapshot?: (input: {
    userId: string;
    savedLocationId?: string | null | undefined;
  }) => Promise<Record<string, unknown> | null>;
  onDistressEvent?: (ev: DistressEventBroadcastInput) => void;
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

async function resolveOptionalAuthenticatedPrincipal(
  req: Request,
  sessionRepo: SessionRepository
): Promise<Pick<AuthenticatedPrincipal, 'userId' | 'role'> | null> {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const rawSid = typeof cookies?.[SESSION_COOKIE_NAME] === 'string' ? cookies[SESSION_COOKIE_NAME] : null;
  if (!rawSid || rawSid.length < 16) return null;
  const session = await sessionRepo.findActiveSessionByTokenHash(sha256Hex(rawSid));
  if (!session || session.accountStatus !== 'ACTIVE') return null;
  const now = new Date();
  if (session.expiresAt <= now || session.idleExpiresAt <= now) return null;
  return { userId: session.userId, role: session.role };
}

function parseBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match && match[1] ? match[1].trim() : null;
}

export function createPublicDistressRouter(deps: DistressRouterDeps): Router {
  const router = Router();
  const limiter = deps.rateLimiter ?? new AdaptiveDualKeyRateLimiter();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  // 1. Public Distress Intake (POST /api/v1/distress-requests — isSimulated=false ONLY)
  router.post('/', requireIdempotencyHeaders(), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    limiter.consumeOrThrow({
      routeKey: 'distress_intake',
      ip: req.ip,
      deviceToken: req.header('X-Client-Device-Token')
    });

    const rawBody = req.body as Record<string, unknown> | undefined;
    if (rawBody && typeof rawBody === 'object' && rawBody['isSimulated'] === true) {
      throw AppError.forbidden(
        'Simulated distress submissions are prohibited on the public intake endpoint; use POST /api/v1/coordinator/distress-requests/simulated.',
        STANDARD_ERROR_CODES.SIMULATION_CREATION_DENIED
      );
    }

    const data = PublicDistressCreateRequestSchema.parse(req.body);
    const idempotencyKey = req.header('Idempotency-Key')!;
    const sealKeyHeader = req.header('X-Idempotency-Seal-Key');
    const correlationId = (req as RequestWithCorrelation).correlationId!;
    const optionalPrincipal = await resolveOptionalAuthenticatedPrincipal(req, deps.sessionRepo);

    let createdFresh = false;
    const idemResult = await executeWithIdempotency({
      repo: deps.idempotencyRepo,
      idempotencyKey,
      endpointKey: 'POST:/api/v1/distress-requests',
      actorScope: 'PUBLIC',
      isSimulated: false,
      body: req.body,
      ttlHours: deps.idempotencyTtlHours,
      ...(sealKeyHeader !== undefined ? { sealKeyHeader } : {}),
      resolveUnsealedFallback: async () => {
        const found = await deps.distressRepo.findUnsealedSummaryBySubmissionId(data.clientSubmissionId);
        if (!found) {
          throw AppError.notFound('Original distress submission not found for replay.');
        }
        return found;
      },
      execute: async () => {
        const geo = await deps.distressRepo.verifyGeographyHierarchy({
          regionId: data.regionId,
          districtId: data.districtId,
          localityId: data.localityId ?? null
        });
        if (!geo) {
          throw AppError.unprocessable(
            'regionId, districtId, and localityId do not form a valid active geographic hierarchy.'
          );
        }

        const trackingSecret = generateGuestTrackingSecret();
        const tokenHash = hashGuestTrackingSecret(trackingSecret, deps.guestTokenHmacKey);
        const referenceCode = generateGuestReferenceCode(geo.regionCode);
        const now = new Date();
        const expiresAt = computeInitialTokenExpiry(now);
        const suggestedPriorityScore = computeSuggestedDistressPriority({
          categoryCode: data.categoryCode,
          urgencyLevel: data.urgencyLevel,
          affectedCount: data.affectedCount,
          waterDepthCm: data.waterDepthCm,
          hasMedicalNeed: data.hasMedicalNeed,
          hasInfant: data.hasInfant,
          hasElderly: data.hasElderly,
          hasMobilityNeed: data.hasMobilityNeed
        });

        const profileSnapshot =
          optionalPrincipal && data.includeProfileHouseholdContext && deps.resolveCitizenProfileSnapshot
            ? await deps.resolveCitizenProfileSnapshot({
                userId: optionalPrincipal.userId,
                savedLocationId: data.savedLocationId
              })
            : null;

        const persisted = await deps.distressRepo.createDistressRequest({
          clientSubmissionId: data.clientSubmissionId,
          submittedByUserId: optionalPrincipal?.userId ?? null,
          regionId: data.regionId,
          districtId: data.districtId,
          localityId: data.localityId ?? null,
          isSimulated: false,
          categoryCode: data.categoryCode,
          affectedCount: data.affectedCount,
          waterDepthCm: data.waterDepthCm ?? null,
          hasMedicalNeed: data.hasMedicalNeed,
          hasInfant: data.hasInfant,
          hasElderly: data.hasElderly,
          hasMobilityNeed: data.hasMobilityNeed,
          urgencyLevel: data.urgencyLevel,
          addressText: data.addressText ?? null,
          landmarkText: data.landmarkText ?? null,
          location: data.location ?? null,
          locationSource: data.locationSource,
          gpsCapturedAt: data.gpsCapturedAt ? new Date(data.gpsCapturedAt) : null,
          inputMode: data.inputMode,
          profileSnapshot,
          contactPhone: data.contactPhone ?? null,
          contactName: data.contactName ?? null,
          notes: data.notes ?? null,
          suggestedPriorityScore,
          referenceCode,
          tokenHash,
          createdAt: now,
          expiresAt,
          actorUserId: optionalPrincipal?.userId ?? null,
          actorRole: optionalPrincipal?.role ?? null,
          correlationId
        });

        createdFresh = true;
        const responsePayload = DistressCreateResponseSchema.parse({
          requestId: persisted.requestId,
          referenceCode: persisted.referenceCode,
          trackingSecret,
          status: persisted.status,
          isSimulated: false,
          serverReceivedAt: persisted.serverReceivedAt,
          expiresAt: persisted.expiresAt
        });

        return {
          status: 201,
          body: responsePayload,
          unsealedFallbackSummary: {
            requestId: persisted.requestId,
            referenceCode: persisted.referenceCode,
            status: persisted.status,
            secretReplayUnavailable: true
          }
        };
      }
    });

    if (createdFresh) {
      const createdBody = DistressCreateResponseSchema.parse(idemResult.body);
      deps.onDistressEvent?.({
        eventType: 'DISTRESS_REQUEST_SUBMITTED',
        regionId: data.regionId,
        isSimulated: false,
        distressRequestId: createdBody.requestId,
        newStatus: createdBody.status,
        summaryText: `Distress ${createdBody.referenceCode} (${data.categoryCode})`
      });
    }

    if (idemResult.replayed) {
      res.setHeader('X-Idempotency-Replay', 'true');
    }
    res.status(idemResult.httpStatus).json(idemResult.body);
  });

  // 2. Redacted Guest Status Tracking (POST /api/v1/distress-requests/track — zero URL secret query)
  router.post('/track', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    limiter.consumeOrThrow({
      routeKey: 'distress_track',
      ip: req.ip,
      deviceToken: req.header('X-Client-Device-Token')
    });

    const parsed = DistressTrackRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw AppError.unauthorized('Invalid tracking reference code or secret.');
    }

    const correlationId = (req as RequestWithCorrelation).correlationId!;
    const guestCtx = await deps.distressRepo.authenticateGuestTokenWithLockout({
      referenceCode: parsed.data.referenceCode,
      trackingSecret: parsed.data.trackingSecret,
      hmacKey: deps.guestTokenHmacKey,
      correlationId
    });

    const view = await deps.distressRepo.getRedactedTrackView(guestCtx.distressRequestId);
    if (!view) {
      throw AppError.unauthorized('Invalid tracking reference code or secret.');
    }
    res.status(200).json(view);
  });

  // 3. Relative Append (POST /api/v1/distress-requests/:requestId/append — OA-01 Dual Auth, Unsealed)
  router.post('/:requestId/append', requireIdempotencyHeaders(), async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      if (req.header('X-Idempotency-Seal-Key') !== undefined) {
        throw AppError.badRequest(
          'X-Idempotency-Seal-Key sealing is not supported on unsealed /append requests.'
        );
      }

      const requestIdParsed = UuidSchema.safeParse(req.params['requestId']);
      if (!requestIdParsed.success) {
        throw AppError.badRequest('requestId must be a valid UUID.');
      }
      const requestId = requestIdParsed.data;
      const correlationId = (req as RequestWithCorrelation).correlationId!;
      const idempotencyKey = req.header('Idempotency-Key')!;

      const bearerSecret = parseBearerToken(req.header('Authorization'));
      const headerRefCode = req.header('X-Reference-Code')?.trim();
      const cookies = req.cookies as Record<string, unknown> | undefined;
      const hasSessionCookie =
        typeof cookies?.[SESSION_COOKIE_NAME] === 'string' && cookies[SESSION_COOKIE_NAME]!.length >= 16;

      if (!bearerSecret && !headerRefCode && !hasSessionCookie) {
        throw AppError.unauthorized(
          'Relative Append requires either Guest tracking headers (Bearer + X-Reference-Code) or authenticated Coordinator session + CSRF.'
        );
      }

      const body = DistressAppendRequestSchema.parse(req.body);

      if (body.actorMode === 'GUEST') {
        if (!bearerSecret || !headerRefCode || headerRefCode.toUpperCase() !== body.referenceCode.trim().toUpperCase()) {
          throw AppError.unauthorized(
            'Guest append requires matching Authorization: Bearer <trackingSecret> and X-Reference-Code headers.'
          );
        }

        const guestCtx = await deps.distressRepo.authenticateGuestTokenWithLockout({
          referenceCode: headerRefCode,
          trackingSecret: bearerSecret,
          hmacKey: deps.guestTokenHmacKey,
          expectedRequestId: requestId,
          correlationId
        });

        let appendedFresh = false;
        const idemResult = await executeWithIdempotency({
          repo: deps.idempotencyRepo,
          idempotencyKey,
          endpointKey: `POST:/api/v1/distress-requests/${requestId}/append`,
          actorScope: `GUEST_TOKEN:${guestCtx.tokenId}`,
          isSimulated: guestCtx.isSimulated,
          body: req.body,
          ttlHours: deps.idempotencyTtlHours,
          execute: async () => {
            const updated = await deps.distressRepo.appendDistressUpdate({
              requestId,
              actorMode: 'GUEST',
              actorTokenId: guestCtx.tokenId,
              actorUserId: null,
              actorRole: 'CITIZEN',
              body,
              correlationId
            });
            appendedFresh = true;
            return { status: 201, body: updated };
          }
        });

        if (appendedFresh) {
          deps.onDistressEvent?.({
            eventType: 'DISTRESS_REQUEST_APPENDED',
            regionId: guestCtx.regionId,
            isSimulated: guestCtx.isSimulated,
            distressRequestId: requestId,
            newStatus: 'APPENDED',
            summaryText: `${guestCtx.isSimulated ? '[SIMULATED] ' : ''}Update #${(idemResult.body as { sequenceNo?: number }).sequenceNo ?? ''} appended`
          });
        }
        if (idemResult.replayed) {
          res.setHeader('X-Idempotency-Replay', 'true');
        }
        res.status(idemResult.httpStatus).json(idemResult.body);
        return;
      }

      // COORDINATOR path -> enforce SessionCookie + CSRF + COORDINATOR role + distress:append_token + region scope
      const coordAuthMiddleware = authorize(guardDeps, {
        allowedRoles: ['COORDINATOR'],
        requiredPermissions: [PERMISSION_CODES.DISTRESS_APPEND_TOKEN],
        resolveTargetRegionId: async () => {
          const meta = await deps.distressRepo.getDistressScopeMeta(requestId);
          return meta?.regionId ?? null;
        }
      });

      await new Promise<void>((resolve, reject) => {
        coordAuthMiddleware(req, res, (err?: unknown) => {
          if (err) reject(err);
          else resolve();
        });
      });

      const principal = req.authPrincipal!;
      const meta = await deps.distressRepo.getDistressScopeMeta(requestId);
      if (!meta) {
        throw AppError.notFound('Distress request not found.');
      }

      let appendedFresh = false;
      const idemResult = await executeWithIdempotency({
        repo: deps.idempotencyRepo,
        idempotencyKey,
        endpointKey: `POST:/api/v1/distress-requests/${requestId}/append`,
        actorScope: `STAFF_USER:${principal.userId}`,
        isSimulated: meta.isSimulated,
        body: req.body,
        ttlHours: deps.idempotencyTtlHours,
        execute: async () => {
          const updated = await deps.distressRepo.appendDistressUpdate({
            requestId,
            actorMode: 'COORDINATOR',
            actorTokenId: null,
            actorUserId: principal.userId,
            actorRole: principal.role,
            expectedRegionId: meta.regionId,
            body,
            correlationId
          });
          appendedFresh = true;
          return { status: 201, body: updated };
        }
      });

      if (appendedFresh) {
        deps.onDistressEvent?.({
          eventType: 'DISTRESS_REQUEST_APPENDED',
          regionId: meta.regionId,
          isSimulated: meta.isSimulated,
          distressRequestId: requestId,
          newStatus: 'APPENDED',
          summaryText: `${meta.isSimulated ? '[SIMULATED] ' : ''}Coordinator update #${(idemResult.body as { sequenceNo?: number }).sequenceNo ?? ''} appended`
        });
      }
      if (idemResult.replayed) {
        res.setHeader('X-Idempotency-Replay', 'true');
      }
      res.status(idemResult.httpStatus).json(idemResult.body);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function createCoordinatorDistressRouter(deps: DistressRouterDeps): Router {
  const router = Router();
  const limiter = deps.rateLimiter ?? new AdaptiveDualKeyRateLimiter();
  const guardDeps = {
    sessionRepo: deps.sessionRepo,
    sessionSecret: deps.sessionSecret,
    ...(deps.auditRepo ? { auditRepo: deps.auditRepo } : {})
  };

  // 4. Coordinator Simulated Distress Intake (POST /api/v1/coordinator/distress-requests/simulated)
  router.post(
    '/simulated',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.SIMULATION_CREATE],
      resolveTargetRegionId: (req) => {
        const body = req.body as Record<string, unknown> | undefined;
        const parsed = UuidSchema.safeParse(body?.['regionId']);
        return parsed.success ? parsed.data : null;
      }
    }),
    requireIdempotencyHeaders(),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      limiter.consumeOrThrow({
        routeKey: 'distress_sim_intake',
        ip: req.ip,
        deviceToken: req.header('X-Client-Device-Token')
      });

      const data = SimulatedDistressCreateRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const idempotencyKey = req.header('Idempotency-Key')!;
      const sealKeyHeader = req.header('X-Idempotency-Seal-Key');
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      let createdFresh = false;
      const idemResult = await executeWithIdempotency({
        repo: deps.idempotencyRepo,
        idempotencyKey,
        endpointKey: 'POST:/api/v1/coordinator/distress-requests/simulated',
        actorScope: `STAFF_USER:${principal.userId}`,
        isSimulated: true,
        body: req.body,
        ttlHours: deps.idempotencyTtlHours,
        ...(sealKeyHeader !== undefined ? { sealKeyHeader } : {}),
        resolveUnsealedFallback: async () => {
          const found = await deps.distressRepo.findUnsealedSummaryBySubmissionId(data.clientSubmissionId);
          if (!found) throw AppError.notFound('Original simulated distress submission not found.');
          return found;
        },
        execute: async () => {
          const geo = await deps.distressRepo.verifyGeographyHierarchy({
            regionId: data.regionId,
            districtId: data.districtId,
            localityId: data.localityId ?? null
          });
          if (!geo) {
            throw AppError.unprocessable(
              'regionId, districtId, and localityId do not form a valid active geographic hierarchy.'
            );
          }

          const trackingSecret = generateGuestTrackingSecret();
          const tokenHash = hashGuestTrackingSecret(trackingSecret, deps.guestTokenHmacKey);
          const referenceCode = generateGuestReferenceCode(geo.regionCode);
          const now = new Date();
          const expiresAt = computeInitialTokenExpiry(now);
          const suggestedPriorityScore = computeSuggestedDistressPriority({
            categoryCode: data.categoryCode,
            urgencyLevel: data.urgencyLevel,
            affectedCount: data.affectedCount,
            waterDepthCm: data.waterDepthCm,
            hasMedicalNeed: data.hasMedicalNeed,
            hasInfant: data.hasInfant,
            hasElderly: data.hasElderly,
            hasMobilityNeed: data.hasMobilityNeed
          });

          const persisted = await deps.distressRepo.createDistressRequest({
            clientSubmissionId: data.clientSubmissionId,
            submittedByUserId: principal.userId,
            regionId: data.regionId,
            districtId: data.districtId,
            localityId: data.localityId ?? null,
            isSimulated: true,
            categoryCode: data.categoryCode,
            affectedCount: data.affectedCount,
            waterDepthCm: data.waterDepthCm ?? null,
            hasMedicalNeed: data.hasMedicalNeed,
            hasInfant: data.hasInfant,
            hasElderly: data.hasElderly,
            hasMobilityNeed: data.hasMobilityNeed,
            urgencyLevel: data.urgencyLevel,
            addressText: data.addressText ?? null,
            landmarkText: data.landmarkText ?? null,
            location: data.location ?? null,
            contactPhone: data.contactPhone ?? null,
            contactName: data.contactName ?? null,
            notes: data.notes ?? null,
            suggestedPriorityScore,
            referenceCode,
            tokenHash,
            createdAt: now,
            expiresAt,
            actorUserId: principal.userId,
            actorRole: principal.role,
            correlationId
          });

          createdFresh = true;
          const responsePayload = DistressCreateResponseSchema.parse({
            requestId: persisted.requestId,
            referenceCode: persisted.referenceCode,
            trackingSecret,
            status: persisted.status,
            isSimulated: true,
            serverReceivedAt: persisted.serverReceivedAt,
            expiresAt: persisted.expiresAt
          });

          return {
            status: 201,
            body: responsePayload,
            unsealedFallbackSummary: {
              requestId: persisted.requestId,
              referenceCode: persisted.referenceCode,
              status: persisted.status,
              secretReplayUnavailable: true
            }
          };
        }
      });

      if (createdFresh) {
        const createdBody = DistressCreateResponseSchema.parse(idemResult.body);
        deps.onDistressEvent?.({
          eventType: 'DISTRESS_REQUEST_SUBMITTED',
          regionId: data.regionId,
          isSimulated: true,
          distressRequestId: createdBody.requestId,
          newStatus: createdBody.status,
          summaryText: `[SIMULATED] Distress ${createdBody.referenceCode} (${data.categoryCode})`
        });
      }

      if (idemResult.replayed) {
        res.setHeader('X-Idempotency-Replay', 'true');
      }
      res.status(idemResult.httpStatus).json(idemResult.body);
    }
  );

  // 5. Coordinator List Distress Queue (GET /api/v1/coordinator/distress-requests)
  router.get(
    '/',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.DISTRESS_READ_REGION]
    }),
    async (req, res) => {
      const principal = req.authPrincipal!;
      const includeSimulated = parseIncludeSimulated(req.query['includeSimulated']);
      if (includeSimulated && !principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ)) {
        throw AppError.forbidden('Simulation read permission required.');
      }

      const { cursor, limit } = parsePagination(req);
      const page = await deps.distressRepo.listCoordinatorDistressRequests({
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

  // 6. Coordinator Single Distress Detail (GET /api/v1/coordinator/distress-requests/:requestId — OA-08 404)
  router.get(
    '/:requestId',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.DISTRESS_READ_REGION]
    }),
    async (req, res) => {
      const parsedId = UuidSchema.safeParse(req.params['requestId']);
      if (!parsedId.success) throw AppError.badRequest('requestId must be a valid UUID.');
      const requestId = parsedId.data;
      const principal = req.authPrincipal!;
      const includeSimulated = parseIncludeSimulated(req.query['includeSimulated']);
      const hasSimRead = principal.permissions.includes(PERMISSION_CODES.SIMULATION_READ);

      const meta = await deps.distressRepo.getDistressScopeMeta(requestId);
      // OA-08: Return 404 BEFORE regional checks if missing or simulated without BOTH includeSimulated=true & simulation:read
      if (!meta || (meta.isSimulated && !(includeSimulated && hasSimRead))) {
        throw AppError.notFound('Distress request not found.');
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

      const detail = await deps.distressRepo.getCoordinatorDistressDetail({
        requestId,
        includeSimulated: includeSimulated && hasSimRead
      });
      if (!detail) {
        throw AppError.notFound('Distress request not found.');
      }
      res.status(200).json(detail);
    }
  );

  // 7. Revoke / Reissue Guest Tracking Secret (POST /api/v1/coordinator/distress-requests/:requestId/revoke-token)
  router.post(
    '/:requestId/revoke-token',
    authorize(guardDeps, {
      allowedRoles: ['COORDINATOR'],
      requiredPermissions: [PERMISSION_CODES.DISTRESS_VERIFY_REGION],
      resolveTargetRegionId: async (req) => {
        const parsedId = UuidSchema.safeParse(req.params['requestId']);
        if (!parsedId.success) throw AppError.badRequest('requestId must be a valid UUID.');
        const meta = await deps.distressRepo.getDistressScopeMeta(parsedId.data);
        return meta?.regionId ?? null;
      }
    }),
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const requestId = UuidSchema.parse(req.params['requestId']);
      const data = RevokeTokenRequestSchema.parse(req.body);
      const principal = req.authPrincipal!;
      const correlationId = (req as RequestWithCorrelation).correlationId!;

      let plaintextNewSecret: string | null = null;
      let newTokenHash: string | undefined;
      if (data.reissue) {
        plaintextNewSecret = generateGuestTrackingSecret();
        newTokenHash = hashGuestTrackingSecret(plaintextNewSecret, deps.guestTokenHmacKey);
      }

      const result = await deps.distressRepo.revokeOrReissueGuestToken({
        requestId,
        reissue: data.reissue,
        ...(data.reason ? { reason: data.reason } : {}),
        actorUserId: principal.userId,
        actorRole: principal.role,
        ...(newTokenHash ? { newTokenHash } : {}),
        correlationId
      });

      if (!result) {
        throw AppError.notFound('Distress request not found.');
      }

      const response = RevokeTokenResponseSchema.parse({
        revoked: result.revoked,
        reissued: result.reissued,
        newTrackingSecret: data.reissue ? plaintextNewSecret : null,
        expiresAt: result.expiresAt
      });
      res.status(200).json(response);
    }
  );

  return router;
}
