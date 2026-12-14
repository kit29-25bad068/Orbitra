import type {
  CoordinatorDistressDetail,
  DistressAppendRequest,
  DistressAppendResponse,
  DistressInputMode,
  DistressLocationSource,
  DistressRequestCategory,
  DistressRequestStatus,
  DistressTrackRedactedResponse,
  DistressUrgencyLevel,
  GeoPoint,
  PrimaryRole
} from '@orbitra/shared';

export interface AuthenticatedGuestTokenContext {
  tokenId: string;
  distressRequestId: string;
  referenceCode: string;
  regionId: string;
  isSimulated: boolean;
  expiresAt: Date;
}

export interface DistressCreatePersistInput {
  clientSubmissionId: string;
  submittedByUserId: string | null;
  regionId: string;
  districtId: string;
  localityId: string | null;
  isSimulated: boolean;
  categoryCode: DistressRequestCategory;
  affectedCount: number;
  waterDepthCm: number | null;
  hasMedicalNeed: boolean;
  hasInfant: boolean;
  hasElderly: boolean;
  hasMobilityNeed: boolean;
  urgencyLevel: DistressUrgencyLevel;
  addressText: string | null;
  landmarkText: string | null;
  location: GeoPoint | null;
  locationSource?: DistressLocationSource;
  gpsCapturedAt?: Date | null;
  inputMode?: DistressInputMode;
  profileSnapshot?: Record<string, unknown> | null;
  contactPhone: string | null;
  contactName: string | null;
  notes: string | null;
  suggestedPriorityScore: number;
  referenceCode: string;
  tokenHash: string;
  createdAt?: Date;
  expiresAt: Date;
  actorUserId: string | null;
  actorRole: PrimaryRole | null;
  correlationId: string;
}

export interface DistressCreatePersistResult {
  requestId: string;
  referenceCode: string;
  status: DistressRequestStatus;
  isSimulated: boolean;
  serverReceivedAt: string;
  expiresAt: string;
}

export interface CoordinatorDistressScopeMeta {
  id: string;
  regionId: string;
  isSimulated: boolean;
}

export interface DistressRepository {
  verifyGeographyHierarchy(input: {
    regionId: string;
    districtId: string;
    localityId: string | null;
  }): Promise<{ regionCode: string } | null>;

  findUnsealedSummaryBySubmissionId(clientSubmissionId: string): Promise<{
    requestId: string;
    referenceCode: string;
    status: DistressRequestStatus;
  } | null>;

  createDistressRequest(input: DistressCreatePersistInput): Promise<DistressCreatePersistResult>;

  authenticateGuestTokenWithLockout(input: {
    referenceCode: string;
    trackingSecret: string;
    hmacKey: string;
    expectedRequestId?: string | undefined;
    correlationId: string;
    now?: Date;
  }): Promise<AuthenticatedGuestTokenContext>;

  getRedactedTrackView(requestId: string): Promise<DistressTrackRedactedResponse | null>;

  appendDistressUpdate(input: {
    requestId: string;
    actorMode: 'GUEST' | 'COORDINATOR';
    actorTokenId: string | null;
    actorUserId: string | null;
    actorRole: PrimaryRole | null;
    expectedRegionId?: string | undefined;
    body: DistressAppendRequest;
    correlationId: string;
    now?: Date;
  }): Promise<DistressAppendResponse>;

  getDistressScopeMeta(requestId: string): Promise<CoordinatorDistressScopeMeta | null>;

  listCoordinatorDistressRequests(input: {
    regionIds: readonly string[];
    includeSimulated: boolean;
    cursor?: string | undefined;
    limit: number;
  }): Promise<{ items: CoordinatorDistressDetail[]; nextCursor: string | null; hasMore: boolean }>;

  getCoordinatorDistressDetail(input: {
    requestId: string;
    includeSimulated: boolean;
  }): Promise<CoordinatorDistressDetail | null>;

  revokeOrReissueGuestToken(input: {
    requestId: string;
    reissue: boolean;
    reason?: string | undefined;
    actorUserId: string;
    actorRole: PrimaryRole;
    newTokenHash?: string | undefined;
    correlationId: string;
    now?: Date;
  }): Promise<{
    revoked: boolean;
    reissued: boolean;
    expiresAt: string | null;
    regionId: string;
    isSimulated: boolean;
  } | null>;

  anonymizeEligibleDistressRequests(input: {
    piiRetentionDays?: number;
    unlinkedAbandonedDays?: number;
    correlationId: string;
    now?: Date;
  }): Promise<{
    abandonedClosedCount: number;
    anonymizedRequestCount: number;
  }>;
}
