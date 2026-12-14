import { z } from 'zod';
import { PrimaryRoleSchema } from '../constants/roles.js';
import { VolunteerVerificationStatusSchema } from './phase3.js';

export const NOTIFICATION_CHANNELS = [
  'IN_APP',
  'WEB_PUSH_DEFERRED',
  'EMAIL_DEFERRED',
  'SMS_DEFERRED'
] as const;
export const NotificationChannelSchema = z.enum(NOTIFICATION_CHANNELS);
export type NotificationChannel = z.infer<typeof NotificationChannelSchema>;

export const NOTIFICATION_DELIVERY_STATUSES = [
  'PENDING',
  'DELIVERED',
  'FAILED',
  'DEFERRED_DISABLED'
] as const;
export const NotificationDeliveryStatusSchema = z.enum(NOTIFICATION_DELIVERY_STATUSES);
export type NotificationDeliveryStatus = z.infer<typeof NotificationDeliveryStatusSchema>;

export const NotificationItemSchema = z.object({
  id: z.string().uuid(),
  eventSeq: z.number().int().min(1),
  regionId: z.string().uuid().nullable(),
  recipientUserId: z.string().uuid().nullable(),
  distressRequestId: z.string().uuid().nullable(),
  alertId: z.string().uuid().nullable(),
  channel: NotificationChannelSchema,
  eventType: z.string().min(1),
  isSimulated: z.boolean(),
  payload: z.record(z.string(), z.unknown()),
  deliveryStatus: NotificationDeliveryStatusSchema.optional(),
  readAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime()
});
export type NotificationItem = z.infer<typeof NotificationItemSchema>;

export const NotificationListResponseSchema = z.object({
  items: z.array(NotificationItemSchema),
  nextCursor: z.string().uuid().nullable()
});
export type NotificationListResponse = z.infer<typeof NotificationListResponseSchema>;

export const NotificationReadResponseSchema = z.object({
  id: z.string().uuid(),
  readAt: z.string().datetime()
});
export type NotificationReadResponse = z.infer<typeof NotificationReadResponseSchema>;

export const NotificationDistressDetailSchema = z.object({
  id: z.string().uuid(),
  referenceCode: z.string().min(1),
  categoryCode: z.string().min(1),
  urgencyLevel: z.string().min(1),
  status: z.string().min(1),
  affectedCount: z.number().int().min(0),
  hasMedicalNeed: z.boolean(),
  hasInfant: z.boolean(),
  hasElderly: z.boolean(),
  hasMobilityNeed: z.boolean(),
  locationSource: z.string().min(1),
  districtName: z.string().nullable(),
  localityName: z.string().nullable(),
  submittedAt: z.string().datetime(),
  anonymized: z.boolean(),
  piiAccessGranted: z.boolean(),
  piiRestrictionReason: z.string().nullable(),
  contactName: z.string().nullable(),
  contactPhone: z.string().nullable(),
  addressText: z.string().nullable(),
  landmarkText: z.string().nullable(),
  notes: z.string().nullable(),
  location: z
    .object({
      lat: z.number(),
      lng: z.number()
    })
    .nullable()
});
export type NotificationDistressDetail = z.infer<typeof NotificationDistressDetailSchema>;

export const NotificationAlertDetailSchema = z.object({
  id: z.string().uuid(),
  hazardCategory: z.string().min(1),
  severity: z.string().min(1),
  status: z.string().min(1),
  officialTitle: z.string().min(1),
  officialBody: z.string().min(1),
  issuedAt: z.string().datetime().nullable()
});
export type NotificationAlertDetail = z.infer<typeof NotificationAlertDetailSchema>;

export const NotificationDetailResponseSchema = z.object({
  notification: NotificationItemSchema,
  distressSummary: NotificationDistressDetailSchema.nullable(),
  alertSummary: NotificationAlertDetailSchema.nullable()
});
export type NotificationDetailResponse = z.infer<typeof NotificationDetailResponseSchema>;

export const RegionalAnalyticsBucketSchema = z.object({
  regionId: z.string().uuid(),
  regionCode: z.string().min(1),
  regionNameEn: z.string().min(1),
  isSimulated: z.boolean(),
  distressTotal: z.number().int().min(0),
  distressOpen: z.number().int().min(0),
  distressClosed: z.number().int().min(0),
  affectedPeopleOpen: z.number().int().min(0),
  incidentsTotal: z.number().int().min(0),
  incidentsActive: z.number().int().min(0),
  incidentsClosed: z.number().int().min(0),
  p1CriticalActive: z.number().int().min(0),
  p2HighActive: z.number().int().min(0),
  resourcesAvailable: z.number().int().min(0),
  resourcesAssigned: z.number().int().min(0),
  assignmentsActive: z.number().int().min(0),
  assignmentsCompleted: z.number().int().min(0),
  preservedConflictsPending: z.number().int().min(0),
  alertsPublished: z.number().int().min(0)
});
export type RegionalAnalyticsBucket = z.infer<typeof RegionalAnalyticsBucketSchema>;

