import type {
  CoordinatorVolunteerItem,
  PrimaryRole,
  VolunteerAvailabilityStatus,
  VolunteerOpportunityItem,
  VolunteerProfileResponse,
  VolunteerVerificationStatus
} from '@orbitra/shared';

export interface AuthUserRecord {
  id: string;
  email: string | null;
  phone: string | null;
  passwordHash: string;
  fullName: string;
  accountStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  failedLoginCount: number;
  lockedUntil: Date | null;
  mustChangePassword?: boolean;
  role: PrimaryRole;
  permissions: string[];
  regionIds: string[];
  volunteerVerificationStatus: VolunteerVerificationStatus | null;
}

export interface AuthRepository {
  findUserByIdentifier(identifier: string): Promise<AuthUserRecord | null>;
  recordFailedLoginAttempt(userId: string, newCount: number, lockedUntil: Date | null): Promise<void>;
  recordSuccessfulLoginAndCreateSession(input: {
    userId: string;
    role: PrimaryRole;
    regionId: string | null;
    tokenHash: string;
    csrfTokenHash: string;
    idleExpiresAt: Date;
    expiresAt: Date;
    correlationId: string;
  }): Promise<void>;
  revokeSessionByTokenHash(input: {
    tokenHash: string;
    userId: string;
    role: PrimaryRole;
    correlationId: string;
  }): Promise<void>;
  createPasswordResetToken(input: {
    userId: string;
    role: PrimaryRole;
    tokenHash: string;
    expiresAt: Date;
    correlationId: string;
  }): Promise<void>;
  consumePasswordResetTokenAndUpdatePassword(input: {
    tokenHash: string;
    newPasswordHash: string;
    correlationId: string;
  }): Promise<{ userId: string } | null>;
  registerVolunteer(input: {
    fullName: string;
    phone: string;
    email: string | null;
    passwordHash: string;
    regionId: string;
    skills: string[];
    correlationId: string;
  }): Promise<VolunteerProfileResponse>;
  getVolunteerProfile(userId: string): Promise<VolunteerProfileResponse | null>;
  patchVolunteerProfile(input: {
    userId: string;
    skills?: string[] | undefined;
    availabilityStatus?: VolunteerAvailabilityStatus | undefined;
  }): Promise<VolunteerProfileResponse | null>;
  listVerifiedVolunteerOpportunities(regionIds: readonly string[]): Promise<VolunteerOpportunityItem[]>;
  listVolunteersForCoordinator(input: {
    regionIds: readonly string[];
    isGlobalAdmin?: boolean;
  }): Promise<CoordinatorVolunteerItem[]>;
  getVolunteerRegionId(userId: string): Promise<string | null>;
  verifyVolunteerLifecycle(input: {
    targetUserId: string;
    targetStatus: 'VERIFIED' | 'REJECTED' | 'SUSPENDED';
    reviewNotes: string | null;
    reviewerUserId: string;
    reviewerRole: PrimaryRole;
    regionId: string;
    correlationId: string;
  }): Promise<VolunteerProfileResponse | null>;
}
