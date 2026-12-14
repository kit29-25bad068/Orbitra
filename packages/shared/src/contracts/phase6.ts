import { z } from 'zod';
import { ALERT_HAZARD_CATEGORIES, AlertHazardCategorySchema } from './phase5.js';
import { GeoPointSchema } from './phase4.js';
import {
  DistressInputModeSchema,
  DistressLocationSourceSchema
} from './citizenProfile.js';

export const DISTRESS_REQUEST_CATEGORIES = [
  'EVACUATION',
  'MEDICAL',
  'DRINKING_WATER',
  'FOOD_SUPPLIES',
  'INFANT_CARE',
  'ELDERLY_ASSISTANCE',
  'MOBILITY_ASSISTANCE',
  'OTHER'
] as const;
export const DistressRequestCategorySchema = z.enum(DISTRESS_REQUEST_CATEGORIES);
export type DistressRequestCategory = z.infer<typeof DistressRequestCategorySchema>;

export const DISTRESS_REQUEST_STATUSES = [
  'RECEIVED',
  'UNDER_REVIEW',
  'ASSIGNED',
  'IN_PROGRESS',
  'COMPLETED',
  'CLOSED',
  'DUPLICATE_CLOSED'
] as const;
export const DistressRequestStatusSchema = z.enum(DISTRESS_REQUEST_STATUSES);
export type DistressRequestStatus = z.infer<typeof DistressRequestStatusSchema>;

export const DISTRESS_URGENCY_LEVELS = ['LOW', 'MODERATE', 'HIGH', 'CRITICAL'] as const;
export const DistressUrgencyLevelSchema = z.enum(DISTRESS_URGENCY_LEVELS);
export type DistressUrgencyLevel = z.infer<typeof DistressUrgencyLevelSchema>;

export const DISTRESS_UPDATE_ACTOR_TYPES = ['GUEST_TOKEN', 'COORDINATOR', 'SYSTEM_WORKER'] as const;
export const DistressUpdateActorTypeSchema = z.enum(DISTRESS_UPDATE_ACTOR_TYPES);
export type DistressUpdateActorType = z.infer<typeof DistressUpdateActorTypeSchema>;

export const ASSIGNMENT_STATUS_SUMMARIES = [
  'UNASSIGNED',
  'ASSIGNED',
  'ACCEPTED',
  'IN_PROGRESS',
  'COMPLETED'
] as const;
export const AssignmentStatusSummarySchema = z.enum(ASSIGNMENT_STATUS_SUMMARIES);
export type AssignmentStatusSummary = z.infer<typeof AssignmentStatusSummarySchema>;

export const INCIDENT_HAZARD_CATEGORIES = ALERT_HAZARD_CATEGORIES;
export const IncidentHazardCategorySchema = AlertHazardCategorySchema;
export type IncidentHazardCategory = z.infer<typeof IncidentHazardCategorySchema>;

export const INCIDENT_STATUSES = [
  'OPEN',
  'VERIFIED',
  'IN_PROGRESS',
  'RESOLVED',
  'CLOSED',
  'INVALID',
  'DUPLICATE_CLOSED'
] as const;
export const IncidentStatusSchema = z.enum(INCIDENT_STATUSES);
export type IncidentStatus = z.infer<typeof IncidentStatusSchema>;

/**
 * Authoritative Phase 6 incident lifecycle state machine (04_RELATIVE_APPEND_AND_INCIDENT_DESIGN.md §2.3).
 */
export const ALLOWED_INCIDENT_STATUS_TRANSITIONS: Record<IncidentStatus, readonly IncidentStatus[]> = {
  OPEN: ['VERIFIED', 'INVALID', 'DUPLICATE_CLOSED'],
  VERIFIED: ['IN_PROGRESS', 'RESOLVED', 'INVALID', 'DUPLICATE_CLOSED'],
  IN_PROGRESS: ['RESOLVED', 'CLOSED', 'DUPLICATE_CLOSED'],
  RESOLVED: ['CLOSED', 'IN_PROGRESS'],
  CLOSED: [],
  INVALID: [],
  DUPLICATE_CLOSED: []
};

