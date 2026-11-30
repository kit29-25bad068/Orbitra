import type {
  InventoryItemSummary,
  InventoryMovementRequest,
  InventoryMovementResponse,
  PrimaryRole,
  ResourceStatus,
  ResourceSummary,
  ResourceType,
  TeamSummary
} from '@orbitra/shared';

export interface ScopedOperationalMeta {
  id: string;
  regionId: string;
  isSimulated: boolean;
}

export interface ResourcesRepository {
  listResources(input: {
    regionIds: readonly string[];
    includeSimulated: boolean;
    cursor?: string | undefined;
    limit: number;
  }): Promise<{ items: ResourceSummary[]; nextCursor: string | null; hasMore: boolean }>;

  getResourceScopeMeta(resourceId: string): Promise<ScopedOperationalMeta | null>;

  getResourceById(input: {
    resourceId: string;
    includeSimulated: boolean;
  }): Promise<ResourceSummary | null>;

  createResource(input: {
    regionId: string;
    categoryId: string;
    name: string;
    resourceType: ResourceType;
    capabilities?: string[] | undefined;
    isSimulated: boolean;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<ResourceSummary>;

  patchResource(input: {
    resourceId: string;
    expectedVersion: number;
    currentStatus?: Exclude<ResourceStatus, 'ASSIGNED'> | undefined;
    reason?: string | undefined;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<ResourceSummary>;

  listTeams(input: {
    regionIds: readonly string[];
    includeSimulated: boolean;
    cursor?: string | undefined;
    limit: number;
  }): Promise<{ items: TeamSummary[]; nextCursor: string | null; hasMore: boolean }>;

  getTeamScopeMeta(teamId: string): Promise<ScopedOperationalMeta | null>;

  getTeamById(input: { teamId: string; includeSimulated: boolean }): Promise<TeamSummary | null>;

  createTeam(input: {
    regionId: string;
    resourceId: string;
    teamName: string;
    teamLeadUserId: string;
    memberUserIds: string[];
    isSimulated: boolean;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<TeamSummary>;

  listInventoryItems(input: {
    regionIds: readonly string[];
    includeSimulated: boolean;
    cursor?: string | undefined;
    limit: number;
  }): Promise<{ items: InventoryItemSummary[]; nextCursor: string | null; hasMore: boolean }>;

  getInventoryItemScopeMeta(itemId: string): Promise<ScopedOperationalMeta | null>;

  getInventoryItemById(input: {
    itemId: string;
    includeSimulated: boolean;
  }): Promise<InventoryItemSummary | null>;

  createInventoryItem(input: {
    regionId: string;
    categoryId: string;
    itemName: string;
    unit: string;
    initialQuantityOnHand: number;
    isSimulated: boolean;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<InventoryItemSummary>;

  recordInventoryMovement(input: {
    movement: InventoryMovementRequest;
    idempotencyKey: string;
    endpointKey: string;
    actorScope: string;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<InventoryMovementResponse>;
}
