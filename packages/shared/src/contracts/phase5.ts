import { z } from 'zod';
import { SUPPORTED_LOCALES } from '../i18n/types.js';

export const ALERT_SOURCE_TYPES = ['COORDINATOR', 'SIMULATED', 'EXTERNAL_FEED'] as const;
export const AlertSourceTypeSchema = z.enum(ALERT_SOURCE_TYPES);
export type AlertSourceType = z.infer<typeof AlertSourceTypeSchema>;

export const ALERT_HAZARD_CATEGORIES = [
  'FLOOD',
  'CYCLONE',
  'STORM_SURGE',
  'HEAVY_RAIN',
  'OTHER'
] as const;
export const AlertHazardCategorySchema = z.enum(ALERT_HAZARD_CATEGORIES);
export type AlertHazardCategory = z.infer<typeof AlertHazardCategorySchema>;

export const ALERT_SEVERITIES = ['ADVISORY', 'WATCH', 'WARNING', 'EMERGENCY'] as const;
export const AlertSeveritySchema = z.enum(ALERT_SEVERITIES);
export type AlertSeverity = z.infer<typeof AlertSeveritySchema>;

export const ALERT_STATUSES = [
  'DRAFT',
  'VALIDATION',
  'REVIEW',
  'AUTHORIZED',
  'PUBLISHED',
  'EXPIRED',
  'WITHDRAWN',
  'SUPERSEDED'
] as const;
export const AlertStatusSchema = z.enum(ALERT_STATUSES);
export type AlertStatus = z.infer<typeof AlertStatusSchema>;

export const ALERT_TRANSLATION_TIERS = [
  'REVIEWED_SIMPLIFIED',
  'TRANSLATED',
  'AI_ASSISTED'
] as const;
export const AlertTranslationTierSchema = z.enum(ALERT_TRANSLATION_TIERS);
export type AlertTranslationTier = z.infer<typeof AlertTranslationTierSchema>;

export const ALERT_TRANSLATION_PROVENANCES = [
  'HUMAN_AUTHORED',
  'HUMAN_TRANSLATED',
  'BHASHINI_MT',
  'GEMINI_AI'
] as const;
export const AlertTranslationProvenanceSchema = z.enum(ALERT_TRANSLATION_PROVENANCES);
export type AlertTranslationProvenance = z.infer<typeof AlertTranslationProvenanceSchema>;

export const PublicAlertTranslationItemSchema = z.object({
  id: z.string().uuid(),
  languageCode: z.enum(SUPPORTED_LOCALES),
  contentTier: z.enum(['REVIEWED_SIMPLIFIED', 'TRANSLATED']),
  provenance: z.enum(['HUMAN_AUTHORED', 'HUMAN_TRANSLATED']),
  isReviewed: z.literal(true),
  contentVersion: z.number().int().min(1),
  translatedTitle: z.string().min(1),
  translatedBody: z.string().min(1),
  safetyInstructions: z.string().min(1)
});
export type PublicAlertTranslationItem = z.infer<typeof PublicAlertTranslationItemSchema>;

export const StaffAlertTranslationItemSchema = z.object({
  id: z.string().uuid(),
  languageCode: z.enum(SUPPORTED_LOCALES),
  contentTier: AlertTranslationTierSchema,
  provenance: AlertTranslationProvenanceSchema,
  isReviewed: z.boolean(),
  reviewerUserId: z.string().uuid().nullable().optional(),
  contentVersion: z.number().int().min(1),
  translatedTitle: z.string().min(1),
  translatedBody: z.string().min(1),
  safetyInstructions: z.string().min(1)
});
export type StaffAlertTranslationItem = z.infer<typeof StaffAlertTranslationItemSchema>;

export const AlertCreateRequestSchema = z.object({
  regionId: z.string().uuid(),
  districtIds: z.array(z.string().uuid()).max(100).optional(),
  hazardCategory: AlertHazardCategorySchema,
  severity: AlertSeveritySchema,
  officialTitle: z.string().trim().min(5).max(200),
  officialBody: z.string().trim().min(10).max(5000),
  sourceLanguage: z.enum(SUPPORTED_LOCALES),
  isSimulated: z.boolean(),
  expiresAt: z.string().datetime().optional()
});
export type AlertCreateRequest = z.infer<typeof AlertCreateRequestSchema>;