export function getPermittedIncidentTransitions(status: IncidentStatus): readonly IncidentStatus[] {
  return ALLOWED_INCIDENT_STATUS_TRANSITIONS[status];
}

export const PRIORITY_BANDS = ['P1_CRITICAL', 'P2_HIGH', 'P3_MEDIUM', 'P4_LOW'] as const;
export const PriorityBandSchema = z.enum(PRIORITY_BANDS);
export type PriorityBand = z.infer<typeof PriorityBandSchema>;

export const INCIDENT_REQUEST_LINK_STATUSES = ['ACTIVE', 'UNLINKED'] as const;
export const IncidentRequestLinkStatusSchema = z.enum(INCIDENT_REQUEST_LINK_STATUSES);
export type IncidentRequestLinkStatus = z.infer<typeof IncidentRequestLinkStatusSchema>;

export const INCIDENT_RELATIONSHIP_TYPES = ['POTENTIAL_DUPLICATE', 'RELATED_CLUSTER'] as const;
export const IncidentRelationshipTypeSchema = z.enum(INCIDENT_RELATIONSHIP_TYPES);
export type IncidentRelationshipType = z.infer<typeof IncidentRelationshipTypeSchema>;

export const SUGGESTION_REVIEW_STATUSES = ['PENDING', 'CONFIRMED', 'DISMISSED'] as const;
export const SuggestionReviewStatusSchema = z.enum(SUGGESTION_REVIEW_STATUSES);
export type SuggestionReviewStatus = z.infer<typeof SuggestionReviewStatusSchema>;

const CATEGORY_URGENCY_WEIGHTS: Record<DistressRequestCategory, number> = {
  EVACUATION: 35,
  MEDICAL: 32,
  DRINKING_WATER: 24,
  FOOD_SUPPLIES: 20,
  INFANT_CARE: 26,
  ELDERLY_ASSISTANCE: 25,
  MOBILITY_ASSISTANCE: 25,
  OTHER: 12
};

const URGENCY_SCORES: Record<DistressUrgencyLevel, number> = {
  LOW: 10,
  MODERATE: 22,
  HIGH: 34,
  CRITICAL: 46
};

/**
 * Deterministic suggested-priority calculation (`0..100`) without any AI/black-box model (DEC-13).
 */
export function computeSuggestedDistressPriority(input: {
  categoryCode: DistressRequestCategory;
  urgencyLevel: DistressUrgencyLevel;
  affectedCount: number;
  waterDepthCm?: number | null | undefined;
  hasMedicalNeed?: boolean | undefined;
  hasInfant?: boolean | undefined;
  hasElderly?: boolean | undefined;
  hasMobilityNeed?: boolean | undefined;
}): number {
  let score = CATEGORY_URGENCY_WEIGHTS[input.categoryCode] + URGENCY_SCORES[input.urgencyLevel];
  if (input.affectedCount >= 10) score += 8;
  else if (input.affectedCount >= 4) score += 4;
  if (typeof input.waterDepthCm === 'number' && input.waterDepthCm >= 100) score += 10;
  else if (typeof input.waterDepthCm === 'number' && input.waterDepthCm >= 40) score += 5;
  if (input.hasMedicalNeed) score += 6;
  if (input.hasInfant) score += 5;
  if (input.hasElderly) score += 5;
  if (input.hasMobilityNeed) score += 5;
  return Math.max(0, Math.min(100, Math.round(score)));
}

export function scoreToPriorityBand(score: number): PriorityBand {
  if (score >= 80) return 'P1_CRITICAL';
  if (score >= 60) return 'P2_HIGH';
  if (score >= 35) return 'P3_MEDIUM';
  return 'P4_LOW';
}