export const AnalyticsTotalsSchema = z.object({
  distressTotal: z.number().int().min(0),
  distressOpen: z.number().int().min(0),
  distressClosed: z.number().int().min(0),
  affectedPeopleOpen: z.number().int().min(0),
  incidentsTotal: z.number().int().min(0),
  incidentsActive: z.number().int().min(0),
  incidentsClosed: z.number().int().min(0),
  p1CriticalActive: z.number().int().min(0),
  p2HighActive: z.number().int().min(0),
  resourcesAvailable: z.number().int().min(0),
  resourcesAssigned: z.number().int().min(0),
  assignmentsActive: z.number().int().min(0),
  assignmentsCompleted: z.number().int().min(0),
  preservedConflictsPending: z.number().int().min(0),
  alertsPublished: z.number().int().min(0)
});
export type AnalyticsTotals = z.infer<typeof AnalyticsTotalsSchema>;

export const AnalyticsOverviewResponseSchema = z.object({
  generatedAt: z.string().datetime(),
  includeSimulated: z.boolean(),
  simulationReadAuthorized: z.boolean(),
  totals: AnalyticsTotalsSchema,
  regions: z.array(RegionalAnalyticsBucketSchema)
});
export type AnalyticsOverviewResponse = z.infer<typeof AnalyticsOverviewResponseSchema>;

export const ACCOUNT_STATUSES = ['ACTIVE', 'SUSPENDED', 'DEACTIVATED'] as const;
export const AccountStatusSchema = z.enum(ACCOUNT_STATUSES);
export type AccountStatus = z.infer<typeof AccountStatusSchema>;

export const AdminUserSummarySchema = z.object({
  id: z.string().uuid(),
  email: z.string().email().nullable(),
  phone: z.string().nullable(),
  fullName: z.string().min(1),
  role: PrimaryRoleSchema,
  accountStatus: AccountStatusSchema,
  volunteerVerificationStatus: VolunteerVerificationStatusSchema.nullable(),
  regionIds: z.array(z.string().uuid()),
  createdAt: z.string().datetime()
});
export type AdminUserSummary = z.infer<typeof AdminUserSummarySchema>;

export const AdminUserCreateRequestSchema = z
  .object({
    email: z.string().trim().email().max(255).optional(),
    phone: z.string().trim().min(6).max(20).optional(),
    fullName: z.string().trim().min(2).max(150),
    password: z.string().min(12).max(128),
    role: PrimaryRoleSchema,
    regionIds: z.array(z.string().uuid()).max(20).default([]),
    employeeCode: z.string().trim().min(2).max(50).optional(),
    agencyName: z.string().trim().min(2).max(120).optional(),
    designation: z.string().trim().min(2).max(100).optional()
  })
  .refine((v) => Boolean(v.email || v.phone), {
    message: 'At least email or phone must be provided.'
  });
export type AdminUserCreateRequest = z.infer<typeof AdminUserCreateRequestSchema>;

// Strictly matches OA-02: creates user cleanly without creating or returning any session
export const AdminUserCreateResponseSchema = z.object({
  user: AdminUserSummarySchema,
  sessionCreated: z.literal(false)
});
export type AdminUserCreateResponse = z.infer<typeof AdminUserCreateResponseSchema>;

export const AdminUserPatchRequestSchema = z
  .object({
    accountStatus: AccountStatusSchema.optional(),
    role: PrimaryRoleSchema.optional(),
    fullName: z.string().trim().min(2).max(150).optional()
  })
  .refine(
    (v) => v.accountStatus !== undefined || v.role !== undefined || v.fullName !== undefined,
    { message: 'At least one updatable field must be provided.' }
  );
export type AdminUserPatchRequest = z.infer<typeof AdminUserPatchRequestSchema>;

export const RegionAssignmentItemSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  regionId: z.string().uuid(),
  districtId: z.string().uuid().nullable(),
  assignedBy: z.string().uuid(),
  assignedAt: z.string().datetime(),
  revokedAt: z.string().datetime().nullable()
});
export type RegionAssignmentItem = z.infer<typeof RegionAssignmentItemSchema>;

