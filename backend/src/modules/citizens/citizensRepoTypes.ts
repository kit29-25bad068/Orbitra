import type {
  AdminCitizenRecoveryIssueResponse,
  AdminCitizenRecoveryItem,
  CitizenConsentUpdate,
  CitizenDeletionResponse,
  CitizenHistoryItem,
  CitizenProfilePatchRequest,
  CitizenProfileResponse,
  CitizenSavedLocation,
  CitizenSavedLocationCreate,
  CitizenSavedLocationPatch,
  DistressTrackRedactedResponse,
  PrimaryRole
} from '@orbitra/shared';

export interface CitizenConsentSnapshotInput {
  userId: string;
  savedLocationId?: string | null | undefined;
}

export interface CitizenRepository {
  registerCitizen(input: {
    fullName: string;
    phone: string;
    email: string | null;
    passwordHash: string;
    consentVersion: string;
    correlationId: string;
  }): Promise<{
    userId: string;
    fullName: string;
    permissions: string[];
    profile: CitizenProfileResponse;
  }>;

  getCitizenProfile(userId: string): Promise<CitizenProfileResponse | null>;

  patchCitizenProfile(input: {
    userId: string;
    patch: CitizenProfilePatchRequest;
    correlationId: string;
  }): Promise<CitizenProfileResponse | null>;

  recordCitizenConsent(input: {
    userId: string;
    consent: CitizenConsentUpdate;
    correlationId: string;
  }): Promise<CitizenProfileResponse | null>;

  recordDeletionRequest(input: {
    userId: string;
    reason: string;
    correlationId: string;
  }): Promise<CitizenDeletionResponse | null>;

  changeCitizenPassword(input: {
    userId: string;
    currentPassword: string | undefined;
    newPasswordHash: string;
    verifyCurrentPassword: (hash: string, plaintext: string) => Promise<boolean>;
    correlationId: string;
  }): Promise<void>;

  listSavedLocations(userId: string): Promise<CitizenSavedLocation[]>;

  createSavedLocation(input: {
    userId: string;
    data: CitizenSavedLocationCreate;
    correlationId: string;
  }): Promise<CitizenSavedLocation>;

  patchSavedLocation(input: {
    userId: string;
    locationId: string;
    patch: CitizenSavedLocationPatch;
    correlationId: string;
  }): Promise<CitizenSavedLocation | null>;

  deleteSavedLocation(input: {
    userId: string;
    locationId: string;
    correlationId: string;
  }): Promise<boolean>;

  listCitizenDistressHistory(userId: string): Promise<CitizenHistoryItem[]>;

  getCitizenDistressStatus(
    userId: string,
    requestId: string
  ): Promise<DistressTrackRedactedResponse | null>;

  buildConsentedDistressSnapshot(input: CitizenConsentSnapshotInput): Promise<Record<string, unknown> | null>;

  createRecoveryRequestIfEligible(input: {
    identifier: string;
    contactHint?: string | undefined;
    correlationId: string;
  }): Promise<void>;

  listAdminCitizenRecoveryRequests(): Promise<AdminCitizenRecoveryItem[]>;

  issueAdminCitizenRecoveryToken(input: {
    targetUserId: string;
    adminUserId: string;
    adminRole: PrimaryRole;
    verificationMethod: string;
    verificationNotes: string;
    requirePasswordChangeOnNextLogin: boolean;
    tokenHash: string;
    expiresAt: Date;
    correlationId: string;
  }): Promise<Omit<AdminCitizenRecoveryIssueResponse, 'recoveryToken'> | null>;
}
