import { sql, type Kysely } from 'kysely';
import {
  STANDARD_ERROR_CODES,
  type AssignmentStatusSummary,
  type CoordinatorDistressDetail,
  type DistressRequestCategory,
  type DistressRequestStatus,
  type DistressTrackRedactedResponse,
  type DistressUrgencyLevel,
  type IncidentStatus
} from '@orbitra/shared';
import type { Phase2Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { createKyselyAuditOutboxRepo, recordTransactionalAuditEvent } from '../audit/index.js';
import { hashGuestTrackingSecret, verifyGuestTrackingSecret } from '../auth/index.js';
import {
  computeClosureTokenExpiry,
  computeInitialTokenExpiry,
  computeReissueTokenExpiry,
  computeUnclosedTokenRefreshExpiry,
  DAY_MS
} from './guestTokenLifecycle.js';
import type {
  AuthenticatedGuestTokenContext,
  DistressCreatePersistInput,
  DistressRepository
} from './distressRepoTypes.js';

const LOCKOUT_THRESHOLD = 5;
const MAX_LOCKOUT_MINUTES = 60;

function isPgUniqueViolation(err: unknown, expectedConstraint?: string): boolean {
  if (!err || typeof err !== 'object') return false;
  const pgErr = err as { code?: string; constraint?: string; message?: string };
  if (pgErr.code !== '23505') return false;
  if (!expectedConstraint) return true;
  return (
    pgErr.constraint === expectedConstraint ||
    Boolean(pgErr.message && pgErr.message.includes(expectedConstraint))
  );
}

function mapIncidentStatusToAssignmentSummary(
  status: IncidentStatus | undefined
): AssignmentStatusSummary {
  if (!status) return 'UNASSIGNED';
  if (status === 'IN_PROGRESS') return 'IN_PROGRESS';
  if (status === 'RESOLVED' || status === 'CLOSED' || status === 'INVALID' || status === 'DUPLICATE_CLOSED') {
    return 'COMPLETED';
  }
  return 'ASSIGNED';
}

function mapCoordinatorDistressRow(
  row: {
    id: string;
    reference_code: string;
    region_id: string;
    district_id: string;
    locality_id: string | null;
    is_simulated: boolean;
    category_code: string;
    status: DistressRequestStatus;
    affected_count: number;
    effective_affected_count: number;
    water_depth_cm: number | null;
    effective_water_depth_cm: number | null;
    urgency_level: DistressUrgencyLevel;
    effective_urgency_level: DistressUrgencyLevel;
    append_count: number;
    address_text: string | null;
    landmark_text: string | null;
    lng: number | null;
    lat: number | null;
    gps_accuracy_m: number | null;
    contact_phone: string | null;
    contact_name: string | null;
    notes: string | null;
    suggested_priority_score: number;
    retention_anchor_at: Date | null;
    anonymized_at: Date | null;
    created_at: Date;
    active_incident_id?: string | null;
  }
): CoordinatorDistressDetail {
  return {
    id: row.id,
    referenceCode: row.reference_code,
    regionId: row.region_id,
    districtId: row.district_id,
    localityId: row.locality_id,
    isSimulated: row.is_simulated,
    categoryCode: row.category_code as DistressRequestCategory,
    status: row.status,
    affectedCount: row.affected_count,
    effectiveAffectedCount: row.effective_affected_count,
    waterDepthCm: row.water_depth_cm,
    effectiveWaterDepthCm: row.effective_water_depth_cm,
    urgencyLevel: row.urgency_level,
    effectiveUrgencyLevel: row.effective_urgency_level,
    appendCount: row.append_count,
    addressText: row.address_text,
    landmarkText: row.landmark_text,
    location:
      row.lat !== null && row.lng !== null
        ? {
            lat: Number(row.lat),
            lng: Number(row.lng),
            ...(row.gps_accuracy_m !== null ? { accuracyMeters: Number(row.gps_accuracy_m) } : {})
          }
        : null,
    contactPhone: row.contact_phone,
    contactName: row.contact_name,
    notes: row.notes,
    suggestedPriorityScore: row.suggested_priority_score,
    retentionAnchorAt: row.retention_anchor_at ? row.retention_anchor_at.toISOString() : null,
    anonymizedAt: row.anonymized_at ? row.anonymized_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
    activeIncidentId: row.active_incident_id ?? null
  };
}

export function createKyselyDistressRepo(db: Kysely<Phase2Database>): DistressRepository {
  return {
    async verifyGeographyHierarchy({ regionId, districtId, localityId }) {
      const regDist = await db
        .selectFrom('districts as d')
        .innerJoin('regions as r', 'r.id', 'd.region_id')
        .select(['r.code as region_code'])
        .where('d.id', '=', districtId)
        .where('d.region_id', '=', regionId)
        .where('d.is_active', '=', true)
        .where('r.is_active', '=', true)
        .executeTakeFirst();

      if (!regDist) return null;

      if (localityId) {
        const loc = await db
          .selectFrom('localities')
          .select(['id'])
          .where('id', '=', localityId)
          .where('district_id', '=', districtId)
          .where('region_id', '=', regionId)
          .where('is_active', '=', true)
          .executeTakeFirst();
        if (!loc) return null;
      }

      return { regionCode: regDist.region_code };
    },

    async findUnsealedSummaryBySubmissionId(clientSubmissionId) {
      const found = await db
        .selectFrom('distress_requests')
        .select(['id', 'reference_code', 'status'])
        .where('client_submission_id', '=', clientSubmissionId)
        .executeTakeFirst();

      if (!found) return null;
      return {
        requestId: found.id,
        referenceCode: found.reference_code,
        status: found.status
      };
    },

    async createDistressRequest(input: DistressCreatePersistInput) {
      return db.transaction().execute(async (trx) => {
        const createdAt = input.createdAt ?? new Date();
        const tokenExpiresAt = computeInitialTokenExpiry(createdAt);
        let inserted;
        try {
          const pointExpr = input.location
            ? sql<string>`ST_SetSRID(ST_Point(${input.location.lng}, ${input.location.lat}), 4326)`
            : null;

          inserted = await trx
            .insertInto('distress_requests')
            .values({
              reference_code: input.referenceCode,
              client_submission_id: input.clientSubmissionId,
              submitted_by_user_id: input.submittedByUserId,
              region_id: input.regionId,
              district_id: input.districtId,
              locality_id: input.localityId,
              is_simulated: input.isSimulated,
              category_code: input.categoryCode,
              status: 'RECEIVED',
              affected_count: input.affectedCount,
              effective_affected_count: input.affectedCount,
              water_depth_cm: input.waterDepthCm,
              effective_water_depth_cm: input.waterDepthCm,
              has_medical_need: input.hasMedicalNeed,
              has_infant: input.hasInfant,
              has_elderly: input.hasElderly,
              has_mobility_need: input.hasMobilityNeed,
              urgency_level: input.urgencyLevel,
              effective_urgency_level: input.urgencyLevel,
              append_count: 0,
              address_text: input.addressText,
              landmark_text: input.landmarkText,
              location_point: pointExpr as unknown as string | null,
              gps_accuracy_m: input.location?.accuracyMeters ?? null,
              location_source: input.locationSource ?? (input.location ? 'LIVE_GPS' : 'MANUAL'),
              gps_captured_at: input.gpsCapturedAt ?? null,
              input_mode: input.inputMode ?? 'GUIDED_FORM',
              profile_snapshot_json: input.profileSnapshot ?? null,
              contact_phone: input.contactPhone,
              contact_name: input.contactName,
              notes: input.notes,
              suggested_priority_score: input.suggestedPriorityScore,
              closed_at: null,
              retention_anchor_at: null,
              anonymized_at: null,
              created_at: createdAt,
              updated_at: createdAt
            })
            .returning(['id', 'reference_code', 'status', 'is_simulated', 'created_at'])
            .executeTakeFirstOrThrow();
        } catch (err) {
          if (isPgUniqueViolation(err, 'uq_distress_requests_client_submission')) {
            throw AppError.conflict(
              'Matching clientSubmissionId was already persisted after idempotency window expiry.',
              STANDARD_ERROR_CODES.DUPLICATE_SUBMISSION_EXPIRED
            );
          }
          throw err;
        }

        const tokenRow = await trx
          .insertInto('request_access_tokens')
          .values({
            distress_request_id: inserted.id,
            is_simulated: inserted.is_simulated,
            token_hash: input.tokenHash,
            replaces_token_id: null,
            created_at: createdAt,
            expires_at: tokenExpiresAt
          })
          .returning(['id', 'expires_at'])
          .executeTakeFirstOrThrow();

        const isStaffActor = Boolean(input.actorUserId) && input.actorRole !== 'CITIZEN';
        const historyActor = isStaffActor ? 'STAFF_USER' : 'CITIZEN_PUBLIC';
        const historyActorUserId = isStaffActor ? input.actorUserId : null;
        await trx
          .insertInto('request_status_history')
          .values({
            distress_request_id: inserted.id,
            is_simulated: inserted.is_simulated,
            from_status: null,
            to_status: 'RECEIVED',
            actor_type: historyActor,
            actor_user_id: historyActorUserId,
            actor_token_id: null,
            reason_code: input.isSimulated ? 'SIMULATED_INTAKE' : 'INTAKE'
          })
          .execute();

        if (input.location) {
          const pointExpr = sql<string>`ST_SetSRID(ST_Point(${input.location.lng}, ${input.location.lat}), 4326)`;
          await trx
            .insertInto('request_location_history')
            .values({
              distress_request_id: inserted.id,
              is_simulated: inserted.is_simulated,
              previous_point: null,
              new_point: pointExpr as unknown as string,
              actor_type: historyActor,
              actor_user_id: historyActorUserId,
              actor_token_id: null
            })
            .execute();
        }

        const outbox = createKyselyAuditOutboxRepo(trx);
        await recordTransactionalAuditEvent(outbox, {
          aggregateType: 'distress_request',
          aggregateId: inserted.id,
          actorType: historyActor,
          actorUserId: historyActorUserId,
          actorRole: input.actorRole ?? 'CITIZEN',
          regionId: input.regionId,
          actionCode: input.isSimulated ? 'DISTRESS_SIMULATED_CREATED' : 'DISTRESS_REQUEST_SUBMITTED',
          isSimulated: inserted.is_simulated,
          metadata: {
            referenceCode: inserted.reference_code,
            categoryCode: input.categoryCode,
            urgencyLevel: input.urgencyLevel,
            tokenId: tokenRow.id,
            isSimulated: inserted.is_simulated,
            ...(input.actorRole === 'CITIZEN' && input.actorUserId ? { citizenUserId: input.actorUserId } : {})
          },
          correlationId: input.correlationId
        });

        await recordTransactionalAuditEvent(outbox, {
          aggregateType: 'request_access_token',
          aggregateId: tokenRow.id,
          actorType: historyActor,
          actorUserId: historyActorUserId,
          actorRole: input.actorRole ?? 'CITIZEN',
          regionId: input.regionId,
          actionCode: 'GUEST_TOKEN_ISSUED',
          isSimulated: inserted.is_simulated,
          metadata: {
            distressRequestId: inserted.id,
            tokenId: tokenRow.id,
            isSimulated: inserted.is_simulated,
            ...(input.actorRole === 'CITIZEN' && input.actorUserId ? { citizenUserId: input.actorUserId } : {})
          },
          correlationId: input.correlationId
        });

        return {
          requestId: inserted.id,
          referenceCode: inserted.reference_code,
          status: inserted.status,
          isSimulated: inserted.is_simulated,
          serverReceivedAt: inserted.created_at.toISOString(),
          expiresAt: tokenRow.expires_at.toISOString()
        };
      });
    },

    async authenticateGuestTokenWithLockout({
      referenceCode,
      trackingSecret,
      hmacKey,
      expectedRequestId,
      correlationId,
      now = new Date()
    }): Promise<AuthenticatedGuestTokenContext> {
      const dummyHash = hashGuestTrackingSecret('orbitra-dummy-timing-parity', hmacKey);

      return db.transaction().execute(async (trx) => {
        const dr = await trx
          .selectFrom('distress_requests')
          .select(['id', 'reference_code', 'region_id', 'is_simulated'])
          .where('reference_code', '=', referenceCode.trim().toUpperCase())
          .executeTakeFirst();

        const activeToken = dr
          ? await trx
              .selectFrom('request_access_tokens')
              .selectAll()
              .where('distress_request_id', '=', dr.id)
              .where('revoked_at', 'is', null)
              .forUpdate()
              .executeTakeFirst()
          : undefined;

        const targetHash = activeToken?.token_hash ?? dummyHash;
        const matched = verifyGuestTrackingSecret(trackingSecret, targetHash, hmacKey);

        if (activeToken?.locked_until && activeToken.locked_until.getTime() > now.getTime()) {
          throw AppError.tooManyRequests(
            'Tracking access is temporarily locked after repeated invalid attempts.'
          );
        }

        const requestMatches = !expectedRequestId || (dr && dr.id === expectedRequestId);
        const isNotExpired = activeToken ? activeToken.expires_at.getTime() > now.getTime() : false;

        if (!dr || !activeToken || !matched || !requestMatches || !isNotExpired) {
          if (dr && activeToken && !matched && requestMatches) {
            const nextFails = activeToken.failed_attempts + 1;
            let lockedUntil: Date | null = null;
            if (nextFails >= LOCKOUT_THRESHOLD) {
              const backoffMinutes = Math.min(MAX_LOCKOUT_MINUTES, 2 ** (nextFails - LOCKOUT_THRESHOLD));
              lockedUntil = new Date(now.getTime() + backoffMinutes * 60_000);
            }
            await trx
              .updateTable('request_access_tokens')
              .set({
                failed_attempts: nextFails,
                locked_until: lockedUntil
              })
              .where('id', '=', activeToken.id)
              .execute();

            if (lockedUntil) {
              await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
                aggregateType: 'request_access_token',
                aggregateId: activeToken.id,
                actorType: 'GUEST_TOKEN',
                actorTokenId: activeToken.id,
                actorRole: 'CITIZEN',
                regionId: dr.region_id,
                actionCode: 'GUEST_TOKEN_LOCKED',
                isSimulated: dr.is_simulated,
                metadata: {
                  distressRequestId: dr.id,
                  tokenId: activeToken.id,
                  failedAttempts: nextFails
                },
                correlationId
              });
              throw AppError.tooManyRequests(
                'Tracking access is temporarily locked after repeated invalid attempts.'
              );
            }
          }

          throw AppError.unauthorized('Invalid tracking reference code or secret.');
        }

        await trx
          .updateTable('request_access_tokens')
          .set({
            failed_attempts: 0,
            locked_until: null,
            last_used_at: now
          })
          .where('id', '=', activeToken.id)
          .execute();

        return {
          tokenId: activeToken.id,
          distressRequestId: dr.id,
          referenceCode: dr.reference_code,
          regionId: dr.region_id,
          isSimulated: dr.is_simulated,
          expiresAt: activeToken.expires_at
        };
      });
    },

    async getRedactedTrackView(requestId): Promise<DistressTrackRedactedResponse | null> {
      const row = await db
        .selectFrom('distress_requests as dr')
        .innerJoin('regions as r', 'r.id', 'dr.region_id')
        .innerJoin('districts as d', 'd.id', 'dr.district_id')
        .leftJoin('localities as l', 'l.id', 'dr.locality_id')
        .select([
          'dr.id',
          'dr.reference_code',
          'dr.status',
          'dr.is_simulated',
          'dr.category_code',
          'dr.effective_urgency_level',
          'dr.effective_affected_count',
          'dr.effective_water_depth_cm',
          'dr.anonymized_at',
          'dr.created_at',
          'dr.updated_at',
          'r.name_en as region_name',
          'd.name_en as district_name',
          'l.name_en as locality_name'
        ])
        .where('dr.id', '=', requestId)
        .executeTakeFirst();

      if (!row) return null;

      const activeLink = await db
        .selectFrom('incident_requests as ir')
        .innerJoin('incidents as i', 'i.id', 'ir.incident_id')
        .select(['i.status as incident_status'])
        .where('ir.distress_request_id', '=', requestId)
        .where('ir.link_status', '=', 'ACTIVE')
        .executeTakeFirst();

      const updates = await db
        .selectFrom('distress_request_updates')
        .select([
          'sequence_no',
          'actor_type',
          'update_note',
          'affected_count_delta',
          'resulting_effective_count',
          'created_at'
        ])
        .where('distress_request_id', '=', requestId)
        .orderBy('sequence_no', 'asc')
        .execute();

      const locationSummary = row.anonymized_at
        ? `${row.district_name} (Anonymized)`
        : row.locality_name
          ? `${row.locality_name}, ${row.district_name}`
          : row.district_name;

      return {
        requestId: row.id,
        referenceCode: row.reference_code,
        status: row.status,
        isSimulated: row.is_simulated,
        categoryCode: row.category_code as DistressRequestCategory,
        effectiveUrgencyLevel: row.effective_urgency_level,
        effectiveAffectedCount: row.effective_affected_count,
        effectiveWaterDepthCm: row.effective_water_depth_cm,
        regionName: row.region_name,
        districtName: row.district_name,
        locationSummary,
        assignmentStatusSummary: mapIncidentStatusToAssignmentSummary(activeLink?.incident_status),
        appendHistory: updates.map((u) => ({
          sequenceNo: u.sequence_no,
          actorType: u.actor_type,
          updateNote: u.update_note,
          affectedCountDelta: u.affected_count_delta,
          resultingEffectiveCount: u.resulting_effective_count,
          createdAt: u.created_at.toISOString()
        })),
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString()
      };
    },

    async appendDistressUpdate(input) {
      const now = input.now ?? new Date();
      return db.transaction().execute(async (trx) => {
        const locked = await trx
          .selectFrom('distress_requests')
          .selectAll()
          .where('id', '=', input.requestId)
          .forUpdate()
          .executeTakeFirst();

        if (!locked) {
          throw AppError.notFound('Distress request not found.');
        }

        if (input.expectedRegionId && locked.region_id !== input.expectedRegionId) {
          throw AppError.forbidden(
            'Requested resource falls outside caller assigned region(s).',
            STANDARD_ERROR_CODES.FORBIDDEN_REGION
          );
        }

        if (locked.status === 'CLOSED' || locked.status === 'DUPLICATE_CLOSED') {
          throw AppError.conflict(
            'Terminal closed distress requests cannot be updated.',
            'DISTRESS_REQUEST_CLOSED'
          );
        }

        if (locked.anonymized_at !== null) {
          throw AppError.conflict(
            'Anonymized distress requests cannot accept new updates.',
            'DISTRESS_REQUEST_ANONYMIZED'
          );
        }

        const delta = input.body.affectedCountDelta ?? 0;
        const nextCount = locked.effective_affected_count + delta;
        if (nextCount < 1 || nextCount > 5000) {
          throw AppError.unprocessable(
            'Resulting effective affectedCount must stay between 1 and 5000.'
          );
        }

        const nextWater =
          input.body.updatedWaterDepthCm !== undefined
            ? input.body.updatedWaterDepthCm
            : locked.effective_water_depth_cm;
        const nextUrgency =
          input.body.updatedUrgency !== undefined
            ? input.body.updatedUrgency
            : locked.effective_urgency_level;
        const nextSeq = locked.append_count + 1;
        const dbActorType = input.actorMode === 'GUEST' ? 'GUEST_TOKEN' : 'COORDINATOR';

        let insertedUpdate;
        try {
          insertedUpdate = await trx
            .insertInto('distress_request_updates')
            .values({
              distress_request_id: locked.id,
              is_simulated: locked.is_simulated,
              client_update_id: input.body.clientUpdateId,
              sequence_no: nextSeq,
              actor_type: dbActorType,
              actor_user_id: input.actorMode === 'COORDINATOR' ? input.actorUserId : null,
              actor_token_id: input.actorMode === 'GUEST' ? input.actorTokenId : null,
              update_note: input.body.updateNote,
              previous_effective_count: locked.effective_affected_count,
              affected_count_delta: delta,
              resulting_effective_count: nextCount,
              previous_water_depth_cm: locked.effective_water_depth_cm,
              updated_water_depth_cm: nextWater,
              previous_urgency: locked.effective_urgency_level,
              updated_urgency: nextUrgency,
              anonymized_at: null
            })
            .returning(['id', 'sequence_no', 'resulting_effective_count', 'updated_water_depth_cm', 'updated_urgency', 'created_at'])
            .executeTakeFirstOrThrow();
        } catch (err) {
          if (isPgUniqueViolation(err, 'uq_distress_request_updates_client_id')) {
            throw AppError.conflict(
              'Matching clientUpdateId was already processed after idempotency window expiry.',
              STANDARD_ERROR_CODES.DUPLICATE_SUBMISSION_EXPIRED
            );
          }
          throw err;
        }

        await trx
          .updateTable('distress_requests')
          .set({
            effective_affected_count: nextCount,
            effective_water_depth_cm: nextWater,
            effective_urgency_level: nextUrgency,
            append_count: nextSeq,
            updated_at: now
          })
          .where('id', '=', locked.id)
          .execute();

        // Extended active token refresh (Doc 03 §1.2): unlink requests capped at 180d, linked unclosed requests extend freely
        if (locked.closed_at === null) {
          const activeToken = await trx
            .selectFrom('request_access_tokens')
            .select(['id', 'expires_at'])
            .where('distress_request_id', '=', locked.id)
            .where('revoked_at', 'is', null)
            .executeTakeFirst();

          if (activeToken) {
            const activeIncidentLink = await trx
              .selectFrom('incident_requests')
              .select(['id'])
              .where('distress_request_id', '=', locked.id)
              .where('link_status', '=', 'ACTIVE')
              .executeTakeFirst();

            const nextExpiry = computeUnclosedTokenRefreshExpiry({
              requestCreatedAt: locked.created_at,
              closedAt: locked.closed_at,
              currentExpiresAt: activeToken.expires_at,
              isLinkedToActiveIncident: Boolean(activeIncidentLink),
              now
            });
            if (nextExpiry) {
              await trx
                .updateTable('request_access_tokens')
                .set({ expires_at: nextExpiry })
                .where('id', '=', activeToken.id)
                .execute();
            }
          }
        }

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'distress_request',
          aggregateId: locked.id,
          actorType: input.actorMode === 'GUEST' ? 'GUEST_TOKEN' : 'STAFF_USER',
          actorUserId: input.actorMode === 'COORDINATOR' ? input.actorUserId : null,
          actorTokenId: input.actorMode === 'GUEST' ? input.actorTokenId : null,
          actorRole: input.actorRole ?? 'CITIZEN',
          regionId: locked.region_id,
          actionCode: 'DISTRESS_REQUEST_APPENDED',
          isSimulated: locked.is_simulated,
          metadata: {
            sequenceNo: nextSeq,
            affectedCountDelta: delta,
            resultingEffectiveCount: nextCount,
            effectiveUrgencyLevel: nextUrgency,
            isSimulated: locked.is_simulated
          },
          correlationId: input.correlationId
        });

        return {
          updateId: insertedUpdate.id,
          distressRequestId: locked.id,
          sequenceNo: insertedUpdate.sequence_no,
          effectiveAffectedCount: insertedUpdate.resulting_effective_count,
          effectiveWaterDepthCm: insertedUpdate.updated_water_depth_cm,
          effectiveUrgencyLevel: insertedUpdate.updated_urgency ?? nextUrgency,
          createdAt: insertedUpdate.created_at.toISOString()
        };
      });
    },

    async getDistressScopeMeta(requestId) {
      const row = await db
        .selectFrom('distress_requests')
        .select(['id', 'region_id', 'is_simulated'])
        .where('id', '=', requestId)
        .executeTakeFirst();
      return row ? { id: row.id, regionId: row.region_id, isSimulated: row.is_simulated } : null;
    },

    async listCoordinatorDistressRequests({ regionIds, includeSimulated, cursor, limit }) {
      if (regionIds.length === 0) {
        return { items: [], nextCursor: null, hasMore: false };
      }

      let query = db
        .selectFrom('distress_requests as dr')
        .leftJoin('incident_requests as ir', (join) =>
          join.onRef('ir.distress_request_id', '=', 'dr.id').on('ir.link_status', '=', 'ACTIVE')
        )
        .select([
          'dr.id',
          'dr.reference_code',
          'dr.region_id',
          'dr.district_id',
          'dr.locality_id',
          'dr.is_simulated',
          'dr.category_code',
          'dr.status',
          'dr.affected_count',
          'dr.effective_affected_count',
          'dr.water_depth_cm',
          'dr.effective_water_depth_cm',
          'dr.urgency_level',
          'dr.effective_urgency_level',
          'dr.append_count',
          'dr.address_text',
          'dr.landmark_text',
          sql<number | null>`CASE WHEN dr.location_point IS NOT NULL THEN ST_X(dr.location_point) ELSE NULL END`.as('lng'),
          sql<number | null>`CASE WHEN dr.location_point IS NOT NULL THEN ST_Y(dr.location_point) ELSE NULL END`.as('lat'),
          'dr.gps_accuracy_m',
          'dr.contact_phone',
          'dr.contact_name',
          'dr.notes',
          'dr.suggested_priority_score',
          'dr.retention_anchor_at',
          'dr.anonymized_at',
          'dr.created_at',
          'ir.incident_id as active_incident_id'
        ])
        .where('dr.region_id', 'in', [...regionIds]);

      if (!includeSimulated) {
        query = query.where('dr.is_simulated', '=', false);
      }
      if (cursor) {
        query = query.where('dr.id', '>', cursor);
      }

      const rows = await query.orderBy('dr.id', 'asc').limit(limit + 1).execute();
      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      const nextCursor = hasMore ? sliced[sliced.length - 1]!.id : null;
      return {
        items: sliced.map(mapCoordinatorDistressRow),
        nextCursor,
        hasMore
      };
    },

    async getCoordinatorDistressDetail({ requestId, includeSimulated }) {
      let query = db
        .selectFrom('distress_requests as dr')
        .leftJoin('incident_requests as ir', (join) =>
          join.onRef('ir.distress_request_id', '=', 'dr.id').on('ir.link_status', '=', 'ACTIVE')
        )
        .select([
          'dr.id',
          'dr.reference_code',
          'dr.region_id',
          'dr.district_id',
          'dr.locality_id',
          'dr.is_simulated',
          'dr.category_code',
          'dr.status',
          'dr.affected_count',
          'dr.effective_affected_count',
          'dr.water_depth_cm',
          'dr.effective_water_depth_cm',
          'dr.urgency_level',
          'dr.effective_urgency_level',
          'dr.append_count',
          'dr.address_text',
          'dr.landmark_text',
          sql<number | null>`CASE WHEN dr.location_point IS NOT NULL THEN ST_X(dr.location_point) ELSE NULL END`.as('lng'),
          sql<number | null>`CASE WHEN dr.location_point IS NOT NULL THEN ST_Y(dr.location_point) ELSE NULL END`.as('lat'),
          'dr.gps_accuracy_m',
          'dr.contact_phone',
          'dr.contact_name',
          'dr.notes',
          'dr.suggested_priority_score',
          'dr.retention_anchor_at',
          'dr.anonymized_at',
          'dr.created_at',
          'ir.incident_id as active_incident_id'
        ])
        .where('dr.id', '=', requestId);

      if (!includeSimulated) {
        query = query.where('dr.is_simulated', '=', false);
      }

      const row = await query.executeTakeFirst();
      if (!row) return null;

      const updates = await db
        .selectFrom('distress_request_updates')
        .select([
          'sequence_no',
          'actor_type',
          'update_note',
          'affected_count_delta',
          'resulting_effective_count',
          'created_at'
        ])
        .where('distress_request_id', '=', requestId)
        .orderBy('sequence_no', 'asc')
        .execute();

      return {
        ...mapCoordinatorDistressRow(row),
        appendHistory: updates.map((u) => ({
          sequenceNo: u.sequence_no,
          actorType: u.actor_type,
          updateNote: u.update_note,
          affectedCountDelta: u.affected_count_delta,
          resultingEffectiveCount: u.resulting_effective_count,
          createdAt: u.created_at.toISOString()
        }))
      };
    },

    async revokeOrReissueGuestToken({
      requestId,
      reissue,
      reason,
      actorUserId,
      actorRole,
      newTokenHash,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const dr = await trx
          .selectFrom('distress_requests')
          .select(['id', 'region_id', 'is_simulated', 'created_at', 'closed_at', 'anonymized_at'])
          .where('id', '=', requestId)
          .forUpdate()
          .executeTakeFirst();

        if (!dr) return null;

        if (reissue && dr.anonymized_at !== null) {
          throw AppError.conflict(
            'Cannot reissue guest token for an anonymized distress request.',
            'DISTRESS_REQUEST_ANONYMIZED'
          );
        }

        const activeToken = await trx
          .selectFrom('request_access_tokens')
          .select(['id', 'expires_at'])
          .where('distress_request_id', '=', dr.id)
          .where('revoked_at', 'is', null)
          .forUpdate()
          .executeTakeFirst();

        const activeLink = reissue
          ? await trx
              .selectFrom('incident_requests')
              .select(['id'])
              .where('distress_request_id', '=', dr.id)
              .where('link_status', '=', 'ACTIVE')
              .executeTakeFirst()
          : undefined;

        let targetExpiry: Date | null = null;
        if (reissue) {
          if (!newTokenHash) {
            throw new Error('newTokenHash is required when reissue=true');
          }
          // Validate retention boundary BEFORE revoking any existing token so invalid post-closure reissue fails cleanly
          targetExpiry = computeReissueTokenExpiry({
            requestCreatedAt: dr.created_at,
            closedAt: dr.closed_at,
            previousExpiresAt: activeToken?.expires_at ?? null,
            isLinkedToActiveIncident: Boolean(activeLink),
            now
          });
        }

        let revoked = false;
        if (activeToken) {
          await trx
            .updateTable('request_access_tokens')
            .set({ revoked_at: now })
            .where('id', '=', activeToken.id)
            .execute();
          revoked = true;
        }

        let newTokenId: string | null = null;
        let expiresAt: string | null = null;

        if (reissue && targetExpiry) {
          const inserted = await trx
            .insertInto('request_access_tokens')
            .values({
              distress_request_id: dr.id,
              is_simulated: dr.is_simulated,
              token_hash: newTokenHash!,
              replaces_token_id: activeToken?.id ?? null,
              created_at: now,
              expires_at: targetExpiry
            })
            .returning(['id', 'expires_at'])
            .executeTakeFirstOrThrow();

          newTokenId = inserted.id;
          expiresAt = inserted.expires_at.toISOString();
        }

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'request_access_token',
          aggregateId: newTokenId ?? activeToken?.id ?? dr.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: dr.region_id,
          actionCode: 'GUEST_TOKEN_REVOKED_REISSUED',
          isSimulated: dr.is_simulated,
          metadata: {
            distressRequestId: dr.id,
            oldTokenId: activeToken?.id ?? null,
            newTokenId,
            reissue,
            reason: reason ?? null,
            isSimulated: dr.is_simulated
          },
          correlationId
        });

        return {
          revoked,
          reissued: reissue,
          expiresAt,
          regionId: dr.region_id,
          isSimulated: dr.is_simulated
        };
      });
    },

    async anonymizeEligibleDistressRequests({
      piiRetentionDays = 90,
      unlinkedAbandonedDays = 180,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const abandonedCutoff = new Date(now.getTime() - unlinkedAbandonedDays * DAY_MS);

        // 1. Close abandoned unlinked inactive requests after UNLINKED_ABANDONED_DAYS (180d default)
        const abandonedRows = await trx
          .selectFrom('distress_requests as dr')
          .select(['dr.id', 'dr.region_id', 'dr.is_simulated', 'dr.status'])
          .where('dr.status', 'in', ['RECEIVED', 'UNDER_REVIEW', 'ASSIGNED', 'IN_PROGRESS'])
          .where('dr.updated_at', '<=', abandonedCutoff)
          .where(({ not, exists, selectFrom }) =>
            not(
              exists(
                selectFrom('incident_requests as ir')
                  .select('ir.id')
                  .whereRef('ir.distress_request_id', '=', 'dr.id')
                  .where('ir.link_status', '=', 'ACTIVE')
              )
            )
          )
          .forUpdate()
          .execute();

        const tokenClosureExpiry = computeClosureTokenExpiry(now);
        for (const ab of abandonedRows) {
          await trx
            .updateTable('distress_requests')
            .set({
              status: 'CLOSED',
              closed_at: now,
              retention_anchor_at: now,
              updated_at: now
            })
            .where('id', '=', ab.id)
            .execute();

          await trx
            .updateTable('request_access_tokens')
            .set({ expires_at: tokenClosureExpiry })
            .where('distress_request_id', '=', ab.id)
            .where('revoked_at', 'is', null)
            .execute();

          await trx
            .insertInto('request_status_history')
            .values({
              distress_request_id: ab.id,
              is_simulated: ab.is_simulated,
              from_status: ab.status,
              to_status: 'CLOSED',
              actor_type: 'SYSTEM_WORKER',
              actor_user_id: null,
              actor_token_id: null,
              reason_code: 'UNLINKED_ABANDONED_TTL'
            })
            .execute();
        }

        // 2. Scrub eligible requests >= piiRetentionDays past retention_anchor_at
        const eligibleCutoff = new Date(now.getTime() - piiRetentionDays * DAY_MS);
        const eligibleRows = await trx
          .selectFrom('distress_requests')
          .select(['id', 'region_id', 'is_simulated'])
          .where('anonymized_at', 'is', null)
          .where('retention_anchor_at', 'is not', null)
          .where('retention_anchor_at', '<=', eligibleCutoff)
          .forUpdate()
          .execute();

        const outbox = createKyselyAuditOutboxRepo(trx);
        for (const row of eligibleRows) {
          await trx
            .updateTable('distress_requests')
            .set({
              address_text: null,
              landmark_text: null,
              location_point: null,
              gps_accuracy_m: null,
              contact_phone: null,
              contact_name: null,
              notes: null,
              anonymized_at: now,
              updated_at: now
            })
            .where('id', '=', row.id)
            .execute();

          await trx
            .updateTable('distress_request_updates')
            .set({
              update_note: null,
              anonymized_at: now
            })
            .where('distress_request_id', '=', row.id)
            .where('anonymized_at', 'is', null)
            .execute();

          await trx
            .updateTable('request_location_history')
            .set({
              previous_point: null,
              new_point: null,
              anonymized_at: now
            })
            .where('distress_request_id', '=', row.id)
            .where('anonymized_at', 'is', null)
            .execute();

          // Revoke lingering active tokens WITHOUT deleting any request_access_tokens rows (Blocker 2)
          await trx
            .updateTable('request_access_tokens')
            .set({ revoked_at: now })
            .where('distress_request_id', '=', row.id)
            .where('revoked_at', 'is', null)
            .execute();

          await recordTransactionalAuditEvent(outbox, {
            aggregateType: 'distress_request',
            aggregateId: row.id,
            actorType: 'SYSTEM_WORKER',
            actorRole: 'SYSTEM_WORKER',
            regionId: row.region_id,
            actionCode: 'DISTRESS_PII_ANONYMIZED',
            isSimulated: row.is_simulated,
            metadata: { piiRetentionDays, isSimulated: row.is_simulated },
            correlationId
          });
        }

        return {
          abandonedClosedCount: abandonedRows.length,
          anonymizedRequestCount: eligibleRows.length
        };
      });
    }
  };
}
