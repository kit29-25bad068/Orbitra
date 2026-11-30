import type { Kysely } from 'kysely';
import {
  RegionAssignmentItemSchema,
  type RegionAssignmentCreateRequest,
  type RegionAssignmentItem
} from '@orbitra/shared';
import type { Phase2Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { recordTransactionalAuditEvent, type AuditOutboxRepository } from '../audit/index.js';

export interface RegionAssignmentsRepository {
  listAssignments(filter?: { userId?: string; regionId?: string; includeRevoked?: boolean }): Promise<
    RegionAssignmentItem[]
  >;
  createAssignment(input: {
    data: RegionAssignmentCreateRequest;
    actorUserId: string;
    actorRole: string;
    correlationId: string;
  }): Promise<RegionAssignmentItem>;
  revokeAssignment(input: {
    assignmentId: string;
    actorUserId: string;
    actorRole: string;
    correlationId: string;
  }): Promise<RegionAssignmentItem | null>;
}

export function createKyselyRegionAssignmentsRepo(
  db: Kysely<Phase2Database>,
  auditRepo: AuditOutboxRepository
): RegionAssignmentsRepository {
  return {
    async listAssignments(filter): Promise<RegionAssignmentItem[]> {
      let query = db
        .selectFrom('user_region_assignments')
        .selectAll()
        .orderBy('assigned_at', 'desc')
        .limit(200);

      if (filter?.userId) query = query.where('user_id', '=', filter.userId);
      if (filter?.regionId) query = query.where('region_id', '=', filter.regionId);
      if (!filter?.includeRevoked) query = query.where('revoked_at', 'is', null);

      const rows = await query.execute();
      return rows.map((r) =>
        RegionAssignmentItemSchema.parse({
          id: r.id,
          userId: r.user_id,
          regionId: r.region_id,
          districtId: r.district_id,
          assignedBy: r.assigned_by,
          assignedAt: new Date(r.assigned_at).toISOString(),
          revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null
        })
      );
    },

    async createAssignment(input): Promise<RegionAssignmentItem> {
      const existingUser = await db
        .selectFrom('users')
        .select('id')
        .where('id', '=', input.data.userId)
        .executeTakeFirst();
      if (!existingUser) {
        throw AppError.notFound('Target user not found.');
      }
      const existingRegion = await db
        .selectFrom('regions')
        .select('id')
        .where('id', '=', input.data.regionId)
        .executeTakeFirst();
      if (!existingRegion) {
        throw AppError.notFound('Target region not found.');
      }

      const row = await db
        .insertInto('user_region_assignments')
        .values({
          user_id: input.data.userId,
          region_id: input.data.regionId,
          district_id: input.data.districtId ?? null,
          assigned_by: input.actorUserId,
          revoked_at: null
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      await recordTransactionalAuditEvent(auditRepo, {
        aggregateType: 'user_region_assignment',
        aggregateId: row.id,
        actorType: 'STAFF_USER',
        actorUserId: input.actorUserId,
        actorRole: input.actorRole,
        regionId: row.region_id,
        actionCode: 'ADMIN_REGION_ASSIGNED',
        metadata: { targetUserId: row.user_id, districtId: row.district_id },
        correlationId: input.correlationId
      });

      return RegionAssignmentItemSchema.parse({
        id: row.id,
        userId: row.user_id,
        regionId: row.region_id,
        districtId: row.district_id,
        assignedBy: row.assigned_by,
        assignedAt: new Date(row.assigned_at).toISOString(),
        revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null
      });
    },

    async revokeAssignment(input): Promise<RegionAssignmentItem | null> {
      const existing = await db
        .selectFrom('user_region_assignments')
        .selectAll()
        .where('id', '=', input.assignmentId)
        .executeTakeFirst();
      if (!existing) return null;

      const now = new Date();
      const row = await db
        .updateTable('user_region_assignments')
        .set({ revoked_at: now })
        .where('id', '=', input.assignmentId)
        .returningAll()
        .executeTakeFirstOrThrow();

      await recordTransactionalAuditEvent(auditRepo, {
        aggregateType: 'user_region_assignment',
        aggregateId: row.id,
        actorType: 'STAFF_USER',
        actorUserId: input.actorUserId,
        actorRole: input.actorRole,
        regionId: row.region_id,
        actionCode: 'ADMIN_REGION_REVOKED',
        metadata: { targetUserId: row.user_id },
        correlationId: input.correlationId
      });

      return RegionAssignmentItemSchema.parse({
        id: row.id,
        userId: row.user_id,
        regionId: row.region_id,
        districtId: row.district_id,
        assignedBy: row.assigned_by,
        assignedAt: new Date(row.assigned_at).toISOString(),
        revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null
      });
    }
  };
}
