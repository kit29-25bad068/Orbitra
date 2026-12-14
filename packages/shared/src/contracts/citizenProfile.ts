import { z } from 'zod';

export const CITIZEN_RESIDENCE_TYPES = [
  'INDIVIDUAL_HOUSE',
  'APARTMENT',
  'RENTED_HOUSE',
  'TEMPORARY_SHELTER',
  'OTHER'
] as const;
export const CitizenResidenceTypeSchema = z.enum(CITIZEN_RESIDENCE_TYPES);
export type CitizenResidenceType = z.infer<typeof CitizenResidenceTypeSchema>;

export const CITIZEN_LOCATION_TYPES = ['HOME', 'WORK', 'OTHER'] as const;
export const CitizenLocationTypeSchema = z.enum(CITIZEN_LOCATION_TYPES);
export type CitizenLocationType = z.infer<typeof CitizenLocationTypeSchema>;

export const DISTRESS_LOCATION_SOURCES = [
  'LIVE_GPS',
  'SAVED_HOME',
  'SAVED_WORKPLACE',
  'MANUAL'
] as const;
export const DistressLocationSourceSchema = z.enum(DISTRESS_LOCATION_SOURCES);
export type DistressLocationSource = z.infer<typeof DistressLocationSourceSchema>;

export const DISTRESS_INPUT_MODES = ['GUIDED_FORM', 'QUICK_TEXT', 'VOICE_TRANSCRIPT'] as const;
export const DistressInputModeSchema = z.enum(DISTRESS_INPUT_MODES);
export type DistressInputMode = z.infer<typeof DistressInputModeSchema>;

export const CITIZEN_CONSENT_VERSION = '2026-12-citizen-v1';

/**
 * Normalizes mobile phone strings by stripping spaces/dashes/parentheses and
 * normalizing standard 10-digit Indian mobile numbers (`6-9XXXXXXXXX`) to `+91XXXXXXXXXX`.
 */
export function normalizeMobileNumber(raw: string): string {
  const cleaned = raw.trim().replace(/[\s\-().]/g, '');
  if (/^[6-9]\d{9}$/.test(cleaned)) {
    return `+91${cleaned}`;
  }
  if (/^0[6-9]\d{9}$/.test(cleaned)) {
    return `+91${cleaned.slice(1)}`;
  }
  if (/^91[6-9]\d{9}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  return cleaned;
}

export const NormalizedPhoneSchema = z
  .string()
  .trim()
  .min(8)
  .max(20)
  .transform(normalizeMobileNumber)
  .refine((val) => /^\+?[1-9]\d{7,14}$/.test(val), {
    message: 'Enter a valid mobile number (e.g., 10-digit Indian mobile or E.164 format).'
  });

export const CitizenRegisterRequestSchema = z
  .object({
    fullName: z.string().trim().min(2).max(150),
    phone: NormalizedPhoneSchema,
    email: z
      .string()
      .trim()
      .max(255)
      .optional()
      .transform((val) => (val && val.length > 0 ? val.toLowerCase() : undefined))
      .refine((val) => val === undefined || z.string().email().safeParse(val).success, {
        message: 'Enter a valid email address.'
      }),
    password: z.string().min(10).max(128),
    confirmPassword: z.string().min(10).max(128),
    consentAccepted: z.literal(true, {
      error: 'Explicit consent to privacy and data-processing terms is required.'
    }),
    consentVersion: z.string().trim().min(1).max(40).default(CITIZEN_CONSENT_VERSION)
  })
  .superRefine((val, ctx) => {
    if (val.password !== val.confirmPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirmPassword'],
        message: 'Password and password confirmation must match.'
      });
    }
  });
export type CitizenRegisterRequest = z.infer<typeof CitizenRegisterRequestSchema>;

export const CitizenProfileResponseSchema = z.object({
  userId: z.string().uuid(),
  fullName: z.string().min(1),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  mustChangePassword: z.boolean(),
  householdMemberCount: z.number().int().min(1).max(50).nullable(),
  residenceType: CitizenResidenceTypeSchema.nullable(),
  consentGiven: z.boolean(),
  consentVersion: z.string().nullable(),
  consentRecordedAt: z.string().datetime().nullable(),
  deletionRequestedAt: z.string().datetime().nullable(),
  deletionRequestReason: z.string().nullable(),
  updatedAt: z.string().datetime()
});
export type CitizenProfileResponse = z.infer<typeof CitizenProfileResponseSchema>;

export const CitizenProfilePatchRequestSchema = z.strictObject({
  fullName: z.string().trim().min(2).max(150).optional(),
  phone: NormalizedPhoneSchema.optional(),
  email: z
    .union([z.string().trim().email().max(255), z.literal(''), z.null()])
    .optional()
    .transform((val) => (val === '' ? null : val ? val.toLowerCase() : val)),
  householdMemberCount: z.number().int().min(1).max(50).nullable().optional(),
  residenceType: CitizenResidenceTypeSchema.nullable().optional(),
  consentAccepted: z.boolean().optional(),
  consentVersion: z.string().trim().min(1).max(40).optional()
});
export type CitizenProfilePatchRequest = z.infer<typeof CitizenProfilePatchRequestSchema>;