export const AlertPatchRequestSchema = z.object({
  version: z.number().int().min(1),
  severity: AlertSeveritySchema.optional(),
  officialTitle: z.string().trim().min(5).max(200).optional(),
  officialBody: z.string().trim().min(10).max(5000).optional(),
  expiresAt: z.string().datetime().optional()
});
export type AlertPatchRequest = z.infer<typeof AlertPatchRequestSchema>;

export const AlertTransitionRequestSchema = z.object({
  version: z.number().int().min(1),
  reason: z.string().trim().max(500).optional()
});
export type AlertTransitionRequest = z.infer<typeof AlertTransitionRequestSchema>;

export const AlertSupersedeRequestSchema = z.object({
  version: z.number().int().min(1),
  severity: AlertSeveritySchema,
  officialTitle: z.string().trim().min(5).max(200),
  officialBody: z.string().trim().min(10).max(5000),
  sourceLanguage: z.enum(SUPPORTED_LOCALES),
  expiresAt: z.string().datetime().optional()
});
export type AlertSupersedeRequest = z.infer<typeof AlertSupersedeRequestSchema>;

export const AlertTranslationCreateRequestSchema = z.object({
  languageCode: z.enum(SUPPORTED_LOCALES),
  contentTier: z.enum(['REVIEWED_SIMPLIFIED', 'TRANSLATED']),
  translatedTitle: z.string().trim().min(3).max(200),
  translatedBody: z.string().trim().min(5).max(5000),
  safetyInstructions: z.string().trim().min(5).max(3000)
});
export type AlertTranslationCreateRequest = z.infer<typeof AlertTranslationCreateRequestSchema>;

export const PublicAlertSummarySchema = z.object({
  id: z.string().uuid(),
  regionId: z.string().uuid(),
  hazardCategory: AlertHazardCategorySchema,
  severity: AlertSeveritySchema,
  status: z.literal('PUBLISHED'),
  isSimulated: z.literal(false),
  officialTitle: z.string().min(1),
  officialBody: z.string().min(1),
  sourceLanguage: z.enum(SUPPORTED_LOCALES),
  issuedAt: z.string().datetime(),
  expiresAt: z.string().datetime().nullable().optional(),
  translations: z.array(PublicAlertTranslationItemSchema)
});
export type PublicAlertSummary = z.infer<typeof PublicAlertSummarySchema>;

export const StaffAlertDetailSchema = z.object({
  id: z.string().uuid(),
  regionId: z.string().uuid(),
  sourceType: AlertSourceTypeSchema,
  hazardCategory: AlertHazardCategorySchema,
  severity: AlertSeveritySchema,
  status: AlertStatusSchema,
  isSimulated: z.boolean(),
  officialTitle: z.string().min(1),
  officialBody: z.string().min(1),
  sourceLanguage: z.enum(SUPPORTED_LOCALES),
  authorUserId: z.string().uuid(),
  validatorUserId: z.string().uuid().nullable().optional(),
  reviewerUserId: z.string().uuid().nullable().optional(),
  authorizerUserId: z.string().uuid().nullable().optional(),
  publisherUserId: z.string().uuid().nullable().optional(),
  validatedAt: z.string().datetime().nullable().optional(),
  reviewedAt: z.string().datetime().nullable().optional(),
  authorizedAt: z.string().datetime().nullable().optional(),
  issuedAt: z.string().datetime().nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  version: z.number().int().min(1),
  translations: z.array(StaffAlertTranslationItemSchema)
});
export type StaffAlertDetail = z.infer<typeof StaffAlertDetailSchema>;

export const NotificationRedactedPayloadSchema = z.object({
  entityType: z.enum(['ALERT', 'DISTRESS_REQUEST', 'INCIDENT', 'ASSIGNMENT', 'VOLUNTEER']).optional(),
  entityId: z.string().uuid().optional(),
  newStatus: z.string().optional(),
  summaryText: z.string().min(1).max(300)
});
export type NotificationRedactedPayload = z.infer<typeof NotificationRedactedPayloadSchema>;

export const SseEventItemSchema = z.object({
  eventSeq: z.number().int().min(1),
  eventType: z.string().min(1),
  regionId: z.string().uuid(),
  isSimulated: z.boolean(),
  payload: NotificationRedactedPayloadSchema,
  createdAt: z.string().datetime()
});
export type SseEventItem = z.infer<typeof SseEventItemSchema>;

export const SsePollResponseSchema = z.object({
  events: z.array(SseEventItemSchema),
  latestEventSeq: z.number().int().min(0),
  resyncRequired: z.boolean()
});
export type SsePollResponse = z.infer<typeof SsePollResponseSchema>;
