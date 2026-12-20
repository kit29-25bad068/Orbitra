import { z } from 'zod';
import {
  PriorityBandSchema,
  scoreToPriorityBand,
  type PriorityBand
} from './phase6.js';

export const RESOURCE_CATEGORY_KINDS = ['REUSABLE_ASSET', 'CONSUMABLE_SUPPLY'] as const;
export const ResourceCategoryKindSchema = z.enum(RESOURCE_CATEGORY_KINDS);
export type ResourceCategoryKind = z.infer<typeof ResourceCategoryKindSchema>;

export const RESOURCE_TYPES = ['TEAM', 'VEHICLE', 'BOAT', 'EQUIPMENT'] as const;
export const ResourceTypeSchema = z.enum(RESOURCE_TYPES);
export type ResourceType = z.infer<typeof ResourceTypeSchema>;

export const RESOURCE_STATUSES = ['AVAILABLE', 'ASSIGNED', 'MAINTENANCE', 'UNAVAILABLE'] as const;
export const ResourceStatusSchema = z.enum(RESOURCE_STATUSES);
export type ResourceStatus = z.infer<typeof ResourceStatusSchema>;

export const TEAM_MEMBER_ROLES = ['LEAD', 'RESPONDER', 'VERIFIED_VOLUNTEER'] as const;
export const TeamMemberRoleSchema = z.enum(TEAM_MEMBER_ROLES);
export type TeamMemberRole = z.infer<typeof TeamMemberRoleSchema>;

export const INVENTORY_MOVEMENT_TYPES = [
  'RESTOCK',
  'RESERVE',
  'RELEASE',
  'DISPATCH',
  'RETURN',
  'ADJUSTMENT'
] as const;
export const InventoryMovementTypeSchema = z.enum(INVENTORY_MOVEMENT_TYPES);
export type InventoryMovementType = z.infer<typeof InventoryMovementTypeSchema>;

export const ASSIGNMENT_STATUSES = [
  'CREATED',
  'ASSIGNED',
  'ACCEPTED',
  'IN_PROGRESS',
  'COMPLETED',
  'DECLINED',
  'CANCELLED',
  'REASSIGNED'
] as const;
export const AssignmentStatusSchema = z.enum(ASSIGNMENT_STATUSES);
export type AssignmentStatus = z.infer<typeof AssignmentStatusSchema>;

export const TERMINAL_ASSIGNMENT_STATUSES: readonly AssignmentStatus[] = [
  'COMPLETED',
  'DECLINED',
  'CANCELLED',
  'REASSIGNED'
];

export const HOUSEHOLD_OUTCOME_STATUSES = [
  'PENDING',
  'ASSISTED',
  'PARTIAL',
  'UNABLE_TO_LOCATE',
  'REFUSED',
  'REFERRED'
] as const;
export const HouseholdOutcomeStatusSchema = z.enum(HOUSEHOLD_OUTCOME_STATUSES);
export type HouseholdOutcomeStatus = z.infer<typeof HouseholdOutcomeStatusSchema>;

export const COMPLETION_HOUSEHOLD_OUTCOME_STATUSES = [
  'ASSISTED',
  'PARTIAL',
  'UNABLE_TO_LOCATE',
  'REFUSED',
  'REFERRED'
] as const;
export const CompletionHouseholdOutcomeStatusSchema = z.enum(COMPLETION_HOUSEHOLD_OUTCOME_STATUSES);

export const FIELD_UPDATE_SYNC_CONFLICT_STATUSES = [
  'NONE',
  'PRESERVED_FOR_REVIEW',
  'REVIEW_RESOLVED'
] as const;
export const FieldUpdateSyncConflictStatusSchema = z.enum(FIELD_UPDATE_SYNC_CONFLICT_STATUSES);
export type FieldUpdateSyncConflictStatus = z.infer<typeof FieldUpdateSyncConflictStatusSchema>;

/**
 * Explainable Deterministic Incident Prioritization Engine (DEC-13: AI_ENABLED=false independent).
 */
export interface PriorityFactorBreakdown {
  engine: 'DETERMINISTIC_RULES_V1';
  aiEnabled: false;
  maxDistressScore: number;
  householdCount: number;
  totalAffectedPeople: number;
  hasCriticalOrMedicalNeed: boolean;
  vulnerabilityBonus: number;
  clusterBonus: number;
  computedScore: number;
  computedBand: PriorityBand;
}