export const CitizenSavedLocationSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  locationType: CitizenLocationTypeSchema,
  label: z.string().min(1).max(80),
  regionId: z.string().uuid().nullable(),
  districtId: z.string().uuid().nullable(),
  localityId: z.string().uuid().nullable(),
  addressText: z.string().min(3).max(500),
  landmarkText: z.string().max(255).nullable(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  isPrimaryHome: z.boolean(),
  isPrimaryWork: z.boolean(),
  lastVerifiedAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});
export type CitizenSavedLocation = z.infer<typeof CitizenSavedLocationSchema>;

export const CitizenSavedLocationCreateSchema = z.object({
  locationType: CitizenLocationTypeSchema,
  label: z.string().trim().min(1).max(80),
  regionId: z.string().uuid().nullable().optional(),
  districtId: z.string().uuid().nullable().optional(),
  localityId: z.string().uuid().nullable().optional(),
  addressText: z.string().trim().min(3).max(500),
  landmarkText: z.string().trim().max(255).nullable().optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  isPrimaryHome: z.boolean().optional(),
  isPrimaryWork: z.boolean().optional(),
  markVerifiedNow: z.boolean().default(true)
});
export type CitizenSavedLocationCreate = z.infer<typeof CitizenSavedLocationCreateSchema>;

export const CitizenSavedLocationPatchSchema = z.strictObject({
  locationType: CitizenLocationTypeSchema.optional(),
  label: z.string().trim().min(1).max(80).optional(),
  regionId: z.string().uuid().nullable().optional(),
  districtId: z.string().uuid().nullable().optional(),
  localityId: z.string().uuid().nullable().optional(),
  addressText: z.string().trim().min(3).max(500).optional(),
  landmarkText: z.string().trim().max(255).nullable().optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  isPrimaryHome: z.boolean().optional(),
  isPrimaryWork: z.boolean().optional(),
  markVerifiedNow: z.boolean().optional()
});
export type CitizenSavedLocationPatch = z.infer<typeof CitizenSavedLocationPatchSchema>;

export const CitizenConsentUpdateSchema = z.object({
  consentType: z.enum(['ACCOUNT_TERMS', 'HOUSEHOLD_PROFILE', 'SAVED_LOCATIONS']),
  granted: z.boolean(),
  consentVersion: z.string().trim().min(1).max(40).default(CITIZEN_CONSENT_VERSION)
});
export type CitizenConsentUpdate = z.infer<typeof CitizenConsentUpdateSchema>;

export const CitizenDeletionRequestSchema = z.object({
  reason: z.string().trim().min(3).max(500)
});
export type CitizenDeletionRequest = z.infer<typeof CitizenDeletionRequestSchema>;

export const CitizenDeletionResponseSchema = z.object({
  status: z.enum(['RECORDED_PENDING_RETENTION_REVIEW']),
  requestedAt: z.string().datetime(),
  message: z.string().min(1)
});
export type CitizenDeletionResponse = z.infer<typeof CitizenDeletionResponseSchema>;

export const CitizenChangePasswordRequestSchema = z
  .object({
    currentPassword: z.string().min(1).max(128).optional(),
    newPassword: z.string().min(10).max(128),
    confirmPassword: z.string().min(10).max(128)
  })
  .superRefine((val, ctx) => {
    if (val.newPassword !== val.confirmPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirmPassword'],
        message: 'New password and confirmation must match.'
      });
    }
  });
export type CitizenChangePasswordRequest = z.infer<typeof CitizenChangePasswordRequestSchema>;

export const CitizenRecoveryRequestSchema = z.object({
  identifier: z.string().trim().min(3).max(255),
  contactHint: z.string().trim().max(120).optional()
});
export type CitizenRecoveryRequest = z.infer<typeof CitizenRecoveryRequestSchema>;

export const CitizenRecoveryRequestResponseSchema = z.object({
  message: z.string().min(1),
  recoveryMethod: z.literal('ADMIN_ASSISTED_VERIFICATION')
});
export type CitizenRecoveryRequestResponse = z.infer<typeof CitizenRecoveryRequestResponseSchema>;

export const AdminCitizenRecoveryItemSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  fullName: z.string().min(1),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  status: z.enum(['PENDING_ADMIN_REVIEW', 'TOKEN_ISSUED', 'COMPLETED', 'REJECTED']),
  requestedIdentifierHint: z.string().nullable(),
  verificationMethod: z.string().nullable(),
  createdAt: z.string().datetime(),
  resolvedAt: z.string().datetime().nullable()
});
export type AdminCitizenRecoveryItem = z.infer<typeof AdminCitizenRecoveryItemSchema>;

export const AdminCitizenRecoveryIssueRequestSchema = z.object({
  verificationMethod: z.string().trim().min(3).max(80),
  verificationNotes: z.string().trim().min(5).max(500),
  requirePasswordChangeOnNextLogin: z.boolean().default(true)
});
export type AdminCitizenRecoveryIssueRequest = z.infer<
  typeof AdminCitizenRecoveryIssueRequestSchema
>;

export const AdminCitizenRecoveryIssueResponseSchema = z.object({
  userId: z.string().uuid(),
  recoveryToken: z.string().min(16),
  expiresAt: z.string().datetime(),
  mustChangePassword: z.boolean()
});
export type AdminCitizenRecoveryIssueResponse = z.infer<
  typeof AdminCitizenRecoveryIssueResponseSchema
>;
