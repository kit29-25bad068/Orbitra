import { sql, type Kysely, type Transaction } from 'kysely';
import {
  ALLOWED_INCIDENT_STATUS_TRANSITIONS,
  scoreToPriorityBand,
  type DistressRequestStatus,
  type DuplicateSuggestionItem,
  type IncidentHazardCategory,
  type IncidentRelationshipType,
  type IncidentStatus,
  type IncidentSummary,
  type PriorityBand
} from '@orbitra/shared';
import type { Phase2Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { createKyselyAuditOutboxRepo, recordTransactionalAuditEvent } from '../audit/index.js';
import { generateGuestReferenceCode } from '../auth/index.js';
import {
  computeClosureTokenExpiry,
  computeUnclosedTokenRefreshExpiry
} from '../distress/index.js';
import { buildPriorityAuditMetadata, evaluateIncidentPriority } from '../prioritization/index.js';
import type { IncidentsRepository } from './incidentsRepoTypes.js';

async function refreshActiveTokenOnIncidentLink(
  trx: Transaction<Phase2Database>,
  distressRequestId: string,
  requestCreatedAt: Date,
  closedAt: Date | null,
  now: Date
): Promise<void> {
  if (closedAt !== null) return;
  const activeToken = await trx
    .selectFrom('request_access_tokens')
    .select(['id', 'expires_at'])
    .where('distress_request_id', '=', distressRequestId)
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  if (!activeToken) return;
  const nextExpiry = computeUnclosedTokenRefreshExpiry({
    requestCreatedAt,
    closedAt,
    currentExpiresAt: activeToken.expires_at,
    isLinkedToActiveIncident: true,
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

function mapIncidentSummaryRow(row: {
  id: string;
  incident_code: string;
  region_id: string;
  district_id: string;
  is_simulated: boolean;
  title: string;
  hazard_category: IncidentHazardCategory;
  status: IncidentStatus;
  suggested_priority_score: number;
  effective_priority_score: number;
  priority_band: PriorityBand;
  resolved_at: Date | null;
  closed_at: Date | null;
  version: number;
  linked_request_count?: number;
}): IncidentSummary {
  return {
    id: row.id,
    incidentCode: row.incident_code,
    regionId: row.region_id,
    districtId: row.district_id,
    isSimulated: row.is_simulated,
    title: row.title,
    hazardCategory: row.hazard_category,
    status: row.status,
    suggestedPriorityScore: row.suggested_priority_score,
    effectivePriorityScore: row.effective_priority_score,
    priorityBand: row.priority_band,
    resolvedAt: row.resolved_at ? row.resolved_at.toISOString() : null,
    closedAt: row.closed_at ? row.closed_at.toISOString() : null,
    version: row.version,
    ...(row.linked_request_count !== undefined ? { linkedRequestCount: Number(row.linked_request_count) } : {})
  };
}

async function recomputeIncidentCentroidAndPriority(
  trx: Transaction<Phase2Database>,
  incidentId: string
): Promise<void> {
  const agg = await trx
    .selectFrom('incident_requests as ir')
    .innerJoin('distress_requests as dr', 'dr.id', 'ir.distress_request_id')
    .select([
      sql<number | null>`MAX(dr.suggested_priority_score)`.as('max_score'),
      sql<number>`COUNT(ir.id)::int`.as('cnt'),
      sql<number>`COALESCE(SUM(dr.effective_affected_count), 0)::int`.as('total_people'),
      sql<boolean>`COALESCE(BOOL_OR(dr.has_medical_need OR dr.effective_urgency_level = 'CRITICAL'), FALSE)`.as('med_or_crit'),
      sql<boolean>`COALESCE(BOOL_OR(dr.has_infant OR dr.has_elderly OR dr.has_mobility_need), FALSE)`.as('vuln')
    ])
    .where('ir.incident_id', '=', incidentId)
    .where('ir.link_status', '=', 'ACTIVE')
    .executeTakeFirst();

  const evaluated = evaluateIncidentPriority({
    maxHouseholdScore: Math.max(0, Math.min(100, Number(agg?.max_score ?? 25))),
    householdCount: Number(agg?.cnt ?? 0),
    totalAffectedPeople: Number(agg?.total_people ?? 0),
    hasMedicalOrCritical: Boolean(agg?.med_or_crit),
    hasVulnerableHousehold: Boolean(agg?.vuln)
  });
  const factorsJson = JSON.stringify(evaluated.factors);

  await sql`
    UPDATE incidents
    SET centroid_point = (
          SELECT ST_Centroid(ST_Collect(dr.location_point))
          FROM incident_requests ir
          JOIN distress_requests dr ON dr.id = ir.distress_request_id
          WHERE ir.incident_id = ${incidentId}
            AND ir.link_status = 'ACTIVE'
            AND dr.location_point IS NOT NULL
        ),
        suggested_priority_score = ${evaluated.score},
        effective_priority_score = ${evaluated.score},
        priority_band = ${evaluated.band}::priority_band,
        priority_factors_json = ${factorsJson}::jsonb,
        updated_at = now()
    WHERE id = ${incidentId}
  `.execute(trx);
}

export function createKyselyIncidentsRepo(db: Kysely<Phase2Database>): IncidentsRepository {
  return {
    async listIncidents({ regionIds, includeSimulated, cursor, limit }) {
      if (regionIds.length === 0) {
        return { items: [], nextCursor: null, hasMore: false };
      }

      let query = db
        .selectFrom('incidents as i')
        .select([
          'i.id',
          'i.incident_code',
          'i.region_id',
          'i.district_id',
          'i.is_simulated',
          'i.title',
          'i.hazard_category',
          'i.status',
          'i.suggested_priority_score',
          'i.effective_priority_score',
          'i.priority_band',
          'i.resolved_at',
          'i.closed_at',
          'i.version',
          sql<number>`(SELECT count(*)::int FROM incident_requests ir WHERE ir.incident_id = i.id AND ir.link_status = 'ACTIVE')`.as(
            'linked_request_count'
          )
        ])
        .where('i.region_id', 'in', [...regionIds]);

      if (!includeSimulated) {
        query = query.where('i.is_simulated', '=', false);
      }
      if (cursor) {
        query = query.where('i.id', '>', cursor);
      }

      const rows = await query.orderBy('i.id', 'asc').limit(limit + 1).execute();
      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      return {
        items: sliced.map(mapIncidentSummaryRow),
        nextCursor: hasMore ? sliced[sliced.length - 1]!.id : null,
        hasMore
      };
    },

    async getIncidentScopeMeta(incidentId) {
      const row = await db
        .selectFrom('incidents')
        .select(['id', 'region_id', 'is_simulated'])
        .where('id', '=', incidentId)
        .executeTakeFirst();
      return row ? { id: row.id, regionId: row.region_id, isSimulated: row.is_simulated } : null;
    },

    async getIncidentSummary({ incidentId, includeSimulated }) {
      let query = db
        .selectFrom('incidents as i')
        .select([
          'i.id',
          'i.incident_code',
          'i.region_id',
          'i.district_id',
          'i.is_simulated',
          'i.title',
          'i.hazard_category',
          'i.status',
          'i.suggested_priority_score',
          'i.effective_priority_score',
          'i.priority_band',
          'i.resolved_at',
          'i.closed_at',
          'i.version',
          sql<number>`(SELECT count(*)::int FROM incident_requests ir WHERE ir.incident_id = i.id AND ir.link_status = 'ACTIVE')`.as(
            'linked_request_count'
          )
        ])
        .where('i.id', '=', incidentId);

      if (!includeSimulated) {
        query = query.where('i.is_simulated', '=', false);
      }

      const row = await query.executeTakeFirst();
      return row ? mapIncidentSummaryRow(row) : null;
    },

    async createIncident({
      regionId,
      districtId,
      title,
      hazardCategory,
      isSimulated,
      distressRequestIds,
      actorUserId,
      actorRole,
      correlationId
    }) {
      const uniqueIds = Array.from(new Set(distressRequestIds)).sort();

      return db.transaction().execute(async (trx) => {
        const dist = await trx
          .selectFrom('districts as d')
          .innerJoin('regions as r', 'r.id', 'd.region_id')
          .select(['r.code as region_code'])
          .where('d.id', '=', districtId)
          .where('d.region_id', '=', regionId)
          .where('d.is_active', '=', true)
          .where('r.is_active', '=', true)
          .executeTakeFirst();

        if (!dist) {
          throw AppError.unprocessable('regionId and districtId do not match an active region/district.');
        }

        // Lock target distress requests in deterministic ORDER BY id ASC
        const targetRequests = await trx
          .selectFrom('distress_requests')
          .selectAll()
          .where('id', 'in', uniqueIds)
          .orderBy('id', 'asc')
          .forUpdate()
          .execute();

        if (targetRequests.length !== uniqueIds.length) {
          throw AppError.notFound('One or more referenced distressRequestIds do not exist.');
        }

        for (const reqRow of targetRequests) {
          if (reqRow.region_id !== regionId) {
            throw AppError.forbidden(
              'Cannot link distress requests belonging to a different region.',
              'FORBIDDEN_REGION'
            );
          }
          if (reqRow.is_simulated !== isSimulated) {
            throw AppError.conflict(
              'Cannot mix simulated and real distress requests in the same incident.'
            );
          }
          if (reqRow.status === 'CLOSED' || reqRow.status === 'DUPLICATE_CLOSED') {
            throw AppError.conflict('Cannot create an incident from already closed distress requests.');
          }
        }

        const existingActive = await trx
          .selectFrom('incident_requests')
          .select(['distress_request_id'])
          .where('distress_request_id', 'in', uniqueIds)
          .where('link_status', '=', 'ACTIVE')
          .executeTakeFirst();

        if (existingActive) {
          throw AppError.conflict(
            'One or more distress requests are already actively linked to an incident.',
            'DISTRESS_ALREADY_LINKED'
          );
        }

        const maxScore = Math.max(...targetRequests.map((r) => r.suggested_priority_score), 20);
        const priorityBand = scoreToPriorityBand(maxScore);
        const incidentCode = generateGuestReferenceCode(dist.region_code).replace(/^ORB-/, 'INC-');

        const inserted = await trx
          .insertInto('incidents')
          .values({
            incident_code: incidentCode,
            region_id: regionId,
            district_id: districtId,
            is_simulated: isSimulated,
            title,
            hazard_category: hazardCategory,
            status: 'OPEN',
            centroid_point: null,
            suggested_priority_score: maxScore,
            effective_priority_score: maxScore,
            priority_band: priorityBand,
            priority_factors_json: {
              source: 'deterministic_baseline',
              linkedRequestCount: targetRequests.length,
              maxDistressScore: maxScore
            },
            version: 1,
            created_by: actorUserId,
            resolved_at: null,
            closed_at: null
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        for (const reqRow of targetRequests) {
          await trx
            .insertInto('incident_requests')
            .values({
              incident_id: inserted.id,
              distress_request_id: reqRow.id,
              region_id: regionId,
              is_simulated: isSimulated,
              link_status: 'ACTIVE',
              linked_by: actorUserId
            })
            .execute();

          if (reqRow.status === 'RECEIVED') {
            await trx
              .updateTable('distress_requests')
              .set({ status: 'UNDER_REVIEW', retention_anchor_at: null, updated_at: new Date() })
              .where('id', '=', reqRow.id)
              .execute();

            await trx
              .insertInto('request_status_history')
              .values({
                distress_request_id: reqRow.id,
                is_simulated: isSimulated,
                from_status: 'RECEIVED',
                to_status: 'UNDER_REVIEW',
                actor_type: 'STAFF_USER',
                actor_user_id: actorUserId,
                actor_token_id: null,
                reason_code: 'INCIDENT_CREATED'
              })
              .execute();
          } else if (reqRow.retention_anchor_at !== null && reqRow.anonymized_at === null) {
            await trx
              .updateTable('distress_requests')
              .set({ retention_anchor_at: null, updated_at: new Date() })
              .where('id', '=', reqRow.id)
              .execute();
          }

          await refreshActiveTokenOnIncidentLink(
            trx,
            reqRow.id,
            reqRow.created_at,
            reqRow.closed_at,
            new Date()
          );
        }

        await recomputeIncidentCentroidAndPriority(trx, inserted.id);

        await trx
          .insertInto('incident_status_history')
          .values({
            incident_id: inserted.id,
            is_simulated: isSimulated,
            from_status: null,
            to_status: 'OPEN',
            actor_type: 'STAFF_USER',
            actor_user_id: actorUserId,
            reason_code: isSimulated ? 'SIMULATED_INCIDENT_CREATED' : 'INCIDENT_CREATED'
          })
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'incident',
          aggregateId: inserted.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId,
          actionCode: 'INCIDENT_CREATED',
          isSimulated,
          metadata: {
            incidentCode: inserted.incident_code,
            hazardCategory,
            linkedCount: targetRequests.length,
            isSimulated
          },
          correlationId
        });

        return mapIncidentSummaryRow({
          ...inserted,
          linked_request_count: targetRequests.length
        });
      });
    },

    async patchIncidentStatus({
      incidentId,
      targetStatus,
      expectedVersion,
      reasonCode,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        // Lock Order 1: incidents FOR UPDATE
        const locked = await trx
          .selectFrom('incidents')
          .selectAll()
          .where('id', '=', incidentId)
          .forUpdate()
          .executeTakeFirst();

        if (!locked) {
          throw AppError.notFound('Incident not found.');
        }

        if (locked.version !== expectedVersion) {
          throw AppError.conflict('Incident version conflict; refresh and retry.');
        }

        const allowed = ALLOWED_INCIDENT_STATUS_TRANSITIONS[locked.status];
        if (!allowed.includes(targetStatus)) {
          throw AppError.conflict(
            `Invalid incident transition ${locked.status} -> ${targetStatus}.`
          );
        }

        // Lock Order 2: incident_requests ORDER BY id ASC FOR UPDATE
        const links = await trx
          .selectFrom('incident_requests')
          .select(['id', 'distress_request_id', 'link_status'])
          .where('incident_id', '=', locked.id)
          .where('link_status', '=', 'ACTIVE')
          .orderBy('id', 'asc')
          .forUpdate()
          .execute();

        if (targetStatus === 'DUPLICATE_CLOSED' && links.length > 0) {
          throw AppError.conflict(
            'Unlink or move active household requests before marking an incident DUPLICATE_CLOSED.'
          );
        }

        const activeRequestIds = links.map((l) => l.distress_request_id).sort();
        // Lock Order 3: distress_requests ORDER BY id ASC FOR UPDATE
        const lockedRequests =
          activeRequestIds.length > 0
            ? await trx
                .selectFrom('distress_requests')
                .select(['id', 'status', 'closed_at'])
                .where('id', 'in', activeRequestIds)
                .orderBy('id', 'asc')
                .forUpdate()
                .execute()
            : [];

        const isTerminal =
          targetStatus === 'CLOSED' ||
          targetStatus === 'INVALID' ||
          targetStatus === 'DUPLICATE_CLOSED';
        const nextResolvedAt =
          targetStatus === 'RESOLVED'
            ? now
            : targetStatus === 'IN_PROGRESS'
              ? null // Reopen RESOLVED -> IN_PROGRESS resets resolved_at to satisfy DB CHECK
              : locked.resolved_at;
        const nextClosedAt = isTerminal ? now : null;
        const nextVersion = locked.version + 1;

        const updated = await trx
          .updateTable('incidents')
          .set({
            status: targetStatus,
            resolved_at: nextResolvedAt,
            closed_at: nextClosedAt,
            version: nextVersion,
            updated_at: now
          })
          .where('id', '=', locked.id)
          .returningAll()
          .executeTakeFirstOrThrow();

        // Update linked active distress requests cleanly
        const tokenClosureExpiry = computeClosureTokenExpiry(now);
        for (const reqRow of lockedRequests) {
          let nextDistressStatus: DistressRequestStatus = reqRow.status;
          let nextReqClosedAt = reqRow.closed_at;
          let nextRetentionAnchor: Date | null | undefined;

          if (targetStatus === 'IN_PROGRESS' && reqRow.status !== 'CLOSED' && reqRow.status !== 'DUPLICATE_CLOSED') {
            nextDistressStatus = 'IN_PROGRESS';
            nextReqClosedAt = null;
            nextRetentionAnchor = null;
          } else if (targetStatus === 'RESOLVED' && reqRow.status !== 'CLOSED' && reqRow.status !== 'DUPLICATE_CLOSED') {
            nextDistressStatus = 'COMPLETED';
            nextRetentionAnchor = null; // Stays NULL on RESOLVED until CLOSED (Doc 03 §3.2)
          } else if (isTerminal) {
            nextDistressStatus = 'CLOSED';
            nextReqClosedAt = now;
            nextRetentionAnchor = now; // Stamp anchor upon closure ONLY on actively linked rows
          }

          const shouldUpdateReq =
            nextDistressStatus !== reqRow.status ||
            nextRetentionAnchor !== undefined ||
            nextReqClosedAt !== reqRow.closed_at;

          if (shouldUpdateReq) {
            await trx
              .updateTable('distress_requests')
              .set({
                status: nextDistressStatus,
                closed_at: nextReqClosedAt,
                ...(nextRetentionAnchor !== undefined ? { retention_anchor_at: nextRetentionAnchor } : {}),
                updated_at: now
              })
              .where('id', '=', reqRow.id)
              .execute();

            if (nextDistressStatus !== reqRow.status) {
              await trx
                .insertInto('request_status_history')
                .values({
                  distress_request_id: reqRow.id,
                  is_simulated: locked.is_simulated,
                  from_status: reqRow.status,
                  to_status: nextDistressStatus,
                  actor_type: 'STAFF_USER',
                  actor_user_id: actorUserId,
                  actor_token_id: null,
                  reason_code: `INCIDENT_${targetStatus}`
                })
                .execute();
            }
          }

          if (isTerminal) {
            // Lock token expiry to exact closed_at + 30 days rule (Doc 03 §1.2)
            await trx
              .updateTable('request_access_tokens')
              .set({ expires_at: tokenClosureExpiry })
              .where('distress_request_id', '=', reqRow.id)
              .where('revoked_at', 'is', null)
              .execute();
          }
        }

        await trx
          .insertInto('incident_status_history')
          .values({
            incident_id: locked.id,
            is_simulated: locked.is_simulated,
            from_status: locked.status,
            to_status: targetStatus,
            actor_type: 'STAFF_USER',
            actor_user_id: actorUserId,
            reason_code: reasonCode ?? `TRANSITION_${targetStatus}`
          })
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'incident',
          aggregateId: locked.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: locked.region_id,
          actionCode: 'INCIDENT_STATUS_CHANGED',
          isSimulated: locked.is_simulated,
          metadata: {
            fromStatus: locked.status,
            toStatus: targetStatus,
            version: nextVersion,
            reasonCode: reasonCode ?? null,
            isSimulated: locked.is_simulated
          },
          correlationId
        });

        return mapIncidentSummaryRow({
          ...updated,
          linked_request_count: lockedRequests.length
        });
      });
    },

    async verifyIncident({
      incidentId,
      verificationMethod,
      notes,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const locked = await trx
          .selectFrom('incidents')
          .selectAll()
          .where('id', '=', incidentId)
          .forUpdate()
          .executeTakeFirst();

        if (!locked) {
          throw AppError.notFound('Incident not found.');
        }

        if (
          locked.status === 'CLOSED' ||
          locked.status === 'INVALID' ||
          locked.status === 'DUPLICATE_CLOSED'
        ) {
          throw AppError.conflict('Terminal closed incidents cannot be verified.');
        }

        await trx
          .insertInto('incident_verifications')
          .values({
            incident_id: locked.id,
            is_simulated: locked.is_simulated,
            verified_by: actorUserId,
            verification_method: verificationMethod,
            notes: notes ?? null,
            verified_at: now
          })
          .execute();

        let current = locked;
        if (locked.status === 'OPEN') {
          current = await trx
            .updateTable('incidents')
            .set({
              status: 'VERIFIED',
              version: locked.version + 1,
              updated_at: now
            })
            .where('id', '=', locked.id)
            .returningAll()
            .executeTakeFirstOrThrow();

          await trx
            .insertInto('incident_status_history')
            .values({
              incident_id: locked.id,
              is_simulated: locked.is_simulated,
              from_status: 'OPEN',
              to_status: 'VERIFIED',
              actor_type: 'STAFF_USER',
              actor_user_id: actorUserId,
              reason_code: 'VERIFIED_BY_COORDINATOR'
            })
            .execute();
        }

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'incident',
          aggregateId: locked.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: locked.region_id,
          actionCode: 'INCIDENT_VERIFIED',
          isSimulated: locked.is_simulated,
          metadata: {
            verificationMethod,
            newStatus: current.status,
            version: current.version,
            isSimulated: locked.is_simulated
          },
          correlationId
        });

        const countRow = await trx
          .selectFrom('incident_requests')
          .select(sql<number>`count(*)::int`.as('cnt'))
          .where('incident_id', '=', current.id)
          .where('link_status', '=', 'ACTIVE')
          .executeTakeFirst();

        return mapIncidentSummaryRow({
          ...current,
          linked_request_count: Number(countRow?.cnt ?? 0)
        });
      });
    },

    async getDuplicateSuggestions({ incidentId, includeSimulated, radiusMeters = 1000 }) {
      const target = await db
        .selectFrom('incidents')
        .select(['id', 'region_id', 'is_simulated', 'hazard_category', 'centroid_point'])
        .where('id', '=', incidentId)
        .executeTakeFirst();

      if (!target || (target.is_simulated && !includeSimulated)) {
        return null;
      }

      // Refresh advisory spatial clustering suggestions when target has a centroid_point (DB-08, ST_DWithin)
      if (target.centroid_point !== null) {
        const candidates = await sql<{ id: string; hazard_category: string; distance_m: number }>`
          SELECT other.id, other.hazard_category,
                 ST_Distance(other.centroid_point::geography, target.centroid_point::geography) AS distance_m
          FROM incidents other
          JOIN incidents target ON target.id = ${target.id}
          WHERE other.id <> target.id
            AND other.region_id = target.region_id
            AND other.is_simulated = target.is_simulated
            AND other.status IN ('OPEN', 'VERIFIED', 'IN_PROGRESS')
            AND other.centroid_point IS NOT NULL
            AND ST_DWithin(other.centroid_point::geography, target.centroid_point::geography, ${radiusMeters})
        `.execute(db);

        for (const cand of candidates.rows) {
          const sameHazard = cand.hazard_category === target.hazard_category;
          const distFactor = Math.max(0, 1 - Number(cand.distance_m) / Math.max(1, radiusMeters));
          const score = Number(Math.min(0.9999, Math.max(0.25, distFactor * 0.7 + (sameHazard ? 0.25 : 0.05))).toFixed(4));
          const relType: IncidentRelationshipType = sameHazard && score >= 0.7 ? 'POTENTIAL_DUPLICATE' : 'RELATED_CLUSTER';

          await sql`
            INSERT INTO incident_relationships (
              incident_id, related_incident_id, region_id, is_simulated,
              relationship_type, similarity_score, suggestion_status
            ) VALUES (
              ${target.id < cand.id ? target.id : cand.id},
              ${target.id < cand.id ? cand.id : target.id},
              ${target.region_id},
              ${target.is_simulated},
              ${relType}::incident_relationship_type,
              ${score},
              'PENDING'
            )
            ON CONFLICT ((LEAST(incident_id, related_incident_id)), (GREATEST(incident_id, related_incident_id)), relationship_type)
            DO NOTHING
          `.execute(db);
        }
      }

      const relRows = await sql<{
        related_id: string;
        relationship_type: IncidentRelationshipType;
        similarity_score: string | number;
        suggestion_status: 'PENDING' | 'CONFIRMED' | 'DISMISSED';
        incident_code: string;
        title: string;
      }>`
        SELECT
          CASE WHEN r.incident_id = ${incidentId} THEN r.related_incident_id ELSE r.incident_id END AS related_id,
          r.relationship_type,
          r.similarity_score,
          r.suggestion_status,
          other.incident_code,
          other.title
        FROM incident_relationships r
        JOIN incidents other
          ON other.id = CASE WHEN r.incident_id = ${incidentId} THEN r.related_incident_id ELSE r.incident_id END
        WHERE (r.incident_id = ${incidentId} OR r.related_incident_id = ${incidentId})
          AND r.region_id = ${target.region_id}
          AND r.is_simulated = ${target.is_simulated}
        ORDER BY r.similarity_score DESC, r.created_at DESC
      `.execute(db);

      return relRows.rows.map((r): DuplicateSuggestionItem => ({
        relatedIncidentId: r.related_id,
        relationshipType: r.relationship_type,
        similarityScore: Number(r.similarity_score),
        suggestionStatus: r.suggestion_status,
        relatedIncidentCode: r.incident_code,
        relatedIncidentTitle: r.title
      }));
    },

    async linkDistressRequest({
      incidentId,
      distressRequestId,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const inc = await trx
          .selectFrom('incidents')
          .select(['id', 'region_id', 'is_simulated', 'status'])
          .where('id', '=', incidentId)
          .forUpdate()
          .executeTakeFirst();

        if (!inc) throw AppError.notFound('Incident not found.');
        if (inc.status === 'CLOSED' || inc.status === 'INVALID' || inc.status === 'DUPLICATE_CLOSED') {
          throw AppError.conflict('Cannot link distress requests to a closed incident.');
        }

        const dr = await trx
          .selectFrom('distress_requests')
          .select(['id', 'region_id', 'is_simulated', 'status', 'created_at', 'closed_at', 'retention_anchor_at', 'anonymized_at'])
          .where('id', '=', distressRequestId)
          .forUpdate()
          .executeTakeFirst();

        if (!dr) throw AppError.notFound('Distress request not found.');
        if (dr.region_id !== inc.region_id) {
          throw AppError.forbidden(
            'Cannot link distress request from another region.',
            'FORBIDDEN_REGION'
          );
        }
        if (dr.is_simulated !== inc.is_simulated) {
          throw AppError.conflict('Cannot mix real and simulated distress requests in an incident.');
        }
        if (dr.status === 'CLOSED' || dr.status === 'DUPLICATE_CLOSED') {
          throw AppError.conflict('Closed distress requests cannot be linked.');
        }

        // Check if actively linked to ANY incident (partial unique uq_incident_requests_active_distress)
        const activeOther = await trx
          .selectFrom('incident_requests')
          .select(['id', 'incident_id'])
          .where('distress_request_id', '=', dr.id)
          .where('link_status', '=', 'ACTIVE')
          .executeTakeFirst();

        if (activeOther) {
          throw AppError.conflict(
            'Distress request is already actively linked to an incident.',
            'DISTRESS_ALREADY_LINKED'
          );
        }

        // Re-link conflict resolution (Doc 04 §2.1 Conflict #7): reactivate previously UNLINKED row if present
        const priorSamePair = await trx
          .selectFrom('incident_requests')
          .select(['id'])
          .where('incident_id', '=', inc.id)
          .where('distress_request_id', '=', dr.id)
          .where('region_id', '=', inc.region_id)
          .where('is_simulated', '=', inc.is_simulated)
          .executeTakeFirst();

        let relinked = false;
        if (priorSamePair) {
          await trx
            .updateTable('incident_requests')
            .set({
              link_status: 'ACTIVE',
              linked_by: actorUserId,
              linked_at: now,
              unlinked_by: null,
              unlinked_at: null,
              unlink_reason: null
            })
            .where('id', '=', priorSamePair.id)
            .execute();
          relinked = true;
        } else {
          await trx
            .insertInto('incident_requests')
            .values({
              incident_id: inc.id,
              distress_request_id: dr.id,
              region_id: inc.region_id,
              is_simulated: inc.is_simulated,
              link_status: 'ACTIVE',
              linked_by: actorUserId,
              linked_at: now
            })
            .execute();
        }

        if (dr.status === 'RECEIVED') {
          await trx
            .updateTable('distress_requests')
            .set({ status: 'UNDER_REVIEW', retention_anchor_at: null, updated_at: now })
            .where('id', '=', dr.id)
            .execute();
          await trx
            .insertInto('request_status_history')
            .values({
              distress_request_id: dr.id,
              is_simulated: inc.is_simulated,
              from_status: 'RECEIVED',
              to_status: 'UNDER_REVIEW',
              actor_type: 'STAFF_USER',
              actor_user_id: actorUserId,
              actor_token_id: null,
              reason_code: relinked ? 'INCIDENT_RELINKED' : 'INCIDENT_LINKED'
            })
            .execute();
        } else if (dr.retention_anchor_at !== null && dr.anonymized_at === null) {
          await trx
            .updateTable('distress_requests')
            .set({ retention_anchor_at: null, updated_at: now })
            .where('id', '=', dr.id)
            .execute();
        }

        await refreshActiveTokenOnIncidentLink(trx, dr.id, dr.created_at, dr.closed_at, now);

        await recomputeIncidentCentroidAndPriority(trx, inc.id);

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'incident_request',
          aggregateId: inc.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: inc.region_id,
          actionCode: relinked ? 'INCIDENT_REQUEST_RELINKED' : 'INCIDENT_REQUEST_LINKED',
          isSimulated: inc.is_simulated,
          metadata: {
            incidentId: inc.id,
            distressRequestId: dr.id,
            relinked,
            isSimulated: inc.is_simulated
          },
          correlationId
        });

        return { relinked, regionId: inc.region_id, isSimulated: inc.is_simulated };
      });
    },

    async unlinkDistressRequest({
      incidentId,
      distressRequestId,
      reason,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const inc = await trx
          .selectFrom('incidents')
          .select(['id', 'region_id', 'is_simulated'])
          .where('id', '=', incidentId)
          .forUpdate()
          .executeTakeFirst();

        if (!inc) return null;

        const activeLink = await trx
          .selectFrom('incident_requests')
          .select(['id'])
          .where('incident_id', '=', inc.id)
          .where('distress_request_id', '=', distressRequestId)
          .where('link_status', '=', 'ACTIVE')
          .forUpdate()
          .executeTakeFirst();

        if (!activeLink) return null;

        const dr = await trx
          .selectFrom('distress_requests')
          .select(['id', 'status'])
          .where('id', '=', distressRequestId)
          .forUpdate()
          .executeTakeFirstOrThrow();

        await trx
          .updateTable('incident_requests')
          .set({
            link_status: 'UNLINKED',
            unlinked_by: actorUserId,
            unlinked_at: now,
            unlink_reason: reason
          })
          .where('id', '=', activeLink.id)
          .execute();

        if (dr.status !== 'CLOSED' && dr.status !== 'DUPLICATE_CLOSED' && dr.status !== 'UNDER_REVIEW') {
          await trx
            .updateTable('distress_requests')
            .set({ status: 'UNDER_REVIEW', updated_at: now })
            .where('id', '=', dr.id)
            .execute();
          await trx
            .insertInto('request_status_history')
            .values({
              distress_request_id: dr.id,
              is_simulated: inc.is_simulated,
              from_status: dr.status,
              to_status: 'UNDER_REVIEW',
              actor_type: 'STAFF_USER',
              actor_user_id: actorUserId,
              actor_token_id: null,
              reason_code: 'INCIDENT_UNLINKED'
            })
            .execute();
        }

        await recomputeIncidentCentroidAndPriority(trx, inc.id);

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'incident_request',
          aggregateId: inc.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: inc.region_id,
          actionCode: 'INCIDENT_REQUEST_UNLINKED',
          isSimulated: inc.is_simulated,
          metadata: {
            incidentId: inc.id,
            distressRequestId: dr.id,
            reasonCode: 'MANUAL_UNLINK',
            isSimulated: inc.is_simulated
          },
          correlationId
        });

        return { unlinked: true, regionId: inc.region_id, isSimulated: inc.is_simulated };
      });
    },

    async overridePriority({
      incidentId,
      overrideScore,
      overrideBand,
      overrideReason,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const locked = await trx
          .selectFrom('incidents')
          .selectAll()
          .where('id', '=', incidentId)
          .forUpdate()
          .executeTakeFirst();

        if (!locked) {
          throw AppError.notFound('Incident not found.');
        }
        if (
          locked.status === 'CLOSED' ||
          locked.status === 'INVALID' ||
          locked.status === 'DUPLICATE_CLOSED'
        ) {
          throw AppError.conflict(
            'Cannot override priority on a terminal closed incident.',
            'INVALID_INCIDENT_TRANSITION'
          );
        }

        const updated = await trx
          .updateTable('incidents')
          .set({
            effective_priority_score: overrideScore,
            priority_band: overrideBand,
            version: locked.version + 1,
            updated_at: now
          })
          .where('id', '=', incidentId)
          .returningAll()
          .executeTakeFirstOrThrow();

        await trx
          .insertInto('incident_priority_history')
          .values({
            incident_id: incidentId,
            is_simulated: locked.is_simulated,
            suggested_score: locked.suggested_priority_score,
            effective_score: overrideScore,
            priority_band: overrideBand,
            is_override: true,
            override_reason: overrideReason,
            factors_json: locked.priority_factors_json,
            actor_user_id: actorUserId,
            created_at: now
          })
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'incident',
          aggregateId: incidentId,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: locked.region_id,
          actionCode: 'INCIDENT_PRIORITY_OVERRIDDEN',
          isSimulated: locked.is_simulated,
          metadata: buildPriorityAuditMetadata({
            isSimulated: locked.is_simulated,
            suggestedScore: locked.suggested_priority_score,
            effectiveScore: overrideScore,
            priorityBand: overrideBand,
            isOverride: true,
            overrideReasonCode: 'MANUAL_PRIORITY_REVIEW'
          }),
          correlationId
        });

        return mapIncidentSummaryRow(updated);
      });
    }
  };
}
