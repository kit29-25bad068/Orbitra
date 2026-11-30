import { z } from 'zod';
import { SUPPORTED_LOCALES } from '../i18n/types.js';

export const PREPAREDNESS_HAZARD_TYPES = ['FLOOD', 'CYCLONE', 'GENERAL'] as const;
export const PreparednessHazardTypeSchema = z.enum(PREPAREDNESS_HAZARD_TYPES);
export type PreparednessHazardType = z.infer<typeof PreparednessHazardTypeSchema>;

export const SHELTER_OPERATIONAL_STATUSES = [
  'OPEN',
  'FULL',
  'CLOSED',
  'AT_RISK',
  'UNVERIFIED'
] as const;
export const ShelterOperationalStatusSchema = z.enum(SHELTER_OPERATIONAL_STATUSES);
export type ShelterOperationalStatus = z.infer<typeof ShelterOperationalStatusSchema>;

export const DEFAULT_SHELTER_STALE_HOURS = 6;

export function computeShelterIsStale(
  lastVerifiedAtIso: string | null,
  staleHours: number = DEFAULT_SHELTER_STALE_HOURS,
  nowMs: number = Date.now()
): boolean {
  if (!lastVerifiedAtIso) return true;
  const parsedMs = Date.parse(lastVerifiedAtIso);
  if (Number.isNaN(parsedMs)) return true;
  return nowMs - parsedMs > staleHours * 60 * 60 * 1000;
}

export const GeoPointSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyMeters: z.number().min(0).optional()
});
export type GeoPoint = z.infer<typeof GeoPointSchema>;

export const ChecklistItemSchema = z.object({
  id: z.string().uuid(),
  sortOrder: z.number().int().min(0),
  itemTranslations: z.record(z.string(), z.string()),
  isCritical: z.boolean()
});
export type ChecklistItem = z.infer<typeof ChecklistItemSchema>;

export const PreparednessGuideItemSchema = z.object({
  id: z.string().uuid(),
  slug: z.string().min(1),
  hazardType: PreparednessHazardTypeSchema,
  titleTranslations: z.record(z.string(), z.string()),
  bodyTranslations: z.record(z.string(), z.string()),
  contentVersion: z.number().int().min(1),
  isReviewed: z.literal(true),
  checklistItems: z.array(ChecklistItemSchema)
});
export type PreparednessGuideItem = z.infer<typeof PreparednessGuideItemSchema>;

const NonEmptyTranslationsSchema = z
  .record(z.string(), z.string().min(1).max(10000))
  .refine((rec) => Object.keys(rec).length >= 1, {
    message: 'At least one translation entry is required.'
  });

export const PreparednessGuideCreateRequestSchema = z
  .object({
    slug: z.string().trim().min(3).max(80),
    hazardType: PreparednessHazardTypeSchema,
    titleTranslations: z
      .record(z.string(), z.string().min(1).max(300))
      .refine((rec) => Object.keys(rec).length >= 1, {
        message: 'At least one title translation is required.'
      }),
    bodyTranslations: NonEmptyTranslationsSchema,
    checklistItems: z
      .array(
        z.object({
          sortOrder: z.number().int().min(0),
          itemTranslations: z
            .record(z.string(), z.string().min(1).max(500))
            .refine((rec) => Object.keys(rec).length >= 1, {
              message: 'At least one checklist item translation is required.'
            }),
          isCritical: z.boolean()
        })
      )
      .max(50)
  })
  .superRefine((val, ctx) => {
    const seen = new Set<number>();
    for (const item of val.checklistItems) {
      if (seen.has(item.sortOrder)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['checklistItems'],
          message: `Duplicate checklist sortOrder ${item.sortOrder}.`
        });
      }
      seen.add(item.sortOrder);
    }
  });
export type PreparednessGuideCreateRequest = z.infer<typeof PreparednessGuideCreateRequestSchema>;

export const EmergencyContactItemSchema = z.object({
  id: z.string().uuid(),
  regionId: z.string().uuid().nullable().optional(),
  districtId: z.string().uuid().nullable().optional(),
  serviceNameTranslations: z.record(z.string(), z.string()),
  phoneNumber: z.string().min(1).max(30),
  isTollFree: z.boolean()
});
export type EmergencyContactItem = z.infer<typeof EmergencyContactItemSchema>;

export const PublicAudioClipItemSchema = z.object({
  id: z.string().uuid(),
  targetType: z.enum(['PREPAREDNESS_GUIDE', 'ALERT']),
  preparednessGuideId: z.string().uuid().nullable().optional(),
  alertId: z.string().uuid().nullable().optional(),
  isSimulated: z.literal(false),
  languageCode: z.enum(SUPPORTED_LOCALES),
  clipUrl: z.string().url().max(500),
  mimeType: z.string().min(1).max(40),
  durationSeconds: z.number().int().min(1).max(300),
  byteSize: z.number().int().min(1),
  isReviewed: z.literal(true),
  contentVersion: z.number().int().min(1)
});
export type PublicAudioClipItem = z.infer<typeof PublicAudioClipItemSchema>;

export const ShelterSummarySchema = z.object({
  id: z.string().uuid(),
  regionId: z.string().uuid(),
  districtId: z.string().uuid(),
  localityId: z.string().uuid().nullable().optional(),
  nameTranslations: z.record(z.string(), z.string()),
  addressText: z.string().min(1),
  location: GeoPointSchema,
  operationalStatus: ShelterOperationalStatusSchema,
  capacityTotal: z.number().int().min(0).nullable().optional(),
  capacityOccupied: z.number().int().min(0).nullable().optional(),
  lastVerifiedAt: z.string().datetime().nullable().optional(),
  isStale: z.boolean()
});
export type ShelterSummary = z.infer<typeof ShelterSummarySchema>;

export const ShelterCreateRequestSchema = z.object({
  regionId: z.string().uuid(),
  districtId: z.string().uuid(),
  localityId: z.string().uuid().optional(),
  nameTranslations: z.record(z.string(), z.string().min(1).max(300)),
  addressText: z.string().trim().min(5).max(500),
  location: GeoPointSchema,
  operationalStatus: ShelterOperationalStatusSchema,
  capacityTotal: z.number().int().min(0).optional()
});
export type ShelterCreateRequest = z.infer<typeof ShelterCreateRequestSchema>;

export const ShelterStatusPatchRequestSchema = z
  .object({
    operationalStatus: z.enum(['OPEN', 'FULL', 'CLOSED', 'AT_RISK']),
    capacityTotal: z.number().int().min(0).optional(),
    capacityOccupied: z.number().int().min(0).optional()
  })
  .superRefine((val, ctx) => {
    if (
      val.capacityOccupied !== undefined &&
      val.capacityTotal !== undefined &&
      val.capacityOccupied > val.capacityTotal
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['capacityOccupied'],
        message: 'capacityOccupied cannot exceed capacityTotal.'
      });
    }
  });
export type ShelterStatusPatchRequest = z.infer<typeof ShelterStatusPatchRequestSchema>;

export const FamilyEmergencyCardSchema = z.object({
  householdLabel: z.string().trim().min(1).max(120),
  meetingPoint: z.string().trim().max(240),
  bloodGroups: z.string().trim().max(200),
  medicalNotes: z.string().trim().max(400),
  emergencyContactsText: z.string().trim().max(300),
  updatedAtIso: z.string().datetime()
});
export type FamilyEmergencyCard = z.infer<typeof FamilyEmergencyCardSchema>;