export function computeDeterministicIncidentPriority(input: {
  maxHouseholdScore: number;
  householdCount: number;
  totalAffectedPeople: number;
  hasMedicalOrCritical: boolean;
  hasVulnerableHousehold: boolean;
}): { score: number; band: PriorityBand; factors: PriorityFactorBreakdown } {
  const clusterBonus = Math.min(12, Math.max(0, (input.householdCount - 1) * 3));
  const peopleBonus = Math.min(10, Math.floor(Math.max(0, input.totalAffectedPeople - 2) / 2));
  const vulnerabilityBonus =
    (input.hasMedicalOrCritical ? 6 : 0) + (input.hasVulnerableHousehold ? 4 : 0);
  const rawScore = Math.min(
    100,
    Math.max(0, input.maxHouseholdScore + clusterBonus + peopleBonus + vulnerabilityBonus)
  );
  const band = scoreToPriorityBand(rawScore);
  return {
    score: rawScore,
    band,
    factors: {
      engine: 'DETERMINISTIC_RULES_V1',
      aiEnabled: false,
      maxDistressScore: input.maxHouseholdScore,
      householdCount: input.householdCount,
      totalAffectedPeople: input.totalAffectedPeople,
      hasCriticalOrMedicalNeed: input.hasMedicalOrCritical,
      vulnerabilityBonus,
      clusterBonus,
      computedScore: rawScore,
      computedBand: band
    }
  };
}

export const PriorityReviewRequestSchema = z.object({
  overrideScore: z.number().int().min(0).max(100),
  overrideBand: PriorityBandSchema,
  overrideReason: z.string().trim().min(5).max(500)
});
export type PriorityReviewRequest = z.infer<typeof PriorityReviewRequestSchema>;

export const ResourceSummarySchema = z.object({
  id: z.string().uuid(),
  regionId: z.string().uuid(),
  categoryId: z.string().uuid(),
  isSimulated: z.boolean(),
  name: z.string().min(1),
  resourceType: ResourceTypeSchema,
  currentStatus: ResourceStatusSchema,
  capabilities: z.array(z.string()).optional(),
  version: z.number().int().min(1)
});
export type ResourceSummary = z.infer<typeof ResourceSummarySchema>;

export const ResourceCreateRequestSchema = z.object({
  regionId: z.string().uuid(),
  categoryId: z.string().uuid(),
  name: z.string().trim().min(2).max(140),
  resourceType: ResourceTypeSchema,
  capabilities: z.array(z.string().trim().min(1).max(80)).max(25).optional(),
  isSimulated: z.boolean()
});
export type ResourceCreateRequest = z.infer<typeof ResourceCreateRequestSchema>;

export const ResourcePatchRequestSchema = z
  .object({
    currentStatus: z.enum(['AVAILABLE', 'MAINTENANCE', 'UNAVAILABLE']).optional(),
    reason: z.string().trim().max(300).optional(),
    version: z.number().int().min(1)
  })
  .refine((v) => v.currentStatus !== undefined || v.reason !== undefined, {
    message: 'At least currentStatus or reason must be provided.'
  });
export type ResourcePatchRequest = z.infer<typeof ResourcePatchRequestSchema>;

export const TeamSummarySchema = z.object({
  id: z.string().uuid(),
  regionId: z.string().uuid(),
  resourceId: z.string().uuid(),
  isSimulated: z.boolean(),
  teamName: z.string().min(1),
  teamLeadUserId: z.string().uuid(),
  isActive: z.boolean(),
  memberUserIds: z.array(z.string().uuid()).optional()
});
export type TeamSummary = z.infer<typeof TeamSummarySchema>;

export const TeamCreateRequestSchema = z
  .object({
    regionId: z.string().uuid(),
    resourceId: z.string().uuid(),
    teamName: z.string().trim().min(2).max(140),
    teamLeadUserId: z.string().uuid(),
    memberUserIds: z.array(z.string().uuid()).min(1).max(50),
    isSimulated: z.boolean()
  })
  .refine((v) => new Set(v.memberUserIds).size === v.memberUserIds.length, {
    message: 'memberUserIds must contain unique UUIDs.',
    path: ['memberUserIds']
  })
  .refine((v) => v.memberUserIds.includes(v.teamLeadUserId), {
    message: 'teamLeadUserId must be included in memberUserIds.',
    path: ['teamLeadUserId']
  });