const DistressIntakeBaseFields = {
  clientSubmissionId: z.string().uuid(),
  regionId: z.string().uuid(),
  districtId: z.string().uuid(),
  localityId: z.string().uuid().nullable().optional(),
  categoryCode: DistressRequestCategorySchema,
  affectedCount: z.number().int().min(1).max(500),
  waterDepthCm: z.number().int().min(0).max(2000).nullable().optional(),
  hasMedicalNeed: z.boolean().default(false),
  hasInfant: z.boolean().default(false),
  hasElderly: z.boolean().default(false),
  hasMobilityNeed: z.boolean().default(false),
  urgencyLevel: DistressUrgencyLevelSchema,
  addressText: z.string().trim().min(3).max(500).nullable().optional(),
  landmarkText: z.string().trim().min(2).max(255).nullable().optional(),
  location: GeoPointSchema.nullable().optional(),
  contactPhone: z.string().trim().min(5).max(20).nullable().optional(),
  contactName: z.string().trim().min(1).max(120).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  locationSource: DistressLocationSourceSchema.default('MANUAL'),
  gpsCapturedAt: z.string().datetime().nullable().optional(),
  inputMode: DistressInputModeSchema.default('GUIDED_FORM'),
  savedLocationId: z.string().uuid().nullable().optional(),
  includeProfileHouseholdContext: z.boolean().default(false)
};

function enforceUsableLocation<T extends { addressText?: string | null | undefined; landmarkText?: string | null | undefined; location?: unknown | null | undefined }>(
  val: T,
  ctx: z.RefinementCtx
): void {
  const hasAddress = typeof val.addressText === 'string' && val.addressText.trim().length >= 3;
  const hasLandmark = typeof val.landmarkText === 'string' && val.landmarkText.trim().length >= 2;
  const hasPoint = val.location !== null && val.location !== undefined;
  if (!hasAddress && !hasLandmark && !hasPoint) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Provide at least one usable location: addressText, landmarkText, or GPS location.'
    });
  }
}

export const PublicDistressCreateRequestSchema = z
  .object({
    ...DistressIntakeBaseFields,
    isSimulated: z.literal(false).default(false)
  })
  .superRefine(enforceUsableLocation);
export type PublicDistressCreateRequest = z.infer<typeof PublicDistressCreateRequestSchema>;
export type PublicDistressCreateRequestInput = z.input<typeof PublicDistressCreateRequestSchema>;

export const SimulatedDistressCreateRequestSchema = z
  .object({
    ...DistressIntakeBaseFields,
    isSimulated: z.literal(true)
  })
  .superRefine(enforceUsableLocation);
export type SimulatedDistressCreateRequest = z.infer<typeof SimulatedDistressCreateRequestSchema>;

export const DistressCreateResponseSchema = z.object({
  requestId: z.string().uuid(),
  referenceCode: z.string().min(1),
  trackingSecret: z.string().min(1),
  status: DistressRequestStatusSchema,
  isSimulated: z.boolean(),
  serverReceivedAt: z.string().datetime(),
  expiresAt: z.string().datetime()
});
export type DistressCreateResponse = z.infer<typeof DistressCreateResponseSchema>;

export const DistressCreateReplayUnsealedResponseSchema = z.object({
  requestId: z.string().uuid(),
  referenceCode: z.string().min(1),
  status: DistressRequestStatusSchema,
  secretReplayUnavailable: z.literal(true)
});
export type DistressCreateReplayUnsealedResponse = z.infer<
  typeof DistressCreateReplayUnsealedResponseSchema
>;

export const DistressTrackRequestSchema = z.object({
  referenceCode: z.string().trim().min(6).max(32),
  trackingSecret: z.string().min(16).max(128)
});
export type DistressTrackRequest = z.infer<typeof DistressTrackRequestSchema>;

export const DistressTrackAppendHistoryItemSchema = z.object({
  sequenceNo: z.number().int().min(1),
  actorType: DistressUpdateActorTypeSchema,
  updateNote: z.string().nullable(),
  affectedCountDelta: z.number().int(),
  resultingEffectiveCount: z.number().int().min(1),
  createdAt: z.string().datetime()
});
export type DistressTrackAppendHistoryItem = z.infer<typeof DistressTrackAppendHistoryItemSchema>;

export const DistressTrackRedactedResponseSchema = z.object({
  requestId: z.string().uuid(),
  referenceCode: z.string().min(1),
  status: DistressRequestStatusSchema,
  isSimulated: z.boolean(),
  categoryCode: DistressRequestCategorySchema,
  effectiveUrgencyLevel: DistressUrgencyLevelSchema,
  effectiveAffectedCount: z.number().int().min(1),
  effectiveWaterDepthCm: z.number().int().min(0).max(2000).nullable(),
  regionName: z.string().min(1),
  districtName: z.string().min(1),
  locationSummary: z.string().min(1),
  assignmentStatusSummary: AssignmentStatusSummarySchema,
  appendHistory: z.array(DistressTrackAppendHistoryItemSchema),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});
