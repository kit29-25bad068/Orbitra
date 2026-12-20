import type {
  AssignmentSummary,
  DispatchEligibleStaffItem,
  FieldUpdateResponse,
  PrimaryRole
} from '@orbitra/shared';

export interface AssignmentScopeMeta {
  id: string;
  regionId: string;
  isSimulated: boolean;
  status: AssignmentSummary['status'];
}

export interface AssignmentsRepository {
  listAssignmentsForCoordinator(input: {
    regionIds: readonly string[];
    includeSimulated: boolean;
    cursor?: string | undefined;
    limit: number;
  }): Promise<{ items: AssignmentSummary[]; nextCursor: string | null; hasMore: boolean }>;

  listEligibleDispatchStaff(input: {
    regionIds: readonly string[];
    isGlobalAdmin?: boolean;
  }): Promise<DispatchEligibleStaffItem[]>;

  listActiveAssignmentsForResponder(input: {
    userId: string;
    cursor?: string | undefined;
    limit: number;
  }): Promise<{ items: AssignmentSummary[]; nextCursor: string | null; hasMore: boolean }>;

  getAssignmentScopeMeta(assignmentId: string): Promise<AssignmentScopeMeta | null>;

  isActiveAssignmentMember(assignmentId: string, userId: string): Promise<boolean>;

  getAssignmentDetail(input: {
    assignmentId: string;
    includeSimulated: boolean;
    includeConflictNotes: boolean;
  }): Promise<AssignmentSummary | null>;

  createAssignment(input: {
    incidentId: string;
    resourceId: string;
    instructions: string;
    memberUserIds: string[];
    isSimulated: boolean;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<AssignmentSummary>;

  acceptAssignment(input: {
    assignmentId: string;
    expectedVersion: number;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<AssignmentSummary>;

  declineAssignment(input: {
    assignmentId: string;
    expectedVersion: number;
    reason?: string | undefined;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<AssignmentSummary>;

  reassignAssignment(input: {
    assignmentId: string;
    expectedVersion: number;
    newResourceId: string;
    newMemberUserIds: string[];
    reason: string;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<AssignmentSummary>;

  cancelAssignment(input: {
    assignmentId: string;
    expectedVersion: number;
    reason?: string | undefined;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<AssignmentSummary>;

  patchAssignmentStatus(input: {
    assignmentId: string;
    expectedVersion: number;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<AssignmentSummary>;

  submitFieldUpdate(input: {
    assignmentId: string;
    clientUpdateId: string;
    reportedStatus?: 'ACCEPTED' | 'IN_PROGRESS' | undefined;
    progressNote: string;
    clientRecordedAt: Date;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<FieldUpdateResponse>;

  completeAssignment(input: {
    assignmentId: string;
    expectedVersion: number;
    summary: string;
    householdOutcomes: Array<{
      distressRequestId: string;
      outcomeStatus: 'ASSISTED' | 'PARTIAL' | 'UNABLE_TO_LOCATE' | 'REFUSED' | 'REFERRED';
      outcomeNotes?: string | undefined;
    }>;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<AssignmentSummary>;

  resolveConflictNote(input: {
    assignmentId: string;
    updateId: string;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
    now?: Date;
  }): Promise<FieldUpdateResponse | null>;
}