export type TeamCreateRequest = z.infer<typeof TeamCreateRequestSchema>;

export const InventoryItemSummarySchema = z.object({
  id: z.string().uuid(),
  regionId: z.string().uuid(),
  categoryId: z.string().uuid(),
  isSimulated: z.boolean(),
  itemName: z.string().min(1),
  unit: z.string().min(1),
  quantityOnHand: z.number().int().min(0),
  quantityReserved: z.number().int().min(0),
  quantityAvailable: z.number().int().min(0),
  version: z.number().int().min(1)
});
export type InventoryItemSummary = z.infer<typeof InventoryItemSummarySchema>;

export const InventoryItemCreateRequestSchema = z.object({
  regionId: z.string().uuid(),
  categoryId: z.string().uuid(),
  itemName: z.string().trim().min(2).max(120),
  unit: z.string().trim().min(1).max(30),
  initialQuantityOnHand: z.number().int().min(0),
  isSimulated: z.boolean()
});
export type InventoryItemCreateRequest = z.infer<typeof InventoryItemCreateRequestSchema>;

export const RestockMovementRequestSchema = z.object({
  movementType: z.literal('RESTOCK'),
  inventoryItemId: z.string().uuid(),
  onHandDelta: z.number().int().min(1),
  reservedDelta: z.literal(0),
  notes: z.string().trim().max(300).optional()
});

export const ReserveMovementRequestSchema = z.object({
  movementType: z.literal('RESERVE'),
  inventoryItemId: z.string().uuid(),
  assignmentId: z.string().uuid(),
  onHandDelta: z.literal(0),
  reservedDelta: z.number().int().min(1),
  notes: z.string().trim().max(300).optional()
});

export const ReleaseMovementRequestSchema = z.object({
  movementType: z.literal('RELEASE'),
  inventoryItemId: z.string().uuid(),
  assignmentId: z.string().uuid(),
  onHandDelta: z.literal(0),
  reservedDelta: z.number().int().max(-1),
  notes: z.string().trim().max(300).optional()
});

export const DispatchMovementRequestSchema = z
  .object({
    movementType: z.literal('DISPATCH'),
    inventoryItemId: z.string().uuid(),
    assignmentId: z.string().uuid(),
    onHandDelta: z.number().int().max(-1),
    reservedDelta: z.number().int().max(0),
    notes: z.string().trim().max(300).optional()
  })
  .refine((v) => v.reservedDelta === 0 || v.reservedDelta === v.onHandDelta, {
    message: 'DISPATCH reservedDelta must be either 0 (unreserved dispatch) or equal to onHandDelta (fulfilling reservation).'
  });

export const ReturnMovementRequestSchema = z.object({
  movementType: z.literal('RETURN'),
  inventoryItemId: z.string().uuid(),
  assignmentId: z.string().uuid().optional(),
  onHandDelta: z.number().int().min(1),
  reservedDelta: z.literal(0),
  notes: z.string().trim().max(300).optional()
});

export const AdjustmentMovementRequestSchema = z
  .object({
    movementType: z.literal('ADJUSTMENT'),
    inventoryItemId: z.string().uuid(),
    onHandDelta: z.number().int(),
    reservedDelta: z.number().int(),
    notes: z.string().trim().min(5).max(300)
  })
  .refine((v) => v.onHandDelta !== 0 || v.reservedDelta !== 0, {
    message: 'ADJUSTMENT must change onHandDelta or reservedDelta.'
  });

export const InventoryMovementRequestSchema = z.discriminatedUnion('movementType', [
  RestockMovementRequestSchema,
  ReserveMovementRequestSchema,
  ReleaseMovementRequestSchema,
  DispatchMovementRequestSchema,
  ReturnMovementRequestSchema,
  AdjustmentMovementRequestSchema
]);
export type InventoryMovementRequest = z.infer<typeof InventoryMovementRequestSchema>;