export type DistressTrackRedactedResponse = z.infer<typeof DistressTrackRedactedResponseSchema>;

export const GuestDistressAppendBodySchema = z.object({
  actorMode: z.literal('GUEST'),
  clientUpdateId: z.string().uuid(),
  referenceCode: z.string().trim().min(6).max(32),
  updateNote: z.string().trim().min(2).max(1000),
  affectedCountDelta: z.number().int().min(-50).max(50).default(0),
  updatedWaterDepthCm: z.number().int().min(0).max(2000).optional(),
  updatedUrgency: DistressUrgencyLevelSchema.optional()
});
export type GuestDistressAppendBody = z.infer<typeof GuestDistressAppendBodySchema>;

export const CoordinatorDistressAppendBodySchema = z.object({
  actorMode: z.literal('COORDINATOR'),
  clientUpdateId: z.string().uuid(),
  updateNote: z.string().trim().min(2).max(1000),
  affectedCountDelta: z.number().int().min(-50).max(50).default(0),
  updatedWaterDepthCm: z.number().int().min(0).max(2000).optional(),
  updatedUrgency: DistressUrgencyLevelSchema.optional()
});
export type CoordinatorDistressAppendBody = z.infer<typeof CoordinatorDistressAppendBodySchema>;

export const DistressAppendRequestSchema = z.discriminatedUnion('actorMode', [
  GuestDistressAppendBodySchema,
  CoordinatorDistressAppendBodySchema
]);
export type DistressAppendRequest = z.infer<typeof DistressAppendRequestSchema>;

export const DistressAppendResponseSchema = z.object({
  updateId: z.string().uuid(),
  distressRequestId: z.string().uuid(),
  sequenceNo: z.number().int().min(1),
  effectiveAffectedCount: z.number().int().min(1),
  effectiveWaterDepthCm: z.number().int().min(0).max(2000).nullable(),
  effectiveUrgencyLevel: DistressUrgencyLevelSchema,
  createdAt: z.string().datetime()
});
export type DistressAppendResponse = z.infer<typeof DistressAppendResponseSchema>;

export const CoordinatorDistressDetailSchema = z.object({
  id: z.string().uuid(),
  referenceCode: z.string().min(1),
  regionId: z.string().uuid(),
  districtId: z.string().uuid(),
  localityId: z.string().uuid().nullable(),
  isSimulated: z.boolean(),
  categoryCode: DistressRequestCategorySchema,
  status: DistressRequestStatusSchema,
  affectedCount: z.number().int().min(1),
  effectiveAffectedCount: z.number().int().min(1),
  waterDepthCm: z.number().int().nullable(),
  effectiveWaterDepthCm: z.number().int().nullable(),
  urgencyLevel: DistressUrgencyLevelSchema,
  effectiveUrgencyLevel: DistressUrgencyLevelSchema,
  addressText: z.string().nullable(),
  landmarkText: z.string().nullable(),
  location: GeoPointSchema.nullable(),
  contactPhone: z.string().nullable(),
  contactName: z.string().nullable(),
  notes: z.string().nullable(),
  suggestedPriorityScore: z.number().int().min(0).max(100),
  retentionAnchorAt: z.string().datetime().nullable(),
  anonymizedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  activeIncidentId: z.string().uuid().nullable().optional(),
  appendCount: z.number().int().min(0).optional(),
  appendHistory: z.array(DistressTrackAppendHistoryItemSchema).optional()
});
export type CoordinatorDistressDetail = z.infer<typeof CoordinatorDistressDetailSchema>;

export const RevokeTokenRequestSchema = z.object({
  reissue: z.boolean(),
  reason: z.string().trim().min(1).max(300).optional()
});
export type RevokeTokenRequest = z.infer<typeof RevokeTokenRequestSchema>;

export const RevokeTokenResponseSchema = z.object({
  revoked: z.boolean(),
  reissued: z.boolean(),
  newTrackingSecret: z.string().nullable(),
  expiresAt: z.string().datetime().nullable()
});
export type RevokeTokenResponse = z.infer<typeof RevokeTokenResponseSchema>;

