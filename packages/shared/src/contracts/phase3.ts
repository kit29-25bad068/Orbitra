import { z } from 'zod';
import { PrimaryRoleSchema } from '../constants/roles.js';

export const VOLUNTEER_VERIFICATION_STATUSES = [
  'REGISTERED',
  'PENDING_VERIFICATION',
  'VERIFIED',
  'REJECTED',
  'SUSPENDED'
] as const;

export const VolunteerVerificationStatusSchema = z.enum(VOLUNTEER_VERIFICATION_STATUSES);
export type VolunteerVerificationStatus = z.infer<typeof VolunteerVerificationStatusSchema>;

export const VOLUNTEER_AVAILABILITY_STATUSES = ['AVAILABLE', 'UNAVAILABLE', 'ON_TASK'] as const;
export const VolunteerAvailabilityStatusSchema = z.enum(VOLUNTEER_AVAILABILITY_STATUSES);
export type VolunteerAvailabilityStatus = z.infer<typeof VolunteerAvailabilityStatusSchema>;

export const LoginRequestSchema = z.object({
  identifier: z.string().trim().min(3).max(255),
  password: z.string().min(8).max(128)
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const SessionInfoResponseSchema = z.object({
  userId: z.string().uuid(),
  fullName: z.string().min(1),
  role: PrimaryRoleSchema,
  volunteerVerificationStatus: VolunteerVerificationStatusSchema.nullable(),
  mustChangePassword: z.boolean().optional(),
  permissions: z.array(z.string()).max(100),
  regionIds: z.array(z.string().uuid()).max(100),
  csrfToken: z.string().min(16),
  idleExpiresAt: z.string().datetime(),
  expiresAt: z.string().datetime()
});
export type SessionInfoResponse = z.infer<typeof SessionInfoResponseSchema>;

export const PasswordForgotRequestSchema = z.object({
  identifier: z.string().trim().min(3).max(255)
});
export type PasswordForgotRequest = z.infer<typeof PasswordForgotRequestSchema>;

export const PasswordForgotResponseSchema = z.object({
  message: z.string().min(1)
});

export const PasswordResetRequestSchema = z.object({
  resetToken: z.string().min(16).max(256),
  newPassword: z.string().min(10).max(128)
});
export type PasswordResetRequest = z.infer<typeof PasswordResetRequestSchema>;

export const GenericMessageResponseSchema = z.object({
  message: z.string().min(1)
});

export const VolunteerRegisterRequestSchema = z.object({
  fullName: z.string().trim().min(2).max(150),
  phone: z.string().trim().min(8).max(20),
  email: z.string().trim().email().max(255).optional(),
  password: z.string().min(10).max(128),
  regionId: z.string().uuid(),
  skills: z.array(z.string().trim().min(1).max(60)).min(1).max(20)
});
export type VolunteerRegisterRequest = z.infer<typeof VolunteerRegisterRequestSchema>;

export const VolunteerProfileResponseSchema = z.object({
  userId: z.string().uuid(),
  fullName: z.string().min(1),
  regionId: z.string().uuid(),
  verificationStatus: VolunteerVerificationStatusSchema,
  availabilityStatus: VolunteerAvailabilityStatusSchema,
  skills: z.array(z.string()).max(20)
});
export type VolunteerProfileResponse = z.infer<typeof VolunteerProfileResponseSchema>;

export const CoordinatorVolunteerItemSchema = z.object({
  userId: z.string().uuid(),
  fullName: z.string().min(1),
  regionId: z.string().uuid(),
  verificationStatus: VolunteerVerificationStatusSchema,
  availabilityStatus: VolunteerAvailabilityStatusSchema,
  skills: z.array(z.string()).max(20),
  createdAt: z.string().datetime()
});
export type CoordinatorVolunteerItem = z.infer<typeof CoordinatorVolunteerItemSchema>;

// Strict schema ensures volunteer cannot self-modify verificationStatus (DEC-10)
export const VolunteerPatchRequestSchema = z.strictObject({
  skills: z.array(z.string().trim().min(1).max(60)).min(1).max(20).optional(),
  availabilityStatus: z.enum(['AVAILABLE', 'UNAVAILABLE']).optional()
});
export type VolunteerPatchRequest = z.infer<typeof VolunteerPatchRequestSchema>;

export const VolunteerVerifyRequestSchema = z.object({
  targetStatus: z.enum(['VERIFIED', 'REJECTED', 'SUSPENDED']),
  reviewNotes: z.string().trim().max(500).optional()
});
export type VolunteerVerifyRequest = z.infer<typeof VolunteerVerifyRequestSchema>;

export const VolunteerOpportunityItemSchema = z.object({
  id: z.string().uuid(),
  regionId: z.string().uuid(),
  title: z.string().min(1),
  requiredSkills: z.array(z.string()).max(20),
  status: z.string().min(1)
});
export type VolunteerOpportunityItem = z.infer<typeof VolunteerOpportunityItemSchema>;

export const RegionSummarySchema = z.object({
  id: z.string().uuid(),
  code: z.string().min(2).max(30),
  nameEn: z.string().min(1),
  nameTranslations: z.record(z.string(), z.string()),
  isActive: z.boolean()
});
export type RegionSummary = z.infer<typeof RegionSummarySchema>;

export const RegionCreateRequestSchema = z.object({
  code: z.string().trim().min(2).max(30),
  nameEn: z.string().trim().min(2).max(120),
  nameTranslations: z.record(z.string(), z.string().max(120))
});
export type RegionCreateRequest = z.infer<typeof RegionCreateRequestSchema>;

export const RegionPatchRequestSchema = z.object({
  nameEn: z.string().trim().min(2).max(120).optional(),
  nameTranslations: z.record(z.string(), z.string().max(120)).optional(),
  isActive: z.boolean().optional()
});
export type RegionPatchRequest = z.infer<typeof RegionPatchRequestSchema>;

export const DistrictSummarySchema = z.object({
  id: z.string().uuid(),
  regionId: z.string().uuid(),
  code: z.string().min(2),
  nameEn: z.string().min(1),
  isActive: z.boolean()
});
export type DistrictSummary = z.infer<typeof DistrictSummarySchema>;

export const LocalitySummarySchema = z.object({
  id: z.string().uuid(),
  regionId: z.string().uuid(),
  districtId: z.string().uuid(),
  code: z.string().min(2),
  nameEn: z.string().min(1),
  isActive: z.boolean()
});
export type LocalitySummary = z.infer<typeof LocalitySummarySchema>;