export const InventoryMovementResponseSchema = z.object({
  movementId: z.string().uuid(),
  inventoryItemId: z.string().uuid(),
  movementType: InventoryMovementTypeSchema,
  onHandDelta: z.number().int(),
  reservedDelta: z.number().int(),
  quantityOnHand: z.number().int().min(0),
  quantityReserved: z.number().int().min(0),
  quantityAvailable: z.number().int().min(0),
  createdAt: z.string().datetime()
});
export type InventoryMovementResponse = z.infer<typeof InventoryMovementResponseSchema>;

export const AssignmentCreateRequestSchema = z
  .object({
    incidentId: z.string().uuid(),
    resourceId: z.string().uuid(),
    instructions: z.string().trim().min(5).max(1000),
    memberUserIds: z.array(z.string().uuid()).min(1).max(50),
    isSimulated: z.boolean()
  })
  .refine((v) => new Set(v.memberUserIds).size === v.memberUserIds.length, {
    message: 'memberUserIds must contain unique UUIDs.',
    path: ['memberUserIds']
  });
export type AssignmentCreateRequest = z.infer<typeof AssignmentCreateRequestSchema>;

export const AssignmentHouseholdTargetSchema = z.object({
  distressRequestId: z.string().uuid(),
  referenceCode: z.string().min(1),
  categoryCode: z.string().min(1),
  effectiveAffectedCount: z.number().int().min(1),
  effectiveUrgencyLevel: z.string().min(1),
  locationSummary: z.string().min(1)
});
export type AssignmentHouseholdTarget = z.infer<typeof AssignmentHouseholdTargetSchema>;

export const AssignmentPreservedConflictNoteSchema = z.object({
  fieldUpdateId: z.string().uuid(),
  actorUserId: z.string().uuid(),
  reportedStatus: z.string().nullable(),
  progressNote: z.string().nullable(),
  syncConflictStatus: FieldUpdateSyncConflictStatusSchema,
  clientRecordedAt: z.string().datetime(),
  serverReceivedAt: z.string().datetime()
});
export type AssignmentPreservedConflictNote = z.infer<typeof AssignmentPreservedConflictNoteSchema>;

export const AssignmentSummarySchema = z.object({
  id: z.string().uuid(),
  incidentId: z.string().uuid(),
  regionId: z.string().uuid(),
  resourceId: z.string().uuid().nullable(),
  isSimulated: z.boolean(),
  status: AssignmentStatusSchema,
  instructions: z.string().min(1),
  priorityBand: PriorityBandSchema,
  version: z.number().int().min(1),
  memberUserIds: z.array(z.string().uuid()).optional(),
  householdTargets: z.array(AssignmentHouseholdTargetSchema).optional(),
  preservedConflictNotes: z.array(AssignmentPreservedConflictNoteSchema).optional()
});
export type AssignmentSummary = z.infer<typeof AssignmentSummarySchema>;

export const AssignmentActionRequestSchema = z.object({
  version: z.number().int().min(1),
  reason: z.string().trim().max(500).optional()
});
export type AssignmentActionRequest = z.infer<typeof AssignmentActionRequestSchema>;

export const AssignmentReassignRequestSchema = z
  .object({
    version: z.number().int().min(1),
    newResourceId: z.string().uuid(),
    newMemberUserIds: z.array(z.string().uuid()).min(1).max(50),
    reason: z.string().trim().min(5).max(500)
  })
  .refine((v) => new Set(v.newMemberUserIds).size === v.newMemberUserIds.length, {
    message: 'newMemberUserIds must contain unique UUIDs.',
    path: ['newMemberUserIds']
  });
export type AssignmentReassignRequest = z.infer<typeof AssignmentReassignRequestSchema>;

export const AssignmentStatusPatchRequestSchema = z.object({
  status: z.literal('IN_PROGRESS'),
  version: z.number().int().min(1)
});
export type AssignmentStatusPatchRequest = z.infer<typeof AssignmentStatusPatchRequestSchema>;

export const FieldUpdateRequestSchema = z.object({
  clientUpdateId: z.string().uuid(),
  reportedStatus: z.enum(['ACCEPTED', 'IN_PROGRESS']).optional(),
  progressNote: z.string().trim().min(2).max(1000),
  clientRecordedAt: z.string().datetime()
});
export type FieldUpdateRequest = z.infer<typeof FieldUpdateRequestSchema>;