export const IncidentCreateRequestSchema = z.object({
  regionId: z.string().uuid(),
  districtId: z.string().uuid(),
  title: z.string().trim().min(4).max(200),
  hazardCategory: IncidentHazardCategorySchema,
  isSimulated: z.boolean(),
  distressRequestIds: z.array(z.string().uuid()).min(1).max(100)
});
export type IncidentCreateRequest = z.infer<typeof IncidentCreateRequestSchema>;

export const IncidentSummarySchema = z.object({
  id: z.string().uuid(),
  incidentCode: z.string().min(1),
  regionId: z.string().uuid(),
  districtId: z.string().uuid(),
  isSimulated: z.boolean(),
  title: z.string().min(1),
  hazardCategory: IncidentHazardCategorySchema,
  status: IncidentStatusSchema,
  suggestedPriorityScore: z.number().int().min(0).max(100),
  effectivePriorityScore: z.number().int().min(0).max(100),
  priorityBand: PriorityBandSchema,
  resolvedAt: z.string().datetime().nullable(),
  closedAt: z.string().datetime().nullable(),
  version: z.number().int().min(1),
  linkedRequestCount: z.number().int().min(0).optional()
});
export type IncidentSummary = z.infer<typeof IncidentSummarySchema>;

/**
 * AUD-FIN-01: Minimal non-read-channel acknowledgement returned when a caller without `simulation:read`
 * mutates a simulated incident (`POST /incidents`, `PATCH /incidents/{id}/status`, `POST /incidents/{id}/verify`).
 */
export const IncidentMutationAckSchema = z
  .object({
    id: z.string().uuid(),
    status: IncidentStatusSchema,
    version: z.number().int().min(1)
  })
  .strict();
export type IncidentMutationAck = z.infer<typeof IncidentMutationAckSchema>;

export const IncidentStatusPatchRequestSchema = z.object({
  status: IncidentStatusSchema,
  version: z.number().int().min(1),
  reasonCode: z.string().trim().min(1).max(60).optional()
});
export type IncidentStatusPatchRequest = z.infer<typeof IncidentStatusPatchRequestSchema>;

export const IncidentVerifyRequestSchema = z.object({
  verificationMethod: z.string().trim().min(2).max(60),
  notes: z.string().trim().max(500).optional()
});
export type IncidentVerifyRequest = z.infer<typeof IncidentVerifyRequestSchema>;

export const IncidentLinkRequestSchema = z.object({
  distressRequestId: z.string().uuid()
});
export type IncidentLinkRequest = z.infer<typeof IncidentLinkRequestSchema>;

export const IncidentUnlinkRequestSchema = z.object({
  reason: z.string().trim().min(5).max(500)
});
export type IncidentUnlinkRequest = z.infer<typeof IncidentUnlinkRequestSchema>;

export const DuplicateSuggestionItemSchema = z.object({
  relatedIncidentId: z.string().uuid(),
  relationshipType: IncidentRelationshipTypeSchema,
  similarityScore: z.number().min(0).max(1),
  suggestionStatus: SuggestionReviewStatusSchema,
  relatedIncidentCode: z.string().optional(),
  relatedIncidentTitle: z.string().optional()
});
export type DuplicateSuggestionItem = z.infer<typeof DuplicateSuggestionItemSchema>;

export interface RequestCategoryCatalogItem {
  code: DistressRequestCategory;
  nameTranslations: Record<string, string>;
  defaultUrgencyWeight: number;
  sortOrder: number;
}

export const CitizenHistoryItemSchema = z.object({
  requestId: z.string().uuid(),
  referenceCode: z.string().min(1),
  status: z.string().min(1),
  categoryCode: DistressRequestCategorySchema,
  urgencyLevel: DistressUrgencyLevelSchema,
  affectedCount: z.number().int().min(1),
  locationSource: DistressLocationSourceSchema,
  inputMode: DistressInputModeSchema,
  districtName: z.string().min(1),
  localityName: z.string().nullable(),
  locationSummary: z.string().min(1),
  gpsCapturedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});
export type CitizenHistoryItem = z.infer<typeof CitizenHistoryItemSchema>;
