import type {
  DuplicateSuggestionItem,
  IncidentHazardCategory,
  IncidentStatus,
  IncidentSummary,
  PrimaryRole
} from '@orbitra/shared';

export interface IncidentScopeMeta {
  id: string;
  regionId: string;
  isSimulated: boolean;
}

export interface IncidentsRepository {
  listIncidents(input: {
    regionIds: readonly string[];
    includeSimulated: boolean;
    cursor?: string | undefined;
    limit: number;
  }): Promise<{ items: IncidentSummary[]; nextCursor: string | null; hasMore: boolean }>;

  getIncidentScopeMeta(incidentId: string): Promise<IncidentScopeMeta | null>;

  getIncidentSummary(input: {
    incidentId: string;
    includeSimulated: boolean;
  }): Promise<IncidentSummary | null>;

  createIncident(input: {
    regionId: string;
    districtId: string;
    title: string;
    hazardCategory: IncidentHazardCategory;
    isSimulated: boolean;
    distressRequestIds: string[];
    actorUserId: string;
    actorRole: PrimaryRole;
    incidentCodePrefix: string;
    correlationId: string;
  }): Promise<IncidentSummary>;

  patchIncidentStatus(input: {
    incidentId: string;
    targetStatus: IncidentStatus;
    expectedVersion: number;
    reasonCode?: string | undefined;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<IncidentSummary>;

  verifyIncident(input: {
    incidentId: string;
    verificationMethod: string;
    notes?: string | undefined;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<IncidentSummary>;

  getDuplicateSuggestions(input: {
    incidentId: string;
    includeSimulated: boolean;
    radiusMeters?: number;
  }): Promise<DuplicateSuggestionItem[] | null>;

  linkDistressRequest(input: {
    incidentId: string;
    distressRequestId: string;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<{ relinked: boolean; regionId: string; isSimulated: boolean }>;

  unlinkDistressRequest(input: {
    incidentId: string;
    distressRequestId: string;
    reason: string;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<{ unlinked: boolean; regionId: string; isSimulated: boolean } | null>;

  overridePriority(input: {
    incidentId: string;
    overrideScore: number;
    overrideBand: IncidentSummary['priorityBand'];
    overrideReason: string;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<IncidentSummary>;
}
