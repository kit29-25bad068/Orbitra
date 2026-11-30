import type {
  AlertCreateRequest,
  AlertPatchRequest,
  AlertSupersedeRequest,
  AlertTranslationCreateRequest,
  PrimaryRole,
  PublicAlertSummary,
  StaffAlertDetail,
  StaffAlertTranslationItem,
  SupportedLocale
} from '@orbitra/shared';

export type AlertTransitionAction =
  | 'VALIDATE'
  | 'SUBMIT_REVIEW'
  | 'REVIEW'
  | 'AUTHORIZE'
  | 'PUBLISH'
  | 'WITHDRAW';

export interface AlertsRepository {
  listPublicAlerts(input: {
    regionId?: string;
    lang?: SupportedLocale;
    cursor?: string;
    limit: number;
  }): Promise<{ items: PublicAlertSummary[]; nextCursor: string | null; hasMore: boolean }>;
  getPublicAlert(alertId: string): Promise<PublicAlertSummary | null>;
  listStaffAlerts(input: {
    regionIds: readonly string[];
    allowGlobalAdmin: boolean;
    includeSimulated: boolean;
    cursor?: string;
    limit: number;
  }): Promise<{ items: StaffAlertDetail[]; nextCursor: string | null; hasMore: boolean }>;
  getStaffAlert(input: {
    alertId: string;
    includeSimulated: boolean;
  }): Promise<StaffAlertDetail | null>;
  getAlertRegionId(alertId: string): Promise<string | null>;
  getTranslationRegionId(translationId: string): Promise<string | null>;
  createAlertDraft(input: {
    data: AlertCreateRequest;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
  }): Promise<StaffAlertDetail>;
  patchAlertDraft(input: {
    alertId: string;
    data: AlertPatchRequest;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
  }): Promise<StaffAlertDetail | null>;
  transitionAlertLifecycle(input: {
    alertId: string;
    action: AlertTransitionAction;
    version: number;
    reason: string | null;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
  }): Promise<StaffAlertDetail | null>;
  supersedeAlert(input: {
    alertId: string;
    data: AlertSupersedeRequest;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
  }): Promise<StaffAlertDetail | null>;
  createAlertTranslation(input: {
    alertId: string;
    data: AlertTranslationCreateRequest;
    actorUserId: string;
    actorRole: PrimaryRole;
    correlationId: string;
  }): Promise<StaffAlertTranslationItem | null>;
  approveAlertTranslation(input: {
    translationId: string;
    reviewerUserId: string;
    reviewerRole: PrimaryRole;
    correlationId: string;
  }): Promise<StaffAlertTranslationItem | null>;
}