export const FieldUpdateResponseSchema = z.object({
  fieldUpdateId: z.string().uuid(),
  assignmentId: z.string().uuid(),
  syncConflictStatus: FieldUpdateSyncConflictStatusSchema,
  serverReceivedAt: z.string().datetime()
});
export type FieldUpdateResponse = z.infer<typeof FieldUpdateResponseSchema>;

export const AssignmentCompleteRequestSchema = z.object({
  version: z.number().int().min(1),
  summary: z.string().trim().min(5).max(1000),
  householdOutcomes: z
    .array(
      z.object({
        distressRequestId: z.string().uuid(),
        outcomeStatus: CompletionHouseholdOutcomeStatusSchema,
        outcomeNotes: z.string().trim().max(500).optional()
      })
    )
    .min(1)
    .max(200)
});
export type AssignmentCompleteRequest = z.infer<typeof AssignmentCompleteRequestSchema>;

export const OfflineConflictDetailsSchema = z.object({
  serverCurrentStatus: AssignmentStatusSchema,
  preservedFieldUpdateId: z.string().uuid(),
  syncConflictStatus: z.literal('PRESERVED_FOR_REVIEW'),
  localCacheAction: z.literal('PURGE_TASK_CACHE')
});
export type OfflineConflictDetails = z.infer<typeof OfflineConflictDetailsSchema>;

export const PHASE7_RESOURCE_CATEGORIES = [
  {
    id: '88888888-8888-4888-8888-888888888101',
    code: 'RESCUE_BOAT',
    kind: 'REUSABLE_ASSET' as const,
    resourceType: 'BOAT' as const,
    labelEn: 'Flood Rescue Boat'
  },
  {
    id: '88888888-8888-4888-8888-888888888102',
    code: 'RESCUE_VEHICLE',
    kind: 'REUSABLE_ASSET' as const,
    resourceType: 'VEHICLE' as const,
    labelEn: 'Emergency Response Vehicle'
  },
  {
    id: '88888888-8888-4888-8888-888888888103',
    code: 'RESPONSE_TEAM_UNIT',
    kind: 'REUSABLE_ASSET' as const,
    resourceType: 'TEAM' as const,
    labelEn: 'Field Response Team Unit'
  },
  {
    id: '88888888-8888-4888-8888-888888888104',
    code: 'DEWATERING_PUMP_GEN',
    kind: 'REUSABLE_ASSET' as const,
    resourceType: 'EQUIPMENT' as const,
    labelEn: 'Dewatering Pump & Generator'
  },
  {
    id: '88888888-8888-4888-8888-888888888201',
    code: 'DRINKING_WATER_PACK',
    kind: 'CONSUMABLE_SUPPLY' as const,
    labelEn: 'Safe Drinking Water Packs'
  },
  {
    id: '88888888-8888-4888-8888-888888888202',
    code: 'FOOD_RATION_KIT',
    kind: 'CONSUMABLE_SUPPLY' as const,
    labelEn: 'Dry Food & Infant Ration Kit'
  },
  {
    id: '88888888-8888-4888-8888-888888888203',
    code: 'MEDICAL_FIRST_AID_KIT',
    kind: 'CONSUMABLE_SUPPLY' as const,
    labelEn: 'First Aid & ORS Medical Pack'
  },
  {
    id: '88888888-8888-4888-8888-888888888204',
    code: 'SANITATION_HYGIENE_KIT',
    kind: 'CONSUMABLE_SUPPLY' as const,
    labelEn: 'Household Sanitation & Hygiene Kit'
  }
] as const;

export const DispatchEligibleStaffItemSchema = z.object({
  userId: z.string().uuid(),
  fullName: z.string().min(1),
  role: z.enum(['FIELD_RESPONDER', 'VOLUNTEER']),
  verificationStatus: z.string().nullable(),
  availabilityStatus: z.string().nullable(),
  regionIds: z.array(z.string().uuid())
});
export type DispatchEligibleStaffItem = z.infer<typeof DispatchEligibleStaffItemSchema>;
