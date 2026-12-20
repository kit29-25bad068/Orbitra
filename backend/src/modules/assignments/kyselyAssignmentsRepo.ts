import crypto from 'node:crypto';
import type { Kysely, Transaction } from 'kysely';
import {
  STANDARD_ERROR_CODES,
  type AssignmentHouseholdTarget,
  type AssignmentPreservedConflictNote,
  type AssignmentSummary,
  type DispatchEligibleStaffItem,
  type FieldUpdateResponse
} from '@orbitra/shared';
import type { Phase2Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { createKyselyAuditOutboxRepo, recordTransactionalAuditEvent } from '../audit/index.js';
import type { AssignmentsRepository } from './assignmentsRepoTypes.js';

const ACTIVE_RESPONDER_STATUSES = ['ASSIGNED', 'ACCEPTED', 'IN_PROGRESS'] as const;

async function loadAssignmentExtras(
  dbOrTrx: Kysely<Phase2Database> | Transaction<Phase2Database>,
  assignmentId: string,
  incidentId: string,
  includeConflictNotes: boolean
): Promise<{
  memberUserIds: string[];
  householdTargets: AssignmentHouseholdTarget[];
  preservedConflictNotes?: AssignmentPreservedConflictNote[];
}> {
  const members = await dbOrTrx
    .selectFrom('assignment_members')
    .select(['user_id'])
    .where('assignment_id', '=', assignmentId)
    .where('is_active', '=', true)
    .execute();

  const targetsRows = await dbOrTrx
    .selectFrom('incident_requests as ir')
    .innerJoin('distress_requests as dr', 'dr.id', 'ir.distress_request_id')
    .leftJoin('localities as l', 'l.id', 'dr.locality_id')
    .innerJoin('districts as d', 'd.id', 'dr.district_id')
    .select([
      'dr.id as distress_request_id',
      'dr.reference_code',
      'dr.category_code',
      'dr.effective_affected_count',
      'dr.effective_urgency_level',
      'dr.landmark_text',
      'l.name_en as locality_name',
      'd.name_en as district_name'
    ])
    .where('ir.incident_id', '=', incidentId)
    .where('ir.link_status', '=', 'ACTIVE')
    .execute();

  const householdTargets: AssignmentHouseholdTarget[] = targetsRows.map((r) => ({
    distressRequestId: r.distress_request_id,
    referenceCode: r.reference_code,
    categoryCode: r.category_code,
    effectiveAffectedCount: r.effective_affected_count,
    effectiveUrgencyLevel: r.effective_urgency_level,
    locationSummary: r.locality_name
      ? `${r.locality_name}, ${r.district_name}${r.landmark_text ? ` (${r.landmark_text})` : ''}`
      : `${r.district_name}${r.landmark_text ? ` (${r.landmark_text})` : ''}`
  }));

  if (!includeConflictNotes) {
    return {
      memberUserIds: members.map((m) => m.user_id),
      householdTargets
    };
  }

  const conflictRows = await dbOrTrx
    .selectFrom('field_updates')
    .selectAll()
    .where('assignment_id', '=', assignmentId)
    .where('sync_conflict_status', 'in', ['PRESERVED_FOR_REVIEW', 'REVIEW_RESOLVED'])
    .orderBy('server_received_at', 'desc')
    .execute();

  return {
    memberUserIds: members.map((m) => m.user_id),
    householdTargets,
    preservedConflictNotes: conflictRows.map((f) => ({
      fieldUpdateId: f.id,
      actorUserId: f.actor_user_id,
      reportedStatus: f.reported_status,
      progressNote: f.progress_note,
      syncConflictStatus: f.sync_conflict_status,
      clientRecordedAt: f.client_recorded_at.toISOString(),
      serverReceivedAt: f.server_received_at.toISOString()
    }))
  };
}

async function validateEligibleMembers(
  trx: Transaction<Phase2Database>,
  regionId: string,
  memberUserIds: string[]
): Promise<void> {
  const users = await trx
    .selectFrom('users as u')
    .innerJoin('user_roles as ur', 'ur.user_id', 'u.id')
    .innerJoin('roles as r', 'r.id', 'ur.role_id')
    .leftJoin('volunteer_profiles as vp', 'vp.user_id', 'u.id')
    .select(['u.id', 'u.account_status', 'r.code as role_code', 'vp.verification_status'])
    .where('u.id', 'in', memberUserIds)
    .execute();

  const regionRows = await trx
    .selectFrom('user_region_assignments')
    .select(['user_id'])
    .where('user_id', 'in', memberUserIds)
    .where('region_id', '=', regionId)
    .where('revoked_at', 'is', null)
    .execute();
  const regionAssigned = new Set(regionRows.map((r) => r.user_id));
  const userMap = new Map(users.map((u) => [u.id, u]));

  for (const uid of memberUserIds) {
    const u = userMap.get(uid);
    if (!u || u.account_status !== 'ACTIVE') {
      throw AppError.unprocessable(
        `Assigned member ${uid} does not exist or is not ACTIVE.`,
        STANDARD_ERROR_CODES.VALIDATION_ERROR
      );
    }
    if (!regionAssigned.has(uid)) {
      throw AppError.forbidden(
        `Assigned member ${uid} lacks active regional assignment for ${regionId}.`,
        STANDARD_ERROR_CODES.FORBIDDEN_REGION
      );
    }
    if (u.role_code === 'VOLUNTEER') {
      if (u.verification_status !== 'VERIFIED') {
        throw AppError.forbidden(
          `Volunteer ${uid} must be VERIFIED before assignment dispatch.`,
          STANDARD_ERROR_CODES.VOLUNTEER_NOT_VERIFIED
        );
      }
    } else if (u.role_code !== 'FIELD_RESPONDER') {
      throw AppError.unprocessable(
        `Assigned member ${uid} must hold FIELD_RESPONDER or VERIFIED VOLUNTEER role.`,
        STANDARD_ERROR_CODES.VALIDATION_ERROR
      );
    }
  }
}

export function createKyselyAssignmentsRepo(db: Kysely<Phase2Database>): AssignmentsRepository {
  return {
    async listEligibleDispatchStaff({ regionIds, isGlobalAdmin = false }): Promise<DispatchEligibleStaffItem[]> {
      if (!isGlobalAdmin && regionIds.length === 0) return [];
      let query = db
        .selectFrom('users as u')
        .innerJoin('user_roles as ur', 'ur.user_id', 'u.id')
        .innerJoin('roles as r', 'r.id', 'ur.role_id')
        .innerJoin('user_region_assignments as ura', (join) =>
          join.onRef('ura.user_id', '=', 'u.id').on('ura.revoked_at', 'is', null)
        )
        .leftJoin('volunteer_profiles as vp', 'vp.user_id', 'u.id')
        .select([
          'u.id as userId',
          'u.full_name as fullName',
          'r.code as roleCode',
          'vp.verification_status as verificationStatus',
          'vp.availability_status as availabilityStatus',
          'ura.region_id as regionId'
        ])
        .where('u.account_status', '=', 'ACTIVE')
        .where((eb) =>
          eb.or([
            eb('r.code', '=', 'FIELD_RESPONDER'),
            eb.and([eb('r.code', '=', 'VOLUNTEER'), eb('vp.verification_status', '=', 'VERIFIED')])
          ])
        )
        .orderBy('u.full_name', 'asc');

      if (!isGlobalAdmin) {
        query = query.where('ura.region_id', 'in', [...regionIds]);
      }

      const rows = await query.execute();
      const byUser = new Map<string, DispatchEligibleStaffItem>();
      for (const r of rows) {
        const role = r.roleCode as 'FIELD_RESPONDER' | 'VOLUNTEER';
        const existing = byUser.get(r.userId);
        if (existing) {
          if (!existing.regionIds.includes(r.regionId)) {
            existing.regionIds.push(r.regionId);
          }
        } else {
          byUser.set(r.userId, {
            userId: r.userId,
            fullName: r.fullName,
            role,
            verificationStatus: r.verificationStatus ?? null,
            availabilityStatus: r.availabilityStatus ?? null,
            regionIds: [r.regionId]
          });
        }
      }
      return Array.from(byUser.values());
    },

    async listAssignmentsForCoordinator({ regionIds, includeSimulated, cursor, limit }) {
      if (regionIds.length === 0) {
        return { items: [], nextCursor: null, hasMore: false };
      }

      let query = db
        .selectFrom('assignments')
        .selectAll()
        .where('region_id', 'in', [...regionIds])
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .limit(limit + 1);

      if (!includeSimulated) {
        query = query.where('is_simulated', '=', false);
      }
      if (cursor) {
        query = query.where('id', '<', cursor);
      }

      const rows = await query.execute();
      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      const items: AssignmentSummary[] = [];
      for (const row of sliced) {
        const extras = await loadAssignmentExtras(db, row.id, row.incident_id, true);
        items.push({
          id: row.id,
          incidentId: row.incident_id,
          regionId: row.region_id,
          resourceId: row.resource_id,
          isSimulated: row.is_simulated,
          status: row.status,
          instructions: row.instructions,
          priorityBand: row.priority_band,
          version: row.version,
          ...extras
        });
      }
      return { items, nextCursor: hasMore ? items.at(-1)?.id ?? null : null, hasMore };
    },

    async listActiveAssignmentsForResponder({ userId, cursor, limit }) {
      let query = db
        .selectFrom('assignments as a')
        .innerJoin('assignment_members as am', 'am.assignment_id', 'a.id')
        .selectAll('a')
        .where('am.user_id', '=', userId)
        .where('am.is_active', '=', true)
        .where('a.is_simulated', '=', false)
        .where('a.status', 'in', [...ACTIVE_RESPONDER_STATUSES])
        .orderBy('a.created_at', 'desc')
        .orderBy('a.id', 'desc')
        .limit(limit + 1);

      if (cursor) {
        query = query.where('a.id', '<', cursor);
      }

      const rows = await query.execute();
      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      const items: AssignmentSummary[] = [];
      for (const row of sliced) {
        const extras = await loadAssignmentExtras(db, row.id, row.incident_id, false);
        items.push({
          id: row.id,
          incidentId: row.incident_id,
          regionId: row.region_id,
          resourceId: row.resource_id,
          isSimulated: row.is_simulated,
          status: row.status,
          instructions: row.instructions,
          priorityBand: row.priority_band,
          version: row.version,
          ...extras
        });
      }
      return { items, nextCursor: hasMore ? items.at(-1)?.id ?? null : null, hasMore };
    },

    async getAssignmentScopeMeta(assignmentId) {
      const row = await db
        .selectFrom('assignments')
        .select(['id', 'region_id', 'is_simulated', 'status'])
        .where('id', '=', assignmentId)
        .executeTakeFirst();
      if (!row) return null;
      return {
        id: row.id,
        regionId: row.region_id,
        isSimulated: row.is_simulated,
        status: row.status
      };
    },

    async isActiveAssignmentMember(assignmentId, userId) {
      const row = await db
        .selectFrom('assignment_members')
        .select(['id'])
        .where('assignment_id', '=', assignmentId)
        .where('user_id', '=', userId)
        .where('is_active', '=', true)
        .executeTakeFirst();
      return Boolean(row);
    },

    async getAssignmentDetail({ assignmentId, includeSimulated, includeConflictNotes }) {
      const row = await db
        .selectFrom('assignments')
        .selectAll()
        .where('id', '=', assignmentId)
        .executeTakeFirst();
      if (!row || (row.is_simulated && !includeSimulated)) return null;
      const extras = await loadAssignmentExtras(
        db,
        row.id,
        row.incident_id,
        includeConflictNotes
      );
      return {
        id: row.id,
        incidentId: row.incident_id,
        regionId: row.region_id,
        resourceId: row.resource_id,
        isSimulated: row.is_simulated,
        status: row.status,
        instructions: row.instructions,
        priorityBand: row.priority_band,
        version: row.version,
        ...extras
      };
    },

    async createAssignment({
      incidentId,
      resourceId,
      instructions,
      memberUserIds,
      isSimulated,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const inc = await trx
          .selectFrom('incidents')
          .selectAll()
          .where('id', '=', incidentId)
          .forUpdate()
          .executeTakeFirst();
        if (!inc) {
          throw AppError.notFound('Incident not found.');
        }
        if (
          inc.status === 'CLOSED' ||
          inc.status === 'INVALID' ||
          inc.status === 'DUPLICATE_CLOSED'
        ) {
          throw AppError.conflict(
            'Cannot dispatch assignment for a terminal closed incident.',
            STANDARD_ERROR_CODES.ASSIGNMENT_CONFLICT
          );
        }
        if (inc.is_simulated !== isSimulated) {
          throw AppError.conflict(
            'Assignment and incident simulation modes must match (DEC-03).',
            STANDARD_ERROR_CODES.VALIDATION_ERROR
          );
        }

        const res = await trx
          .selectFrom('resources')
          .selectAll()
          .where('id', '=', resourceId)
          .forUpdate()
          .executeTakeFirst();
        if (!res) {
          throw AppError.notFound('Resource not found.');
        }
        if (res.region_id !== inc.region_id) {
          throw AppError.forbidden(
            'Resource falls outside incident region.',
            STANDARD_ERROR_CODES.FORBIDDEN_REGION
          );
        }
        if (res.is_simulated !== isSimulated) {
          throw AppError.conflict(
            'Assignment and resource simulation modes must match (DEC-03).',
            STANDARD_ERROR_CODES.VALIDATION_ERROR
          );
        }
        if (res.current_status !== 'AVAILABLE') {
          throw AppError.conflict(
            `Resource ${res.name} is currently ${res.current_status} and cannot be double-assigned.`,
            STANDARD_ERROR_CODES.ASSIGNMENT_CONFLICT
          );
        }

        await validateEligibleMembers(trx, inc.region_id, memberUserIds);

        const inserted = await trx
          .insertInto('assignments')
          .values({
            incident_id: inc.id,
            region_id: inc.region_id,
            resource_id: res.id,
            is_simulated: isSimulated,
            status: 'ASSIGNED',
            instructions,
            priority_band: inc.priority_band,
            assigned_by: actorUserId,
            version: 1,
            created_at: now,
            updated_at: now
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        await trx
          .updateTable('resources')
          .set({
            current_status: 'ASSIGNED',
            version: res.version + 1,
            updated_at: now
          })
          .where('id', '=', res.id)
          .execute();

        await trx
          .insertInto('resource_availability')
          .values({
            resource_id: res.id,
            is_simulated: isSimulated,
            availability_status: 'ASSIGNED',
            effective_from: now,
            effective_until: null,
            reason: `Dispatched to assignment ${inserted.id}`,
            recorded_by: actorUserId,
            created_at: now
          })
          .execute();

        for (const uid of memberUserIds) {
          await trx
            .insertInto('assignment_members')
            .values({
              assignment_id: inserted.id,
              region_id: inc.region_id,
              is_simulated: isSimulated,
              user_id: uid,
              is_active: true,
              assigned_at: now,
              revoked_at: null
            })
            .execute();
        }

        await trx
          .insertInto('assignment_status_history')
          .values({
            assignment_id: inserted.id,
            is_simulated: isSimulated,
            from_status: null,
            to_status: 'ASSIGNED',
            actor_type: 'STAFF_USER',
            actor_user_id: actorUserId,
            reason_code: 'COORDINATOR_DISPATCH',
            created_at: now
          })
          .execute();

        const activeLinks = await trx
          .selectFrom('incident_requests')
          .select(['distress_request_id'])
          .where('incident_id', '=', inc.id)
          .where('link_status', '=', 'ACTIVE')
          .execute();

        for (const link of activeLinks) {
          await trx
            .insertInto('assignment_household_outcomes')
            .values({
              assignment_id: inserted.id,
              incident_id: inc.id,
              distress_request_id: link.distress_request_id,
              region_id: inc.region_id,
              is_simulated: isSimulated,
              outcome_status: 'PENDING',
              outcome_notes: null,
              anonymized_at: null,
              recorded_by_user_id: actorUserId,
              recorded_at: now
            })
            .execute();
        }

        if (activeLinks.length > 0) {
          await trx
            .updateTable('distress_requests')
            .set({ status: 'ASSIGNED', updated_at: now })
            .where(
              'id',
              'in',
              activeLinks.map((l) => l.distress_request_id)
            )
            .where('status', 'in', ['RECEIVED', 'UNDER_REVIEW'])
            .execute();
        }

        if (inc.status === 'OPEN' || inc.status === 'VERIFIED') {
          await trx
            .updateTable('incidents')
            .set({ status: 'IN_PROGRESS', version: inc.version + 1, updated_at: now })
            .where('id', '=', inc.id)
            .execute();
          await trx
            .insertInto('incident_status_history')
            .values({
              incident_id: inc.id,
              is_simulated: isSimulated,
              from_status: inc.status,
              to_status: 'IN_PROGRESS',
              actor_type: 'STAFF_USER',
              actor_user_id: actorUserId,
              reason_code: 'ASSIGNMENT_DISPATCHED',
              created_at: now
            })
            .execute();
        }

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'assignment',
          aggregateId: inserted.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: inc.region_id,
          actionCode: 'ASSIGNMENT_DISPATCHED',
          isSimulated,
          metadata: {
            incidentId: inc.id,
            resourceId: res.id,
            memberCount: memberUserIds.length,
            isSimulated
          },
          correlationId
        });

        const extras = await loadAssignmentExtras(trx, inserted.id, inc.id, true);
        return {
          id: inserted.id,
          incidentId: inserted.incident_id,
          regionId: inserted.region_id,
          resourceId: inserted.resource_id,
          isSimulated: inserted.is_simulated,
          status: inserted.status,
          instructions: inserted.instructions,
          priorityBand: inserted.priority_band,
          version: inserted.version,
          ...extras
        };
      });
    },

    async acceptAssignment({
      assignmentId,
      expectedVersion,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const locked = await trx
          .selectFrom('assignments')
          .selectAll()
          .where('id', '=', assignmentId)
          .forUpdate()
          .executeTakeFirst();
        if (!locked || locked.is_simulated) {
          throw AppError.notFound('Assignment not found.');
        }
        const member = await trx
          .selectFrom('assignment_members')
          .select(['id', 'is_active'])
          .where('assignment_id', '=', assignmentId)
          .where('user_id', '=', actorUserId)
          .executeTakeFirst();
        if (!member || !member.is_active) {
          throw AppError.forbidden('Caller is not an active member of this assignment.');
        }
        if (locked.version !== expectedVersion) {
          throw AppError.conflict(
            'Assignment version mismatch; refresh active tasks.',
            STANDARD_ERROR_CODES.OPTIMISTIC_LOCK_CONFLICT
          );
        }
        if (locked.status !== 'ASSIGNED') {
          throw AppError.conflict(
            `Assignment cannot be accepted from ${locked.status} state.`,
            STANDARD_ERROR_CODES.ASSIGNMENT_CONFLICT
          );
        }

        const updated = await trx
          .updateTable('assignments')
          .set({ status: 'ACCEPTED', version: locked.version + 1, updated_at: now })
          .where('id', '=', assignmentId)
          .returningAll()
          .executeTakeFirstOrThrow();

        await trx
          .insertInto('assignment_status_history')
          .values({
            assignment_id: assignmentId,
            is_simulated: locked.is_simulated,
            from_status: locked.status,
            to_status: 'ACCEPTED',
            actor_type: 'STAFF_USER',
            actor_user_id: actorUserId,
            reason_code: 'RESPONDER_ACCEPTED',
            created_at: now
          })
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'assignment',
          aggregateId: assignmentId,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: locked.region_id,
          actionCode: 'ASSIGNMENT_ACCEPTED',
          isSimulated: locked.is_simulated,
          metadata: { fromStatus: locked.status, toStatus: 'ACCEPTED', isSimulated: locked.is_simulated },
          correlationId
        });

        const extras = await loadAssignmentExtras(trx, assignmentId, locked.incident_id, false);
        return {
          id: updated.id,
          incidentId: updated.incident_id,
          regionId: updated.region_id,
          resourceId: updated.resource_id,
          isSimulated: updated.is_simulated,
          status: updated.status,
          instructions: updated.instructions,
          priorityBand: updated.priority_band,
          version: updated.version,
          ...extras
        };
      });
    },

    async declineAssignment({
      assignmentId,
      expectedVersion,
      reason,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const locked = await trx
          .selectFrom('assignments')
          .selectAll()
          .where('id', '=', assignmentId)
          .forUpdate()
          .executeTakeFirst();
        if (!locked || locked.is_simulated) {
          throw AppError.notFound('Assignment not found.');
        }
        const member = await trx
          .selectFrom('assignment_members')
          .select(['id', 'is_active'])
          .where('assignment_id', '=', assignmentId)
          .where('user_id', '=', actorUserId)
          .executeTakeFirst();
        if (!member || !member.is_active) {
          throw AppError.forbidden('Caller is not an active member of this assignment.');
        }
        if (locked.version !== expectedVersion) {
          throw AppError.conflict(
            'Assignment version mismatch; refresh active tasks.',
            STANDARD_ERROR_CODES.OPTIMISTIC_LOCK_CONFLICT
          );
        }
        if (locked.status !== 'ASSIGNED') {
          throw AppError.conflict(
            `Assignment cannot be declined from ${locked.status} state.`,
            STANDARD_ERROR_CODES.ASSIGNMENT_CONFLICT
          );
        }

        const updated = await trx
          .updateTable('assignments')
          .set({ status: 'DECLINED', version: locked.version + 1, updated_at: now })
          .where('id', '=', assignmentId)
          .returningAll()
          .executeTakeFirstOrThrow();

        await trx
          .updateTable('assignment_members')
          .set({ is_active: false, revoked_at: now })
          .where('assignment_id', '=', assignmentId)
          .where('is_active', '=', true)
          .execute();

        if (locked.resource_id) {
          const res = await trx
            .selectFrom('resources')
            .select(['id', 'version'])
            .where('id', '=', locked.resource_id)
            .forUpdate()
            .executeTakeFirst();
          if (res) {
            await trx
              .updateTable('resources')
              .set({ current_status: 'AVAILABLE', version: res.version + 1, updated_at: now })
              .where('id', '=', res.id)
              .execute();
          }
        }

        await trx
          .insertInto('assignment_status_history')
          .values({
            assignment_id: assignmentId,
            is_simulated: locked.is_simulated,
            from_status: locked.status,
            to_status: 'DECLINED',
            actor_type: 'STAFF_USER',
            actor_user_id: actorUserId,
            reason_code: 'RESPONDER_DECLINED',
            created_at: now
          })
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'assignment',
          aggregateId: assignmentId,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: locked.region_id,
          actionCode: 'ASSIGNMENT_DECLINED',
          isSimulated: locked.is_simulated,
          metadata: {
            fromStatus: locked.status,
            toStatus: 'DECLINED',
            hasReason: Boolean(reason),
            isSimulated: locked.is_simulated
          },
          correlationId
        });

        return {
          id: updated.id,
          incidentId: updated.incident_id,
          regionId: updated.region_id,
          resourceId: updated.resource_id,
          isSimulated: updated.is_simulated,
          status: updated.status,
          instructions: updated.instructions,
          priorityBand: updated.priority_band,
          version: updated.version
        };
      });
    },

    async reassignAssignment({
      assignmentId,
      expectedVersion,
      newResourceId,
      newMemberUserIds,
      reason,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const locked = await trx
          .selectFrom('assignments')
          .selectAll()
          .where('id', '=', assignmentId)
          .forUpdate()
          .executeTakeFirst();
        if (!locked) {
          throw AppError.notFound('Assignment not found.');
        }
        if (locked.version !== expectedVersion) {
          throw AppError.conflict(
            'Assignment version mismatch; refresh and retry.',
            STANDARD_ERROR_CODES.OPTIMISTIC_LOCK_CONFLICT
          );
        }
        if (
          locked.status === 'COMPLETED' ||
          locked.status === 'DECLINED' ||
          locked.status === 'CANCELLED' ||
          locked.status === 'REASSIGNED'
        ) {
          throw AppError.conflict(
            `Assignment cannot be reassigned from terminal state ${locked.status}.`,
            STANDARD_ERROR_CODES.ASSIGNMENT_CONFLICT
          );
        }

        // Release prior active resource first if different or same
        if (locked.resource_id) {
          const oldRes = await trx
            .selectFrom('resources')
            .select(['id', 'version'])
            .where('id', '=', locked.resource_id)
            .forUpdate()
            .executeTakeFirst();
          if (oldRes) {
            await trx
              .updateTable('resources')
              .set({ current_status: 'AVAILABLE', version: oldRes.version + 1, updated_at: now })
              .where('id', '=', oldRes.id)
              .execute();
          }
        }

        const targetRes = await trx
          .selectFrom('resources')
          .selectAll()
          .where('id', '=', newResourceId)
          .forUpdate()
          .executeTakeFirst();
        if (!targetRes) {
          throw AppError.notFound('Replacement resource not found.');
        }
        if (targetRes.region_id !== locked.region_id) {
          throw AppError.forbidden(
            'Replacement resource falls outside assignment region.',
            STANDARD_ERROR_CODES.FORBIDDEN_REGION
          );
        }
        if (targetRes.is_simulated !== locked.is_simulated) {
          throw AppError.conflict(
            'Replacement resource simulation mode must match assignment.',
            STANDARD_ERROR_CODES.VALIDATION_ERROR
          );
        }
        if (targetRes.current_status !== 'AVAILABLE') {
          throw AppError.conflict(
            `Replacement resource is ${targetRes.current_status} and unavailable.`,
            STANDARD_ERROR_CODES.ASSIGNMENT_CONFLICT
          );
        }

        await validateEligibleMembers(trx, locked.region_id, newMemberUserIds);

        // Transition prior assignment to REASSIGNED and revoke its members immediately
        await trx
          .updateTable('assignments')
          .set({ status: 'REASSIGNED', version: locked.version + 1, updated_at: now })
          .where('id', '=', assignmentId)
          .execute();

        await trx
          .updateTable('assignment_members')
          .set({ is_active: false, revoked_at: now })
          .where('assignment_id', '=', assignmentId)
          .where('is_active', '=', true)
          .execute();

        await trx
          .insertInto('assignment_status_history')
          .values({
            assignment_id: assignmentId,
            is_simulated: locked.is_simulated,
            from_status: locked.status,
            to_status: 'REASSIGNED',
            actor_type: 'STAFF_USER',
            actor_user_id: actorUserId,
            reason_code: 'COORDINATOR_REASSIGNED',
            created_at: now
          })
          .execute();

        // Create replacement active assignment linked to same incident
        const replacement = await trx
          .insertInto('assignments')
          .values({
            incident_id: locked.incident_id,
            region_id: locked.region_id,
            resource_id: targetRes.id,
            is_simulated: locked.is_simulated,
            status: 'ASSIGNED',
            instructions: `${locked.instructions} [Reassigned: ${reason}]`.slice(0, 1000),
            priority_band: locked.priority_band,
            assigned_by: actorUserId,
            version: 1,
            created_at: now,
            updated_at: now
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        await trx
          .updateTable('resources')
          .set({ current_status: 'ASSIGNED', version: targetRes.version + 1, updated_at: now })
          .where('id', '=', targetRes.id)
          .execute();

        for (const uid of newMemberUserIds) {
          await trx
            .insertInto('assignment_members')
            .values({
              assignment_id: replacement.id,
              region_id: locked.region_id,
              is_simulated: locked.is_simulated,
              user_id: uid,
              is_active: true,
              assigned_at: now,
              revoked_at: null
            })
            .execute();
        }

        await trx
          .insertInto('assignment_status_history')
          .values({
            assignment_id: replacement.id,
            is_simulated: locked.is_simulated,
            from_status: null,
            to_status: 'ASSIGNED',
            actor_type: 'STAFF_USER',
            actor_user_id: actorUserId,
            reason_code: 'REASSIGNED_DISPATCH',
            created_at: now
          })
          .execute();

        const activeLinks = await trx
          .selectFrom('incident_requests')
          .select(['distress_request_id'])
          .where('incident_id', '=', locked.incident_id)
          .where('link_status', '=', 'ACTIVE')
          .execute();

        for (const link of activeLinks) {
          await trx
            .insertInto('assignment_household_outcomes')
            .values({
              assignment_id: replacement.id,
              incident_id: locked.incident_id,
              distress_request_id: link.distress_request_id,
              region_id: locked.region_id,
              is_simulated: locked.is_simulated,
              outcome_status: 'PENDING',
              outcome_notes: null,
              anonymized_at: null,
              recorded_by_user_id: actorUserId,
              recorded_at: now
            })
            .execute();
        }

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'assignment',
          aggregateId: replacement.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: locked.region_id,
          actionCode: 'ASSIGNMENT_REASSIGNED',
          isSimulated: locked.is_simulated,
          metadata: {
            previousAssignmentId: assignmentId,
            replacementAssignmentId: replacement.id,
            reasonCode: 'COORDINATOR_REASSIGNED',
            isSimulated: locked.is_simulated
          },
          correlationId
        });

        const extras = await loadAssignmentExtras(trx, replacement.id, replacement.incident_id, true);
        return {
          id: replacement.id,
          incidentId: replacement.incident_id,
          regionId: replacement.region_id,
          resourceId: replacement.resource_id,
          isSimulated: replacement.is_simulated,
          status: replacement.status,
          instructions: replacement.instructions,
          priorityBand: replacement.priority_band,
          version: replacement.version,
          ...extras
        };
      });
    },

    async cancelAssignment({
      assignmentId,
      expectedVersion,
      reason,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const locked = await trx
          .selectFrom('assignments')
          .selectAll()
          .where('id', '=', assignmentId)
          .forUpdate()
          .executeTakeFirst();
        if (!locked) {
          throw AppError.notFound('Assignment not found.');
        }
        if (locked.version !== expectedVersion) {
          throw AppError.conflict(
            'Assignment version mismatch; refresh and retry.',
            STANDARD_ERROR_CODES.OPTIMISTIC_LOCK_CONFLICT
          );
        }
        if (
          locked.status === 'COMPLETED' ||
          locked.status === 'DECLINED' ||
          locked.status === 'CANCELLED' ||
          locked.status === 'REASSIGNED'
        ) {
          throw AppError.conflict(
            `Assignment is already in terminal state ${locked.status}.`,
            STANDARD_ERROR_CODES.ASSIGNMENT_CONFLICT
          );
        }

        const updated = await trx
          .updateTable('assignments')
          .set({ status: 'CANCELLED', version: locked.version + 1, updated_at: now })
          .where('id', '=', assignmentId)
          .returningAll()
          .executeTakeFirstOrThrow();

        await trx
          .updateTable('assignment_members')
          .set({ is_active: false, revoked_at: now })
          .where('assignment_id', '=', assignmentId)
          .where('is_active', '=', true)
          .execute();

        if (locked.resource_id) {
          const res = await trx
            .selectFrom('resources')
            .select(['id', 'version'])
            .where('id', '=', locked.resource_id)
            .forUpdate()
            .executeTakeFirst();
          if (res) {
            await trx
              .updateTable('resources')
              .set({ current_status: 'AVAILABLE', version: res.version + 1, updated_at: now })
              .where('id', '=', res.id)
              .execute();
          }
        }

        await trx
          .insertInto('assignment_status_history')
          .values({
            assignment_id: assignmentId,
            is_simulated: locked.is_simulated,
            from_status: locked.status,
            to_status: 'CANCELLED',
            actor_type: 'STAFF_USER',
            actor_user_id: actorUserId,
            reason_code: 'COORDINATOR_CANCELLED',
            created_at: now
          })
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'assignment',
          aggregateId: assignmentId,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: locked.region_id,
          actionCode: 'ASSIGNMENT_CANCELLED',
          isSimulated: locked.is_simulated,
          metadata: {
            fromStatus: locked.status,
            toStatus: 'CANCELLED',
            hasReason: Boolean(reason),
            isSimulated: locked.is_simulated
          },
          correlationId
        });

        return {
          id: updated.id,
          incidentId: updated.incident_id,
          regionId: updated.region_id,
          resourceId: updated.resource_id,
          isSimulated: updated.is_simulated,
          status: updated.status,
          instructions: updated.instructions,
          priorityBand: updated.priority_band,
          version: updated.version
        };
      });
    },

    async patchAssignmentStatus({
      assignmentId,
      expectedVersion,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const locked = await trx
          .selectFrom('assignments')
          .selectAll()
          .where('id', '=', assignmentId)
          .forUpdate()
          .executeTakeFirst();
        if (!locked || locked.is_simulated) {
          throw AppError.notFound('Assignment not found.');
        }

        const member = await trx
          .selectFrom('assignment_members')
          .select(['id', 'is_active'])
          .where('assignment_id', '=', assignmentId)
          .where('user_id', '=', actorUserId)
          .executeTakeFirst();
        if (!member) {
          throw AppError.forbidden('Caller is not assigned to this assignment.');
        }

        // Check cancellation/reassignment offline conflict (RDM-03)
        if (
          locked.status === 'CANCELLED' ||
          locked.status === 'REASSIGNED' ||
          locked.status === 'COMPLETED' ||
          !member.is_active
        ) {
          const preservedId = crypto.randomUUID();
          await trx
            .insertInto('field_updates')
            .values({
              id: preservedId,
              assignment_id: assignmentId,
              is_simulated: locked.is_simulated,
              client_update_id: crypto.randomUUID(),
              actor_user_id: actorUserId,
              reported_status: 'IN_PROGRESS',
              progress_note: 'Attempted status transition IN_PROGRESS after server state change',
              sync_conflict_status: 'PRESERVED_FOR_REVIEW',
              reviewed_by: null,
              reviewed_at: null,
              anonymized_at: null,
              client_recorded_at: now,
              server_received_at: now
            })
            .execute();

          throw new AppError({
            statusCode: 409,
            code: STANDARD_ERROR_CODES.OFFLINE_ASSIGNMENT_STALE_CONFLICT,
            message: `Assignment is ${locked.status} on server; transition rejected and preserved for coordinator review.`,
            retryable: false,
            conflictDetails: {
              serverCurrentStatus: locked.status,
              preservedFieldUpdateId: preservedId,
              syncConflictStatus: 'PRESERVED_FOR_REVIEW',
              localCacheAction: 'PURGE_TASK_CACHE'
            }
          });
        }

        if (locked.version !== expectedVersion) {
          throw AppError.conflict(
            'Assignment version mismatch; refresh and retry.',
            STANDARD_ERROR_CODES.OPTIMISTIC_LOCK_CONFLICT
          );
        }
        if (locked.status !== 'ACCEPTED') {
          throw AppError.conflict(
            `Assignment must be ACCEPTED before transitioning to IN_PROGRESS (current: ${locked.status}).`,
            STANDARD_ERROR_CODES.ASSIGNMENT_CONFLICT
          );
        }

        const updated = await trx
          .updateTable('assignments')
          .set({ status: 'IN_PROGRESS', version: locked.version + 1, updated_at: now })
          .where('id', '=', assignmentId)
          .returningAll()
          .executeTakeFirstOrThrow();

        await trx
          .insertInto('assignment_status_history')
          .values({
            assignment_id: assignmentId,
            is_simulated: locked.is_simulated,
            from_status: locked.status,
            to_status: 'IN_PROGRESS',
            actor_type: 'STAFF_USER',
            actor_user_id: actorUserId,
            reason_code: 'RESPONDER_EN_ROUTE',
            created_at: now
          })
          .execute();

        const links = await trx
          .selectFrom('incident_requests')
          .select(['distress_request_id'])
          .where('incident_id', '=', locked.incident_id)
          .where('link_status', '=', 'ACTIVE')
          .execute();
        if (links.length > 0) {
          await trx
            .updateTable('distress_requests')
            .set({ status: 'IN_PROGRESS', updated_at: now })
            .where(
              'id',
              'in',
              links.map((l) => l.distress_request_id)
            )
            .where('status', 'in', ['RECEIVED', 'UNDER_REVIEW', 'ASSIGNED'])
            .execute();
        }

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'assignment',
          aggregateId: assignmentId,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: locked.region_id,
          actionCode: 'ASSIGNMENT_STARTED',
          isSimulated: locked.is_simulated,
          metadata: { fromStatus: locked.status, toStatus: 'IN_PROGRESS', isSimulated: locked.is_simulated },
          correlationId
        });

        const extras = await loadAssignmentExtras(trx, assignmentId, locked.incident_id, false);
        return {
          id: updated.id,
          incidentId: updated.incident_id,
          regionId: updated.region_id,
          resourceId: updated.resource_id,
          isSimulated: updated.is_simulated,
          status: updated.status,
          instructions: updated.instructions,
          priorityBand: updated.priority_band,
          version: updated.version,
          ...extras
        };
      });
    },

    async submitFieldUpdate({
      assignmentId,
      clientUpdateId,
      reportedStatus,
      progressNote,
      clientRecordedAt,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }): Promise<FieldUpdateResponse> {
      return db.transaction().execute(async (trx) => {
        const existingUpdate = await trx
          .selectFrom('field_updates')
          .selectAll()
          .where('client_update_id', '=', clientUpdateId)
          .executeTakeFirst();
        if (existingUpdate) {
          const curAsn = await trx
            .selectFrom('assignments')
            .select(['status'])
            .where('id', '=', existingUpdate.assignment_id)
            .executeTakeFirst();
          if (existingUpdate.sync_conflict_status === 'PRESERVED_FOR_REVIEW') {
            throw new AppError({
              statusCode: 409,
              code: STANDARD_ERROR_CODES.OFFLINE_ASSIGNMENT_STALE_CONFLICT,
              message: `Assignment is ${curAsn?.status ?? 'CANCELLED'} on server; offline note was preserved for coordinator review.`,
              retryable: false,
              conflictDetails: {
                serverCurrentStatus: curAsn?.status ?? 'CANCELLED',
                preservedFieldUpdateId: existingUpdate.id,
                syncConflictStatus: 'PRESERVED_FOR_REVIEW',
                localCacheAction: 'PURGE_TASK_CACHE'
              }
            });
          }
          return {
            fieldUpdateId: existingUpdate.id,
            assignmentId: existingUpdate.assignment_id,
            syncConflictStatus: existingUpdate.sync_conflict_status,
            serverReceivedAt: existingUpdate.server_received_at.toISOString()
          };
        }

        const locked = await trx
          .selectFrom('assignments')
          .selectAll()
          .where('id', '=', assignmentId)
          .forUpdate()
          .executeTakeFirst();
        if (!locked || locked.is_simulated) {
          throw AppError.notFound('Assignment not found.');
        }

        const member = await trx
          .selectFrom('assignment_members')
          .select(['id', 'is_active'])
          .where('assignment_id', '=', assignmentId)
          .where('user_id', '=', actorUserId)
          .executeTakeFirst();
        if (!member) {
          throw AppError.forbidden('Caller has no membership record for this assignment.');
        }

        const isStaleOrTerminated =
          !member.is_active ||
          locked.status === 'CANCELLED' ||
          locked.status === 'REASSIGNED' ||
          locked.status === 'COMPLETED' ||
          locked.status === 'DECLINED';

        if (isStaleOrTerminated) {
          const preserved = await trx
            .insertInto('field_updates')
            .values({
              assignment_id: assignmentId,
              is_simulated: locked.is_simulated,
              client_update_id: clientUpdateId,
              actor_user_id: actorUserId,
              reported_status: reportedStatus ?? null,
              progress_note: progressNote,
              sync_conflict_status: 'PRESERVED_FOR_REVIEW',
              reviewed_by: null,
              reviewed_at: null,
              anonymized_at: null,
              client_recorded_at: clientRecordedAt,
              server_received_at: now
            })
            .returningAll()
            .executeTakeFirstOrThrow();

          await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
            aggregateType: 'field_update',
            aggregateId: preserved.id,
            actorType: 'STAFF_USER',
            actorUserId,
            actorRole,
            regionId: locked.region_id,
            actionCode: 'OFFLINE_ASSIGNMENT_CONFLICT_PRESERVED',
            isSimulated: locked.is_simulated,
            metadata: {
              assignmentId,
              serverCurrentStatus: locked.status,
              syncConflictStatus: 'PRESERVED_FOR_REVIEW',
              isSimulated: locked.is_simulated
            },
            correlationId
          });

          throw new AppError({
            statusCode: 409,
            code: STANDARD_ERROR_CODES.OFFLINE_ASSIGNMENT_STALE_CONFLICT,
            message: `Assignment was transitioned to ${locked.status}; responder field note preserved for coordinator review.`,
            retryable: false,
            conflictDetails: {
              serverCurrentStatus: locked.status,
              preservedFieldUpdateId: preserved.id,
              syncConflictStatus: 'PRESERVED_FOR_REVIEW',
              localCacheAction: 'PURGE_TASK_CACHE'
            }
          });
        }

        // Advance active assignment if requested
        if (reportedStatus === 'IN_PROGRESS' && locked.status === 'ACCEPTED') {
          await trx
            .updateTable('assignments')
            .set({ status: 'IN_PROGRESS', version: locked.version + 1, updated_at: now })
            .where('id', '=', assignmentId)
            .execute();
        }

        const inserted = await trx
          .insertInto('field_updates')
          .values({
            assignment_id: assignmentId,
            is_simulated: locked.is_simulated,
            client_update_id: clientUpdateId,
            actor_user_id: actorUserId,
            reported_status: reportedStatus ?? null,
            progress_note: progressNote,
            sync_conflict_status: 'NONE',
            reviewed_by: null,
            reviewed_at: null,
            anonymized_at: null,
            client_recorded_at: clientRecordedAt,
            server_received_at: now
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'field_update',
          aggregateId: inserted.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: locked.region_id,
          actionCode: 'FIELD_UPDATE_RECORDED',
          isSimulated: locked.is_simulated,
          metadata: {
            assignmentId,
            reportedStatus: reportedStatus ?? null,
            isSimulated: locked.is_simulated
          },
          correlationId
        });

        return {
          fieldUpdateId: inserted.id,
          assignmentId: inserted.assignment_id,
          syncConflictStatus: inserted.sync_conflict_status,
          serverReceivedAt: inserted.server_received_at.toISOString()
        };
      });
    },

    async completeAssignment({
      assignmentId,
      expectedVersion,
      summary,
      householdOutcomes,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const locked = await trx
          .selectFrom('assignments')
          .selectAll()
          .where('id', '=', assignmentId)
          .forUpdate()
          .executeTakeFirst();
        if (!locked || locked.is_simulated) {
          throw AppError.notFound('Assignment not found.');
        }

        const member = await trx
          .selectFrom('assignment_members')
          .select(['id', 'is_active'])
          .where('assignment_id', '=', assignmentId)
          .where('user_id', '=', actorUserId)
          .executeTakeFirst();
        if (!member) {
          throw AppError.forbidden('Caller is not assigned to this assignment.');
        }

        if (
          !member.is_active ||
          locked.status === 'CANCELLED' ||
          locked.status === 'REASSIGNED' ||
          locked.status === 'COMPLETED' ||
          locked.status === 'DECLINED'
        ) {
          const preserved = await trx
            .insertInto('field_updates')
            .values({
              assignment_id: assignmentId,
              is_simulated: locked.is_simulated,
              client_update_id: crypto.randomUUID(),
              actor_user_id: actorUserId,
              reported_status: 'IN_PROGRESS',
              progress_note: `[Completion Attempt Preserved] ${summary}`.slice(0, 1000),
              sync_conflict_status: 'PRESERVED_FOR_REVIEW',
              reviewed_by: null,
              reviewed_at: null,
              anonymized_at: null,
              client_recorded_at: now,
              server_received_at: now
            })
            .returningAll()
            .executeTakeFirstOrThrow();

          throw new AppError({
            statusCode: 409,
            code: STANDARD_ERROR_CODES.OFFLINE_ASSIGNMENT_STALE_CONFLICT,
            message: `Assignment is ${locked.status} on server; completion summary preserved for coordinator review.`,
            retryable: false,
            conflictDetails: {
              serverCurrentStatus: locked.status,
              preservedFieldUpdateId: preserved.id,
              syncConflictStatus: 'PRESERVED_FOR_REVIEW',
              localCacheAction: 'PURGE_TASK_CACHE'
            }
          });
        }

        if (locked.version !== expectedVersion) {
          throw AppError.conflict(
            'Assignment version mismatch; refresh before completion.',
            STANDARD_ERROR_CODES.OPTIMISTIC_LOCK_CONFLICT
          );
        }
        if (locked.status !== 'ACCEPTED' && locked.status !== 'IN_PROGRESS') {
          throw AppError.conflict(
            `Assignment cannot complete from ${locked.status} state.`,
            STANDARD_ERROR_CODES.ASSIGNMENT_CONFLICT
          );
        }

        // Add #4 (05_API_SPECIFICATION.md §1.7): every active linked household must belong to this incident and be covered
        const activeLinks = await trx
          .selectFrom('incident_requests')
          .select(['distress_request_id'])
          .where('incident_id', '=', locked.incident_id)
          .where('link_status', '=', 'ACTIVE')
          .execute();
        const activeSet = new Set(activeLinks.map((l) => l.distress_request_id));
        const submittedMap = new Map<string, typeof householdOutcomes[number]>();
        for (const o of householdOutcomes) {
          if (!activeSet.has(o.distressRequestId)) {
            throw AppError.unprocessable(
              `Household ${o.distressRequestId} is not actively linked to assignment incident.`,
              STANDARD_ERROR_CODES.VALIDATION_ERROR
            );
          }
          submittedMap.set(o.distressRequestId, o);
        }
        for (const reqId of activeSet) {
          if (!submittedMap.has(reqId)) {
            throw AppError.unprocessable(
              `Completion requires an explicit outcome for every active linked household (missing ${reqId}).`,
              STANDARD_ERROR_CODES.VALIDATION_ERROR
            );
          }
        }

        for (const outcome of householdOutcomes) {
          const existingOutcome = await trx
            .selectFrom('assignment_household_outcomes')
            .select(['id'])
            .where('assignment_id', '=', assignmentId)
            .where('distress_request_id', '=', outcome.distressRequestId)
            .executeTakeFirst();

          if (existingOutcome) {
            await trx
              .updateTable('assignment_household_outcomes')
              .set({
                outcome_status: outcome.outcomeStatus,
                outcome_notes: outcome.outcomeNotes ?? null,
                recorded_by_user_id: actorUserId,
                recorded_at: now
              })
              .where('id', '=', existingOutcome.id)
              .execute();
          } else {
            await trx
              .insertInto('assignment_household_outcomes')
              .values({
                assignment_id: assignmentId,
                incident_id: locked.incident_id,
                distress_request_id: outcome.distressRequestId,
                region_id: locked.region_id,
                is_simulated: locked.is_simulated,
                outcome_status: outcome.outcomeStatus,
                outcome_notes: outcome.outcomeNotes ?? null,
                anonymized_at: null,
                recorded_by_user_id: actorUserId,
                recorded_at: now
              })
              .execute();
          }
        }

        const assistedCount = householdOutcomes.filter(
          (o) => o.outcomeStatus === 'ASSISTED' || o.outcomeStatus === 'PARTIAL'
        ).length;

        await trx
          .insertInto('resolution_reports')
          .values({
            assignment_id: assignmentId,
            is_simulated: locked.is_simulated,
            summary,
            households_assisted_count: assistedCount,
            submitted_by: actorUserId,
            submitted_at: now
          })
          .execute();

        const updated = await trx
          .updateTable('assignments')
          .set({ status: 'COMPLETED', version: locked.version + 1, updated_at: now })
          .where('id', '=', assignmentId)
          .returningAll()
          .executeTakeFirstOrThrow();

        // Revoke active membership PII scope immediately upon completion
        await trx
          .updateTable('assignment_members')
          .set({ is_active: false, revoked_at: now })
          .where('assignment_id', '=', assignmentId)
          .where('is_active', '=', true)
          .execute();

        if (locked.resource_id) {
          const res = await trx
            .selectFrom('resources')
            .select(['id', 'version'])
            .where('id', '=', locked.resource_id)
            .forUpdate()
            .executeTakeFirst();
          if (res) {
            await trx
              .updateTable('resources')
              .set({ current_status: 'AVAILABLE', version: res.version + 1, updated_at: now })
              .where('id', '=', res.id)
              .execute();
          }
        }

        await trx
          .insertInto('assignment_status_history')
          .values({
            assignment_id: assignmentId,
            is_simulated: locked.is_simulated,
            from_status: locked.status,
            to_status: 'COMPLETED',
            actor_type: 'STAFF_USER',
            actor_user_id: actorUserId,
            reason_code: 'RESPONDER_COMPLETED',
            created_at: now
          })
          .execute();

        if (activeSet.size > 0) {
          await trx
            .updateTable('distress_requests')
            .set({ status: 'COMPLETED', updated_at: now })
            .where('id', 'in', Array.from(activeSet))
            .where('status', 'in', ['RECEIVED', 'UNDER_REVIEW', 'ASSIGNED', 'IN_PROGRESS'])
            .execute();
        }

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'assignment',
          aggregateId: assignmentId,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: locked.region_id,
          actionCode: 'ASSIGNMENT_COMPLETED',
          isSimulated: locked.is_simulated,
          metadata: {
            householdsAssistedCount: assistedCount,
            totalOutcomes: householdOutcomes.length,
            isSimulated: locked.is_simulated
          },
          correlationId
        });

        return {
          id: updated.id,
          incidentId: updated.incident_id,
          regionId: updated.region_id,
          resourceId: updated.resource_id,
          isSimulated: updated.is_simulated,
          status: updated.status,
          instructions: updated.instructions,
          priorityBand: updated.priority_band,
          version: updated.version
        };
      });
    },

    async resolveConflictNote({
      assignmentId,
      updateId,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const asn = await trx
          .selectFrom('assignments')
          .select(['id', 'region_id', 'is_simulated'])
          .where('id', '=', assignmentId)
          .executeTakeFirst();
        if (!asn) return null;

        const target = await trx
          .selectFrom('field_updates')
          .selectAll()
          .where('id', '=', updateId)
          .where('assignment_id', '=', assignmentId)
          .forUpdate()
          .executeTakeFirst();
        if (!target) return null;

        const updated = await trx
          .updateTable('field_updates')
          .set({
            sync_conflict_status: 'REVIEW_RESOLVED',
            reviewed_by: actorUserId,
            reviewed_at: now
          })
          .where('id', '=', updateId)
          .returningAll()
          .executeTakeFirstOrThrow();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'field_update',
          aggregateId: updateId,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: asn.region_id,
          actionCode: 'CONFLICT_NOTE_RESOLVED',
          isSimulated: asn.is_simulated,
          metadata: { assignmentId, isSimulated: asn.is_simulated },
          correlationId
        });

        return {
          fieldUpdateId: updated.id,
          assignmentId: updated.assignment_id,
          syncConflictStatus: updated.sync_conflict_status,
          serverReceivedAt: updated.server_received_at.toISOString()
        };
      });
    }
  };
}