export const RegionAssignmentCreateRequestSchema = z.object({
  userId: z.string().uuid(),
  regionId: z.string().uuid(),
  districtId: z.string().uuid().nullable().optional()
});
export type RegionAssignmentCreateRequest = z.infer<typeof RegionAssignmentCreateRequestSchema>;

export const AuditLogItemSchema = z.object({
  id: z.number().int().min(1),
  eventId: z.string().uuid(),
  aggregateType: z.string().min(1),
  aggregateId: z.string().uuid(),
  actorType: z.enum(['CITIZEN_PUBLIC', 'GUEST_TOKEN', 'STAFF_USER', 'SYSTEM_WORKER']),
  actorUserId: z.string().uuid().nullable(),
  actorTokenId: z.string().uuid().nullable(),
  actorRole: z.string().min(1),
  regionId: z.string().uuid().nullable(),
  actionCode: z.string().min(1),
  metadata: z.record(z.string(), z.unknown()),
  correlationId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  recordedAt: z.string().datetime()
});
export type AuditLogItem = z.infer<typeof AuditLogItemSchema>;

export const DlqJobSummarySchema = z.object({
  id: z.string().uuid(),
  jobType: z.string().min(1),
  dedupKey: z.string().nullable(),
  status: z.enum(['QUEUED', 'CLAIMED', 'COMPLETED', 'FAILED', 'DEAD_LETTER']),
  attempts: z.number().int().min(0),
  maxAttempts: z.number().int().min(1),
  runAfter: z.string().datetime(),
  lastErrorRedacted: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});
export type DlqJobSummary = z.infer<typeof DlqJobSummarySchema>;

export const SimulationPurgeDryRunRequestSchema = z.object({
  dryRun: z.literal(true),
  regionId: z.string().uuid().nullable().optional()
});

export const SimulationPurgeExecuteRequestSchema = z.object({
  dryRun: z.literal(false),
  confirmationPhrase: z.literal('PURGE SIMULATED DATA'),
  regionId: z.string().uuid().nullable().optional()
});

export const SimulationPurgeRequestSchema = z.discriminatedUnion('dryRun', [
  SimulationPurgeDryRunRequestSchema,
  SimulationPurgeExecuteRequestSchema
]);
export type SimulationPurgeRequest = z.infer<typeof SimulationPurgeRequestSchema>;

export const SimulationPurgeResponseSchema = z.object({
  dryRun: z.boolean(),
  regionId: z.string().uuid().nullable(),
  deletedCountsByTable: z.record(z.string(), z.number().int().min(0)),
  totalSimulatedRowsAffected: z.number().int().min(0),
  realOperationalRowsAffected: z.literal(0),
  auditEventId: z.string().uuid().nullable()
});
export type SimulationPurgeResponse = z.infer<typeof SimulationPurgeResponseSchema>;

export const SystemConfigResponseSchema = z.object({
  aiEnabled: z.literal(false),
  smsEnabled: z.literal(false),
  externalAlertAutoPublish: z.literal(false),
  shelterStaleHours: z.number().int().min(1).max(72),
  piiRetentionDays: z.number().int().min(30).max(3650),
  guestTokenTtlDays: z.number().int().min(7).max(365),
  maintenanceBanner: z.string().max(300).nullable(),
  updatedAt: z.string().datetime()
});
export type SystemConfigResponse = z.infer<typeof SystemConfigResponseSchema>;

export const SystemConfigPatchRequestSchema = z
  .object({
    shelterStaleHours: z.number().int().min(1).max(72).optional(),
    piiRetentionDays: z.number().int().min(30).max(3650).optional(),
    guestTokenTtlDays: z.number().int().min(7).max(365).optional(),
    maintenanceBanner: z.string().trim().max(300).nullable().optional()
  })
  .strict()
  .refine(
    (v) =>
      v.shelterStaleHours !== undefined ||
      v.piiRetentionDays !== undefined ||
      v.guestTokenTtlDays !== undefined ||
      v.maintenanceBanner !== undefined,
    { message: 'At least one configurable field must be provided.' }
  );
export type SystemConfigPatchRequest = z.infer<typeof SystemConfigPatchRequestSchema>;

export function redactOperationalErrorMessage(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return raw
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[REDACTED_DB_URI]')
    .replace(/(?:Bearer|Token|Secret|Password)[=:\s]+\S+/gi, '[REDACTED_SECRET]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[REDACTED_EMAIL]')
    .replace(/\+?\d[\d\s-]{7,}\d/g, '[REDACTED_PHONE]')
    .slice(0, 300);
}
