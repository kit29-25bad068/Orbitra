import type { Kysely } from 'kysely';
import {
  STANDARD_ERROR_CODES,
  type InventoryItemSummary,
  type InventoryMovementResponse,
  type ResourceSummary,
  type TeamSummary
} from '@orbitra/shared';
import type { Phase2Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { createKyselyAuditOutboxRepo, recordTransactionalAuditEvent } from '../audit/index.js';
import type { ResourcesRepository } from './resourcesRepoTypes.js';

function toResourceSummary(row: {
  id: string;
  region_id: string;
  category_id: string;
  is_simulated: boolean;
  name: string;
  resource_type: ResourceSummary['resourceType'];
  current_status: ResourceSummary['currentStatus'];
  capabilities_json: string[];
  version: number;
}): ResourceSummary {
  return {
    id: row.id,
    regionId: row.region_id,
    categoryId: row.category_id,
    isSimulated: row.is_simulated,
    name: row.name,
    resourceType: row.resource_type,
    currentStatus: row.current_status,
    capabilities: Array.isArray(row.capabilities_json) ? row.capabilities_json : [],
    version: row.version
  };
}

function toInventorySummary(row: {
  id: string;
  region_id: string;
  category_id: string;
  is_simulated: boolean;
  item_name: string;
  unit: string;
  quantity_on_hand: number;
  quantity_reserved: number;
  quantity_available: number;
  version: number;
}): InventoryItemSummary {
  return {
    id: row.id,
    regionId: row.region_id,
    categoryId: row.category_id,
    isSimulated: row.is_simulated,
    itemName: row.item_name,
    unit: row.unit,
    quantityOnHand: row.quantity_on_hand,
    quantityReserved: row.quantity_reserved,
    quantityAvailable: row.quantity_available,
    version: row.version
  };
}

export function createKyselyResourcesRepo(db: Kysely<Phase2Database>): ResourcesRepository {
  return {
    async listResources({ regionIds, includeSimulated, cursor, limit }) {
      if (regionIds.length === 0) {
        return { items: [], nextCursor: null, hasMore: false };
      }

      let query = db
        .selectFrom('resources')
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
      const items = sliced.map(toResourceSummary);
      return { items, nextCursor: hasMore ? items.at(-1)?.id ?? null : null, hasMore };
    },

    async getResourceScopeMeta(resourceId) {
      const row = await db
        .selectFrom('resources')
        .select(['id', 'region_id', 'is_simulated'])
        .where('id', '=', resourceId)
        .executeTakeFirst();
      if (!row) return null;
      return { id: row.id, regionId: row.region_id, isSimulated: row.is_simulated };
    },

    async getResourceById({ resourceId, includeSimulated }) {
      const row = await db
        .selectFrom('resources')
        .selectAll()
        .where('id', '=', resourceId)
        .executeTakeFirst();
      if (!row || (row.is_simulated && !includeSimulated)) return null;
      return toResourceSummary(row);
    },

    async createResource({
      regionId,
      categoryId,
      name,
      resourceType,
      capabilities,
      isSimulated,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const category = await trx
          .selectFrom('resource_categories')
          .select(['id', 'kind', 'is_active'])
          .where('id', '=', categoryId)
          .executeTakeFirst();
        if (!category || !category.is_active || category.kind !== 'REUSABLE_ASSET') {
          throw AppError.unprocessable(
            'Resource categoryId must reference an active REUSABLE_ASSET category.',
            STANDARD_ERROR_CODES.VALIDATION_ERROR
          );
        }

        const inserted = await trx
          .insertInto('resources')
          .values({
            region_id: regionId,
            category_id: categoryId,
            category_kind: 'REUSABLE_ASSET',
            is_simulated: isSimulated,
            name,
            resource_type: resourceType,
            capabilities_json: capabilities ?? [],
            current_status: 'AVAILABLE',
            version: 1,
            created_at: now,
            updated_at: now
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        await trx
          .insertInto('resource_availability')
          .values({
            resource_id: inserted.id,
            is_simulated: isSimulated,
            availability_status: 'AVAILABLE',
            effective_from: now,
            effective_until: null,
            reason: 'Initial resource registration',
            recorded_by: actorUserId,
            created_at: now
          })
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'resource',
          aggregateId: inserted.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId,
          actionCode: 'RESOURCE_CREATED',
          isSimulated,
          metadata: { resourceType, isSimulated },
          correlationId
        });

        return toResourceSummary(inserted);
      });
    },

    async patchResource({
      resourceId,
      expectedVersion,
      currentStatus,
      reason,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const locked = await trx
          .selectFrom('resources')
          .selectAll()
          .where('id', '=', resourceId)
          .forUpdate()
          .executeTakeFirst();
        if (!locked) {
          throw AppError.notFound('Resource not found.');
        }
        if (locked.version !== expectedVersion) {
          throw AppError.conflict(
            'Resource version mismatch; refresh and retry.',
            STANDARD_ERROR_CODES.OPTIMISTIC_LOCK_CONFLICT
          );
        }
        if (locked.current_status === 'ASSIGNED' && currentStatus !== undefined) {
          throw AppError.conflict(
            'Resource is currently ASSIGNED; cancel/complete the assignment before changing resource status.',
            STANDARD_ERROR_CODES.ASSIGNMENT_CONFLICT
          );
        }

        const nextStatus = currentStatus ?? locked.current_status;
        const updated = await trx
          .updateTable('resources')
          .set({
            current_status: nextStatus,
            version: locked.version + 1,
            updated_at: now
          })
          .where('id', '=', resourceId)
          .returningAll()
          .executeTakeFirstOrThrow();

        await trx
          .insertInto('resource_availability')
          .values({
            resource_id: resourceId,
            is_simulated: locked.is_simulated,
            availability_status: nextStatus,
            effective_from: now,
            effective_until: null,
            reason: reason ?? null,
            recorded_by: actorUserId,
            created_at: now
          })
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'resource',
          aggregateId: resourceId,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: locked.region_id,
          actionCode: 'RESOURCE_UPDATED',
          isSimulated: locked.is_simulated,
          metadata: {
            fromStatus: locked.current_status,
            toStatus: nextStatus,
            isSimulated: locked.is_simulated
          },
          correlationId
        });

        return toResourceSummary(updated);
      });
    },

    async listTeams({ regionIds, includeSimulated, cursor, limit }) {
      if (regionIds.length === 0) {
        return { items: [], nextCursor: null, hasMore: false };
      }

      let query = db
        .selectFrom('response_teams')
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
      const teamIds = sliced.map((r) => r.id);
      const members =
        teamIds.length > 0
          ? await db
              .selectFrom('team_members')
              .select(['team_id', 'user_id'])
              .where('team_id', 'in', teamIds)
              .where('is_active', '=', true)
              .execute()
          : [];
      const memberMap = new Map<string, string[]>();
      for (const m of members) {
        const list = memberMap.get(m.team_id) ?? [];
        list.push(m.user_id);
        memberMap.set(m.team_id, list);
      }

      const items: TeamSummary[] = sliced.map((row) => ({
        id: row.id,
        regionId: row.region_id,
        resourceId: row.resource_id,
        isSimulated: row.is_simulated,
        teamName: row.team_name,
        teamLeadUserId: row.team_lead_user_id,
        isActive: row.is_active,
        memberUserIds: memberMap.get(row.id) ?? []
      }));

      return { items, nextCursor: hasMore ? items.at(-1)?.id ?? null : null, hasMore };
    },

    async getTeamScopeMeta(teamId) {
      const row = await db
        .selectFrom('response_teams')
        .select(['id', 'region_id', 'is_simulated'])
        .where('id', '=', teamId)
        .executeTakeFirst();
      if (!row) return null;
      return { id: row.id, regionId: row.region_id, isSimulated: row.is_simulated };
    },

    async getTeamById({ teamId, includeSimulated }) {
      const row = await db
        .selectFrom('response_teams')
        .selectAll()
        .where('id', '=', teamId)
        .executeTakeFirst();
      if (!row || (row.is_simulated && !includeSimulated)) return null;
      const members = await db
        .selectFrom('team_members')
        .select(['user_id'])
        .where('team_id', '=', teamId)
        .where('is_active', '=', true)
        .execute();

      return {
        id: row.id,
        regionId: row.region_id,
        resourceId: row.resource_id,
        isSimulated: row.is_simulated,
        teamName: row.team_name,
        teamLeadUserId: row.team_lead_user_id,
        isActive: row.is_active,
        memberUserIds: members.map((m) => m.user_id)
      };
    },

    async createTeam({
      regionId,
      resourceId,
      teamName,
      teamLeadUserId,
      memberUserIds,
      isSimulated,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const resource = await trx
          .selectFrom('resources')
          .select(['id', 'region_id', 'is_simulated', 'resource_type'])
          .where('id', '=', resourceId)
          .forUpdate()
          .executeTakeFirst();

        if (!resource) {
          throw AppError.notFound('Backing resource not found.');
        }
        if (resource.region_id !== regionId) {
          throw AppError.forbidden(
            'Backing resource falls outside team region.',
            STANDARD_ERROR_CODES.FORBIDDEN_REGION
          );
        }
        if (resource.is_simulated !== isSimulated) {
          throw AppError.conflict(
            'Team and backing resource isSimulated modes must match.',
            STANDARD_ERROR_CODES.VALIDATION_ERROR
          );
        }

        const existingTeam = await trx
          .selectFrom('response_teams')
          .select(['id'])
          .where('resource_id', '=', resourceId)
          .executeTakeFirst();
        if (existingTeam) {
          throw AppError.conflict(
            'Backing resource is already linked to a response team.',
            STANDARD_ERROR_CODES.ASSIGNMENT_CONFLICT
          );
        }

        // Validate every member is ACTIVE, region-assigned, and FIELD_RESPONDER or VERIFIED VOLUNTEER
        const users = await trx
          .selectFrom('users as u')
          .innerJoin('user_roles as ur', 'ur.user_id', 'u.id')
          .innerJoin('roles as r', 'r.id', 'ur.role_id')
          .leftJoin('volunteer_profiles as vp', 'vp.user_id', 'u.id')
          .select([
            'u.id',
            'u.account_status',
            'r.code as role_code',
            'vp.verification_status'
          ])
          .where('u.id', 'in', memberUserIds)
          .execute();

        const regionAssignments = await trx
          .selectFrom('user_region_assignments')
          .select(['user_id'])
          .where('user_id', 'in', memberUserIds)
          .where('region_id', '=', regionId)
          .where('revoked_at', 'is', null)
          .execute();
        const regionAssignedSet = new Set(regionAssignments.map((a) => a.user_id));

        const userMap = new Map(users.map((u) => [u.id, u]));
        const memberRows: Array<{
          userId: string;
          memberRole: 'LEAD' | 'RESPONDER' | 'VERIFIED_VOLUNTEER';
        }> = [];

        for (const uid of memberUserIds) {
          const u = userMap.get(uid);
          if (!u || u.account_status !== 'ACTIVE') {
            throw AppError.unprocessable(
              `Team member ${uid} does not exist or is not ACTIVE.`,
              STANDARD_ERROR_CODES.VALIDATION_ERROR
            );
          }
          if (!regionAssignedSet.has(uid)) {
            throw AppError.forbidden(
              `Team member ${uid} is not actively assigned to region ${regionId}.`,
              STANDARD_ERROR_CODES.FORBIDDEN_REGION
            );
          }
          if (u.role_code === 'VOLUNTEER') {
            if (u.verification_status !== 'VERIFIED') {
              throw AppError.forbidden(
                `Volunteer member ${uid} must be VERIFIED before joining a response team.`,
                STANDARD_ERROR_CODES.VOLUNTEER_NOT_VERIFIED
              );
            }
          } else if (u.role_code !== 'FIELD_RESPONDER') {
            throw AppError.unprocessable(
              `Team member ${uid} must hold FIELD_RESPONDER or VERIFIED VOLUNTEER role.`,
              STANDARD_ERROR_CODES.VALIDATION_ERROR
            );
          }

          memberRows.push({
            userId: uid,
            memberRole:
              uid === teamLeadUserId
                ? 'LEAD'
                : u.role_code === 'VOLUNTEER'
                  ? 'VERIFIED_VOLUNTEER'
                  : 'RESPONDER'
          });
        }

        const insertedTeam = await trx
          .insertInto('response_teams')
          .values({
            region_id: regionId,
            resource_id: resourceId,
            is_simulated: isSimulated,
            team_name: teamName,
            team_lead_user_id: teamLeadUserId,
            is_active: true,
            created_at: now,
            updated_at: now
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        for (const mr of memberRows) {
          await trx
            .insertInto('team_members')
            .values({
              team_id: insertedTeam.id,
              region_id: regionId,
              is_simulated: isSimulated,
              user_id: mr.userId,
              member_role: mr.memberRole,
              is_active: true,
              joined_at: now,
              left_at: null
            })
            .execute();
        }

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'response_team',
          aggregateId: insertedTeam.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId,
          actionCode: 'TEAM_CREATED',
          isSimulated,
          metadata: { memberCount: memberRows.length, isSimulated },
          correlationId
        });

        return {
          id: insertedTeam.id,
          regionId: insertedTeam.region_id,
          resourceId: insertedTeam.resource_id,
          isSimulated: insertedTeam.is_simulated,
          teamName: insertedTeam.team_name,
          teamLeadUserId: insertedTeam.team_lead_user_id,
          isActive: insertedTeam.is_active,
          memberUserIds
        };
      });
    },

    async listInventoryItems({ regionIds, includeSimulated, cursor, limit }) {
      if (regionIds.length === 0) {
        return { items: [], nextCursor: null, hasMore: false };
      }

      let query = db
        .selectFrom('resource_inventory_items')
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
      const items = sliced.map(toInventorySummary);
      return { items, nextCursor: hasMore ? items.at(-1)?.id ?? null : null, hasMore };
    },

    async getInventoryItemScopeMeta(itemId) {
      const row = await db
        .selectFrom('resource_inventory_items')
        .select(['id', 'region_id', 'is_simulated'])
        .where('id', '=', itemId)
        .executeTakeFirst();
      if (!row) return null;
      return { id: row.id, regionId: row.region_id, isSimulated: row.is_simulated };
    },

    async getInventoryItemById({ itemId, includeSimulated }) {
      const row = await db
        .selectFrom('resource_inventory_items')
        .selectAll()
        .where('id', '=', itemId)
        .executeTakeFirst();
      if (!row || (row.is_simulated && !includeSimulated)) return null;
      return toInventorySummary(row);
    },

    async createInventoryItem({
      regionId,
      categoryId,
      itemName,
      unit,
      initialQuantityOnHand,
      isSimulated,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }) {
      return db.transaction().execute(async (trx) => {
        const category = await trx
          .selectFrom('resource_categories')
          .select(['id', 'kind', 'is_active'])
          .where('id', '=', categoryId)
          .executeTakeFirst();
        if (!category || !category.is_active || category.kind !== 'CONSUMABLE_SUPPLY') {
          throw AppError.unprocessable(
            'Inventory categoryId must reference an active CONSUMABLE_SUPPLY category.',
            STANDARD_ERROR_CODES.VALIDATION_ERROR
          );
        }

        const inserted = await trx
          .insertInto('resource_inventory_items')
          .values({
            region_id: regionId,
            category_id: categoryId,
            category_kind: 'CONSUMABLE_SUPPLY',
            is_simulated: isSimulated,
            item_name: itemName,
            unit,
            quantity_on_hand: initialQuantityOnHand,
            quantity_reserved: 0,
            version: 1,
            created_at: now,
            updated_at: now
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'inventory_item',
          aggregateId: inserted.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId,
          actionCode: 'INVENTORY_ITEM_CREATED',
          isSimulated,
          metadata: { initialQuantityOnHand, isSimulated },
          correlationId
        });

        return toInventorySummary(inserted);
      });
    },

    async recordInventoryMovement({
      movement,
      idempotencyKey,
      endpointKey,
      actorScope,
      actorUserId,
      actorRole,
      correlationId,
      now = new Date()
    }): Promise<InventoryMovementResponse> {
      return db.transaction().execute(async (trx) => {
        const lockedItem = await trx
          .selectFrom('resource_inventory_items')
          .selectAll()
          .where('id', '=', movement.inventoryItemId)
          .forUpdate()
          .executeTakeFirst();

        if (!lockedItem) {
          throw AppError.notFound('Inventory item not found.');
        }

        let assignmentId: string | null = null;
        if ('assignmentId' in movement && movement.assignmentId) {
          assignmentId = movement.assignmentId;
          const asn = await trx
            .selectFrom('assignments')
            .select(['id', 'region_id', 'is_simulated'])
            .where('id', '=', assignmentId)
            .executeTakeFirst();
          if (!asn) {
            throw AppError.notFound('Target assignment not found.');
          }
          if (asn.region_id !== lockedItem.region_id) {
            throw AppError.forbidden(
              'Assignment falls outside inventory region.',
              STANDARD_ERROR_CODES.FORBIDDEN_REGION
            );
          }
          if (asn.is_simulated !== lockedItem.is_simulated) {
            throw AppError.conflict(
              'Inventory item and assignment simulation modes must match.',
              STANDARD_ERROR_CODES.VALIDATION_ERROR
            );
          }
        }

        const resultingOnHand = lockedItem.quantity_on_hand + movement.onHandDelta;
        const resultingReserved = lockedItem.quantity_reserved + movement.reservedDelta;
        const resultingAvailable = resultingOnHand - resultingReserved;

        if (resultingOnHand < 0 || resultingReserved < 0 || resultingAvailable < 0) {
          throw AppError.unprocessable(
            'Insufficient inventory balance for requested movement (negative stock prevented).',
            'INSUFFICIENT_INVENTORY'
          );
        }

        if (movement.movementType === 'DISPATCH') {
          if (movement.reservedDelta === 0 && lockedItem.quantity_available < Math.abs(movement.onHandDelta)) {
            throw AppError.unprocessable(
              'Insufficient available unreserved stock for dispatch.',
              'INSUFFICIENT_INVENTORY'
            );
          }
          if (
            movement.reservedDelta !== 0 &&
            (movement.reservedDelta !== movement.onHandDelta ||
              lockedItem.quantity_reserved < Math.abs(movement.reservedDelta))
          ) {
            throw AppError.unprocessable(
              'Insufficient reserved stock to fulfill dispatch reservation.',
              'INSUFFICIENT_INVENTORY'
            );
          }
        }

        const insertedMovement = await trx
          .insertInto('resource_inventory_movements')
          .values({
            inventory_item_id: lockedItem.id,
            region_id: lockedItem.region_id,
            assignment_id: assignmentId,
            is_simulated: lockedItem.is_simulated,
            idempotency_key: idempotencyKey,
            endpoint_key: endpointKey,
            actor_scope: actorScope,
            movement_type: movement.movementType,
            on_hand_delta: movement.onHandDelta,
            reserved_delta: movement.reservedDelta,
            resulting_on_hand: resultingOnHand,
            resulting_reserved: resultingReserved,
            actor_user_id: actorUserId,
            notes: movement.notes ?? null,
            created_at: now
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        const updatedItem = await trx
          .updateTable('resource_inventory_items')
          .set({
            quantity_on_hand: resultingOnHand,
            quantity_reserved: resultingReserved,
            version: lockedItem.version + 1,
            updated_at: now
          })
          .where('id', '=', lockedItem.id)
          .returningAll()
          .executeTakeFirstOrThrow();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'inventory_movement',
          aggregateId: insertedMovement.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: lockedItem.region_id,
          actionCode: `INVENTORY_${movement.movementType}`,
          isSimulated: lockedItem.is_simulated,
          metadata: {
            inventoryItemId: lockedItem.id,
            onHandDelta: movement.onHandDelta,
            reservedDelta: movement.reservedDelta,
            isSimulated: lockedItem.is_simulated
          },
          correlationId
        });

        return {
          movementId: insertedMovement.id,
          inventoryItemId: updatedItem.id,
          movementType: movement.movementType,
          onHandDelta: movement.onHandDelta,
          reservedDelta: movement.reservedDelta,
          quantityOnHand: updatedItem.quantity_on_hand,
          quantityReserved: updatedItem.quantity_reserved,
          quantityAvailable: updatedItem.quantity_available,
          createdAt: insertedMovement.created_at.toISOString()
        };
      });
    }
  };
}
