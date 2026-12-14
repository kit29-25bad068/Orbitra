import type { ColumnType, Generated, Insertable, Selectable } from 'kysely';
import type {
  AlertHazardCategory,
  AlertSeverity,
  AlertSourceType,
  AlertStatus,
  AlertTranslationProvenance,
  AlertTranslationTier,
  CitizenLocationType,
  CitizenResidenceType,
  DistressInputMode,
  DistressLocationSource,
  PreparednessHazardType,
  PrimaryRole,
  ShelterOperationalStatus,
  VolunteerAvailabilityStatus,
  VolunteerVerificationStatus
} from '@orbitra/shared';

export type GeoEntityType = 'REGION' | 'DISTRICT' | 'LOCALITY';
export type AuditActorType = 'GUEST_TOKEN' | 'CITIZEN_PUBLIC' | 'STAFF_USER' | 'SYSTEM_WORKER';
export type IdempotencyStatus = 'IN_PROGRESS' | 'COMPLETED';
export type BackgroundJobStatus = 'QUEUED' | 'CLAIMED' | 'COMPLETED' | 'FAILED' | 'DEAD_LETTER';
export type UserAccountStatus = 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
export type LanguageResourceProvenance = 'HUMAN_AUTHORED' | 'HUMAN_TRANSLATED' | 'BHASHINI_MT';
export type SystemConfigValueType = 'BOOLEAN' | 'INTEGER' | 'STRING' | 'JSON';
export type DistressRequestStatus =
  | 'RECEIVED'
  | 'UNDER_REVIEW'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CLOSED'
  | 'DUPLICATE_CLOSED';
export type DistressUrgencyLevel = 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';
export type DistressUpdateActorType = 'GUEST_TOKEN' | 'COORDINATOR' | 'SYSTEM_WORKER';
export type DistressHistoryActorType = 'CITIZEN_PUBLIC' | 'GUEST_TOKEN' | 'STAFF_USER' | 'SYSTEM_WORKER';
export type IncidentStatus =
  | 'OPEN'
  | 'VERIFIED'
  | 'IN_PROGRESS'
  | 'RESOLVED'
  | 'CLOSED'
  | 'INVALID'
  | 'DUPLICATE_CLOSED';
export type PriorityBand = 'P1_CRITICAL' | 'P2_HIGH' | 'P3_MEDIUM' | 'P4_LOW';
export type IncidentRequestLinkStatus = 'ACTIVE' | 'UNLINKED';
export type IncidentRelationshipType = 'POTENTIAL_DUPLICATE' | 'RELATED_CLUSTER';
export type SuggestionReviewStatus = 'PENDING' | 'CONFIRMED' | 'DISMISSED';
export type IncidentHistoryActorType = 'STAFF_USER' | 'SYSTEM_WORKER';
export type ResourceCategoryKind = 'REUSABLE_ASSET' | 'CONSUMABLE_SUPPLY';
export type ResourceTypeEnum = 'TEAM' | 'VEHICLE' | 'BOAT' | 'EQUIPMENT';
export type ResourceStatus = 'AVAILABLE' | 'ASSIGNED' | 'MAINTENANCE' | 'UNAVAILABLE';
export type TeamMemberRole = 'LEAD' | 'RESPONDER' | 'VERIFIED_VOLUNTEER';
export type AssignmentStatus =
  | 'CREATED'
  | 'ASSIGNED'
  | 'ACCEPTED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'DECLINED'
  | 'CANCELLED'
  | 'REASSIGNED';
export type AssignmentHistoryActorType = 'STAFF_USER' | 'SYSTEM_WORKER';
export type HouseholdOutcomeStatus =
  | 'PENDING'
  | 'ASSISTED'
  | 'PARTIAL'
  | 'UNABLE_TO_LOCATE'
  | 'REFUSED'
  | 'REFERRED';
export type FieldUpdateSyncConflictStatus = 'NONE' | 'PRESERVED_FOR_REVIEW' | 'REVIEW_RESOLVED';
export type InventoryMovementType =
  | 'RESTOCK'
  | 'RESERVE'
  | 'RELEASE'
  | 'DISPATCH'
  | 'RETURN'
  | 'ADJUSTMENT';
export type SyncActorType = 'GUEST_TOKEN' | 'CITIZEN_PUBLIC' | 'STAFF_USER';
export type SyncOutcomeStatus = 'CREATED' | 'REPLAYED' | 'CONFLICT_PRESERVED' | 'VALIDATION_FAILED';
export type NotificationChannel = 'IN_APP' | 'WEB_PUSH_DEFERRED' | 'EMAIL_DEFERRED' | 'SMS_DEFERRED';
export type NotificationDeliveryStatus = 'PENDING' | 'DELIVERED' | 'FAILED' | 'DEFERRED_DISABLED';

type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;

export interface RegionsTable {
  id: Generated<string>;
  code: string;
  name_en: string;
  name_translations: Record<string, string>;
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface DistrictsTable {
  id: Generated<string>;
  region_id: string;
  code: string;
  name_en: string;
  name_translations: Record<string, string>;
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface LocalitiesTable {
  id: Generated<string>;
  region_id: string;
  district_id: string;
  code: string;
  name_en: string;
  name_translations: Record<string, string>;
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface GeographicBoundariesTable {
  id: Generated<string>;
  entity_type: GeoEntityType;
  region_id: string | null;
  district_id: string | null;
  locality_id: string | null;
  boundary_geom: string;
  source_name: string;
  license_type: string;
  updated_at: Timestamp;
}

export interface AuditOutboxTable {
  id: Generated<string>;
  event_id: string;
  aggregate_type: string;
  aggregate_id: string;
  actor_type: AuditActorType;
  actor_user_id: string | null;
  actor_token_id: string | null;
  actor_role: string;
  region_id: string | null;
  action_code: string;
  metadata_json: Record<string, unknown>;
  correlation_id: string;
  processed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  attempts: ColumnType<number, number | undefined, number>;
  last_error: string | null;
  created_at: Timestamp;
}

export interface AuditLogsTable {
  id: Generated<string>;
  event_id: string;
  aggregate_type: string;
  aggregate_id: string;
  actor_type: AuditActorType;
  actor_user_id: string | null;
  actor_token_id: string | null;
  actor_role: string;
  region_id: string | null;
  action_code: string;
  metadata_json: Record<string, unknown>;
  correlation_id: string;
  occurred_at: ColumnType<Date, Date | string, Date | string>;
  recorded_at: Timestamp;
}

export interface IdempotencyRecordsTable {
  id: Generated<string>;
  idempotency_key: string;
  endpoint_key: string;
  actor_scope: string;
  request_hash: string;
  status: IdempotencyStatus;
  response_status: number | null;
  response_body_json: Record<string, unknown> | null;
  sealed_response_ciphertext: string | null;
  expires_at: ColumnType<Date, Date | string, Date | string>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface BackgroundJobsTable {
  id: Generated<string>;
  job_type: string;
  dedup_key: string | null;
  payload_json: Record<string, unknown>;
  status: ColumnType<BackgroundJobStatus, BackgroundJobStatus | undefined, BackgroundJobStatus>;
  attempts: ColumnType<number, number | undefined, number>;
  max_attempts: ColumnType<number, number | undefined, number>;
  run_after: Timestamp;
  locked_by: string | null;
  locked_until: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  last_error: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface UsersTable {
  id: Generated<string>;
  email: string | null;
  phone: string | null;
  password_hash: string;
  full_name: string;
  account_status: ColumnType<UserAccountStatus, UserAccountStatus | undefined, UserAccountStatus>;
  failed_login_count: ColumnType<number, number | undefined, number>;
  locked_until: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  must_change_password: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface CitizenProfilesTable {
  user_id: string;
  household_member_count: number | null;
  residence_type: CitizenResidenceType | null;
  consent_given: ColumnType<boolean, boolean | undefined, boolean>;
  consent_version: string | null;
  consent_recorded_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  deletion_requested_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  deletion_request_reason: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface CitizenSavedLocationsTable {
  id: Generated<string>;
  user_id: string;
  location_type: CitizenLocationType;
  label: string;
  region_id: string | null;
  district_id: string | null;
  locality_id: string | null;
  address_text: string;
  landmark_text: string | null;
  location_point: string;
  is_primary_home: ColumnType<boolean, boolean | undefined, boolean>;
  is_primary_work: ColumnType<boolean, boolean | undefined, boolean>;
  last_verified_at: Timestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface CitizenConsentRecordsTable {
  id: Generated<string>;
  user_id: string;
  consent_type: string;
  granted: boolean;
  consent_version: string;
  notes: string | null;
  recorded_at: Timestamp;
}

export interface CitizenRecoveryEventsTable {
  id: Generated<string>;
  user_id: string;
  requested_identifier_hint: string | null;
  status: ColumnType<
    'PENDING_ADMIN_REVIEW' | 'TOKEN_ISSUED' | 'COMPLETED' | 'REJECTED',
    'PENDING_ADMIN_REVIEW' | 'TOKEN_ISSUED' | 'COMPLETED' | 'REJECTED' | undefined,
    'PENDING_ADMIN_REVIEW' | 'TOKEN_ISSUED' | 'COMPLETED' | 'REJECTED'
  >;
  verified_by_admin_id: string | null;
  verification_method: string | null;
  verification_notes: string | null;
  expires_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: Timestamp;
  resolved_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
}

export interface RolesTable {
  id: Generated<string>;
  code: PrimaryRole;
  description: string;
  created_at: Timestamp;
}

export interface PermissionsTable {
  id: Generated<string>;
  code: string;
  module: string;
  description: string;
  created_at: Timestamp;
}

export interface RolePermissionsTable {
  role_id: string;
  permission_id: string;
  created_at: Timestamp;
}

export interface UserRolesTable {
  user_id: string;
  role_id: string;
  granted_by: string | null;
  granted_at: Timestamp;
}

export interface SessionsTable {
  id: Generated<string>;
  user_id: string;
  token_hash: string;
  csrf_token_hash: string;
  expires_at: ColumnType<Date, Date | string, Date | string>;
  idle_expires_at: ColumnType<Date, Date | string, Date | string>;
  revoked_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: Timestamp;
}

export interface StaffProfilesTable {
  user_id: string;
  employee_code: string | null;
  agency_name: string;
  designation: string;
  verified_by: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface VolunteerProfilesTable {
  user_id: string;
  verification_status: ColumnType<
    VolunteerVerificationStatus,
    VolunteerVerificationStatus | undefined,
    VolunteerVerificationStatus
  >;
  skills_json: string[];
  availability_status: ColumnType<
    VolunteerAvailabilityStatus,
    VolunteerAvailabilityStatus | undefined,
    VolunteerAvailabilityStatus
  >;
  reviewed_by: string | null;
  reviewed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  review_notes: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface UserRegionAssignmentsTable {
  id: Generated<string>;
  user_id: string;
  region_id: string;
  district_id: string | null;
  assigned_by: string;
  assigned_at: Timestamp;
  revoked_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
}

export interface SystemConfigurationsTable {
  config_key: string;
  config_value_json: unknown;
  value_type: SystemConfigValueType;
  is_sensitive: ColumnType<boolean, boolean | undefined, boolean>;
  updated_by: string | null;
  updated_at: Timestamp;
}

export interface LanguageResourcesTable {
  id: Generated<string>;
  config_key: ColumnType<string, string | undefined, string>;
  language_code: string;
  resource_key: string;
  text_value: string;
  provenance: LanguageResourceProvenance;
  is_reviewed: ColumnType<boolean, boolean | undefined, boolean>;
  reviewer_user_id: string | null;
  content_version: ColumnType<number, number | undefined, number>;
  updated_at: Timestamp;
}

export interface PreparednessGuidesTable {
  id: Generated<string>;
  slug: string;
  hazard_type: PreparednessHazardType;
  title_translations: Record<string, string>;
  body_translations: Record<string, string>;
  content_version: ColumnType<number, number | undefined, number>;
  is_reviewed: ColumnType<boolean, boolean | undefined, boolean>;
  reviewed_by: string | null;
  published_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface EmergencyChecklistsTable {
  id: Generated<string>;
  guide_id: string;
  sort_order: number;
  item_translations: Record<string, string>;
  is_critical: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: Timestamp;
}

export interface EmergencyContactsTable {
  id: Generated<string>;
  region_id: string | null;
  district_id: string | null;
  service_name_translations: Record<string, string>;
  phone_number: string;
  is_toll_free: ColumnType<boolean, boolean | undefined, boolean>;
  display_order: ColumnType<number, number | undefined, number>;
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface SheltersTable {
  id: Generated<string>;
  region_id: string;
  district_id: string;
  locality_id: string | null;
  name_translations: Record<string, string>;
  address_text: string;
  location_point: string;
  operational_status: ColumnType<
    ShelterOperationalStatus,
    ShelterOperationalStatus | undefined,
    ShelterOperationalStatus
  >;
  capacity_total: number | null;
  capacity_occupied: number | null;
  accessibility_features: string[];
  last_verified_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  verified_by_user_id: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface AlertSourcesTable {
  id: Generated<string>;
  code: string;
  name: string;
  source_type: AlertSourceType;
  is_verified_policy_approved: ColumnType<boolean, boolean | undefined, boolean>;
  auto_publish_allowed: ColumnType<boolean, boolean | undefined, boolean>;
  config_json: Record<string, unknown>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface AlertsTable {
  id: Generated<string>;
  region_id: string;
  source_id: string;
  source_type: AlertSourceType;
  hazard_category: AlertHazardCategory;
  severity: AlertSeverity;
  status: ColumnType<AlertStatus, AlertStatus | undefined, AlertStatus>;
  is_simulated: ColumnType<boolean, boolean | undefined, boolean>;
  official_title: string;
  official_body: string;
  source_language: string;
  author_user_id: string;
  validator_user_id: string | null;
  reviewer_user_id: string | null;
  authorizer_user_id: string | null;
  publisher_user_id: string | null;
  supersedes_alert_id: string | null;
  validated_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  reviewed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  authorized_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  issued_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  expires_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  version: ColumnType<number, number | undefined, number>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface AlertGeographiesTable {
  id: Generated<string>;
  alert_id: string;
  region_id: string;
  district_id: string;
  locality_id: string | null;
  is_simulated: boolean;
  target_polygon: string | null;
}

export interface AlertTranslationsTable {
  id: Generated<string>;
  alert_id: string;
  is_simulated: boolean;
  language_code: string;
  content_tier: AlertTranslationTier;
  translated_title: string;
  translated_body: string;
  safety_instructions: string;
  provenance: AlertTranslationProvenance;
  is_reviewed: ColumnType<boolean, boolean | undefined, boolean>;
  reviewer_user_id: string | null;
  content_version: ColumnType<number, number | undefined, number>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface AlertStatusHistoryTable {
  id: Generated<string>;
  alert_id: string;
  is_simulated: boolean;
  from_status: string | null;
  to_status: string;
  actor_type: 'STAFF_USER' | 'SYSTEM_WORKER';
  actor_user_id: string | null;
  reason: string | null;
  created_at: Timestamp;
}

export interface AudioClipsTable {
  id: Generated<string>;
  target_type: 'PREPAREDNESS_GUIDE' | 'ALERT';
  preparedness_guide_id: string | null;
  alert_id: string | null;
  is_simulated: ColumnType<boolean, boolean | undefined, boolean>;
  language_code: string;
  clip_url: string;
  mime_type: string;
  duration_seconds: number;
  byte_size: number;
  is_reviewed: ColumnType<boolean, boolean | undefined, boolean>;
  reviewed_by: string;
  content_version: ColumnType<number, number | undefined, number>;
  created_at: Timestamp;
}

export interface RequestCategoriesTable {
  code: string;
  name_translations: Record<string, string>;
  default_urgency_weight: number;
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
  sort_order: number;
}

export interface DistressRequestsTable {
  id: Generated<string>;
  reference_code: string;
  client_submission_id: string;
  submitted_by_user_id: string | null;
  region_id: string;
  district_id: string;
  locality_id: string | null;
  is_simulated: ColumnType<boolean, boolean | undefined, boolean>;
  category_code: string;
  status: ColumnType<DistressRequestStatus, DistressRequestStatus | undefined, DistressRequestStatus>;
  affected_count: number;
  effective_affected_count: number;
  water_depth_cm: number | null;
  effective_water_depth_cm: number | null;
  has_medical_need: ColumnType<boolean, boolean | undefined, boolean>;
  has_infant: ColumnType<boolean, boolean | undefined, boolean>;
  has_elderly: ColumnType<boolean, boolean | undefined, boolean>;
  has_mobility_need: ColumnType<boolean, boolean | undefined, boolean>;
  urgency_level: DistressUrgencyLevel;
  effective_urgency_level: DistressUrgencyLevel;
  append_count: ColumnType<number, number | undefined, number>;
  address_text: string | null;
  landmark_text: string | null;
  location_point: string | null;
  gps_accuracy_m: number | null;
  location_source: ColumnType<DistressLocationSource, DistressLocationSource | undefined, DistressLocationSource>;
  gps_captured_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  input_mode: ColumnType<DistressInputMode, DistressInputMode | undefined, DistressInputMode>;
  profile_snapshot_json: Record<string, unknown> | null;
  contact_phone: string | null;
  contact_name: string | null;
  notes: string | null;
  suggested_priority_score: number;
  closed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  retention_anchor_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  anonymized_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface RequestAccessTokensTable {
  id: Generated<string>;
  distress_request_id: string;
  is_simulated: boolean;
  token_hash: string;
  replaces_token_id: string | null;
  expires_at: ColumnType<Date, Date | string, Date | string>;
  revoked_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  failed_attempts: ColumnType<number, number | undefined, number>;
  locked_until: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  last_used_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: Timestamp;
}

export interface DistressRequestUpdatesTable {
  id: Generated<string>;
  distress_request_id: string;
  is_simulated: boolean;
  client_update_id: string;
  sequence_no: number;
  actor_type: DistressUpdateActorType;
  actor_user_id: string | null;
  actor_token_id: string | null;
  update_note: string | null;
  previous_effective_count: number;
  affected_count_delta: ColumnType<number, number | undefined, number>;
  resulting_effective_count: number;
  previous_water_depth_cm: number | null;
  updated_water_depth_cm: number | null;
  previous_urgency: DistressUrgencyLevel | null;
  updated_urgency: DistressUrgencyLevel | null;
  anonymized_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: Timestamp;
}

export interface RequestStatusHistoryTable {
  id: Generated<string>;
  distress_request_id: string;
  is_simulated: boolean;
  from_status: string | null;
  to_status: string;
  actor_type: DistressHistoryActorType;
  actor_user_id: string | null;
  actor_token_id: string | null;
  reason_code: string | null;
  created_at: Timestamp;
}

export interface RequestLocationHistoryTable {
  id: Generated<string>;
  distress_request_id: string;
  is_simulated: boolean;
  previous_point: string | null;
  new_point: string | null;
  actor_type: DistressHistoryActorType;
  actor_user_id: string | null;
  actor_token_id: string | null;
  anonymized_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: Timestamp;
}

export interface IncidentsTable {
  id: Generated<string>;
  incident_code: string;
  region_id: string;
  district_id: string;
  is_simulated: ColumnType<boolean, boolean | undefined, boolean>;
  title: string;
  hazard_category: AlertHazardCategory;
  status: ColumnType<IncidentStatus, IncidentStatus | undefined, IncidentStatus>;
  centroid_point: string | null;
  suggested_priority_score: number;
  effective_priority_score: number;
  priority_band: PriorityBand;
  priority_factors_json: Record<string, unknown>;
  version: ColumnType<number, number | undefined, number>;
  created_by: string;
  resolved_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  closed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface IncidentRequestsTable {
  id: Generated<string>;
  incident_id: string;
  distress_request_id: string;
  region_id: string;
  is_simulated: boolean;
  link_status: ColumnType<
    IncidentRequestLinkStatus,
    IncidentRequestLinkStatus | undefined,
    IncidentRequestLinkStatus
  >;
  linked_by: string;
  linked_at: Timestamp;
  unlinked_by: string | null;
  unlinked_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  unlink_reason: string | null;
}

export interface IncidentRelationshipsTable {
  id: Generated<string>;
  incident_id: string;
  related_incident_id: string;
  region_id: string;
  is_simulated: boolean;
  relationship_type: IncidentRelationshipType;
  similarity_score: string | number;
  suggestion_status: ColumnType<
    SuggestionReviewStatus,
    SuggestionReviewStatus | undefined,
    SuggestionReviewStatus
  >;
  reviewed_by: string | null;
  reviewed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: Timestamp;
}

export interface IncidentVerificationsTable {
  id: Generated<string>;
  incident_id: string;
  is_simulated: boolean;
  verified_by: string;
  verification_method: string;
  notes: string | null;
  verified_at: Timestamp;
}

export interface IncidentStatusHistoryTable {
  id: Generated<string>;
  incident_id: string;
  is_simulated: boolean;
  from_status: string | null;
  to_status: string;
  actor_type: IncidentHistoryActorType;
  actor_user_id: string | null;
  reason_code: string | null;
  created_at: Timestamp;
}

export interface IncidentPriorityHistoryTable {
  id: Generated<string>;
  incident_id: string;
  is_simulated: boolean;
  suggested_score: number;
  effective_score: number;
  priority_band: PriorityBand;
  is_override: boolean;
  override_reason: string | null;
  factors_json: Record<string, unknown>;
  actor_user_id: string;
  created_at: Timestamp;
}

export interface ResourceCategoriesTable {
  id: Generated<string>;
  code: string;
  kind: ResourceCategoryKind;
  name_translations: Record<string, string>;
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
}

export interface ResourcesTable {
  id: Generated<string>;
  region_id: string;
  category_id: string;
  category_kind: ColumnType<ResourceCategoryKind, ResourceCategoryKind | undefined, ResourceCategoryKind>;
  is_simulated: ColumnType<boolean, boolean | undefined, boolean>;
  name: string;
  resource_type: ResourceTypeEnum;
  capabilities_json: string[];
  current_status: ColumnType<ResourceStatus, ResourceStatus | undefined, ResourceStatus>;
  version: ColumnType<number, number | undefined, number>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface ResourceAvailabilityTable {
  id: Generated<string>;
  resource_id: string;
  is_simulated: boolean;
  availability_status: ResourceStatus;
  effective_from: Timestamp;
  effective_until: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  reason: string | null;
  recorded_by: string;
  created_at: Timestamp;
}

export interface ResponseTeamsTable {
  id: Generated<string>;
  region_id: string;
  resource_id: string;
  is_simulated: ColumnType<boolean, boolean | undefined, boolean>;
  team_name: string;
  team_lead_user_id: string;
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface TeamMembersTable {
  id: Generated<string>;
  team_id: string;
  region_id: string;
  is_simulated: boolean;
  user_id: string;
  member_role: TeamMemberRole;
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
  joined_at: Timestamp;
  left_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
}

export interface AssignmentsTable {
  id: Generated<string>;
  incident_id: string;
  region_id: string;
  resource_id: string | null;
  is_simulated: ColumnType<boolean, boolean | undefined, boolean>;
  status: ColumnType<AssignmentStatus, AssignmentStatus | undefined, AssignmentStatus>;
  instructions: string;
  priority_band: PriorityBand;
  assigned_by: string;
  version: ColumnType<number, number | undefined, number>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface AssignmentMembersTable {
  id: Generated<string>;
  assignment_id: string;
  region_id: string;
  is_simulated: boolean;
  user_id: string;
  is_active: ColumnType<boolean, boolean | undefined, boolean>;
  assigned_at: Timestamp;
  revoked_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
}

export interface AssignmentStatusHistoryTable {
  id: Generated<string>;
  assignment_id: string;
  is_simulated: boolean;
  from_status: string | null;
  to_status: string;
  actor_type: AssignmentHistoryActorType;
  actor_user_id: string | null;
  reason_code: string | null;
  created_at: Timestamp;
}

export interface AssignmentHouseholdOutcomesTable {
  id: Generated<string>;
  assignment_id: string;
  incident_id: string;
  distress_request_id: string;
  region_id: string;
  is_simulated: boolean;
  outcome_status: ColumnType<HouseholdOutcomeStatus, HouseholdOutcomeStatus | undefined, HouseholdOutcomeStatus>;
  outcome_notes: string | null;
  anonymized_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  recorded_by_user_id: string;
  recorded_at: Timestamp;
}

export interface FieldUpdatesTable {
  id: Generated<string>;
  assignment_id: string;
  is_simulated: boolean;
  client_update_id: string;
  actor_user_id: string;
  reported_status: string | null;
  progress_note: string | null;
  sync_conflict_status: ColumnType<
    FieldUpdateSyncConflictStatus,
    FieldUpdateSyncConflictStatus | undefined,
    FieldUpdateSyncConflictStatus
  >;
  reviewed_by: string | null;
  reviewed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  anonymized_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  client_recorded_at: Timestamp;
  server_received_at: Timestamp;
}

export interface ResolutionReportsTable {
  id: Generated<string>;
  assignment_id: string;
  is_simulated: boolean;
  summary: string;
  households_assisted_count: number;
  submitted_by: string;
  submitted_at: Timestamp;
}

export interface ResourceInventoryItemsTable {
  id: Generated<string>;
  region_id: string;
  category_id: string;
  category_kind: ColumnType<ResourceCategoryKind, ResourceCategoryKind | undefined, ResourceCategoryKind>;
  is_simulated: ColumnType<boolean, boolean | undefined, boolean>;
  item_name: string;
  unit: string;
  quantity_on_hand: ColumnType<number, number | undefined, number>;
  quantity_reserved: ColumnType<number, number | undefined, number>;
  quantity_available: Generated<number>;
  version: ColumnType<number, number | undefined, number>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface ResourceInventoryMovementsTable {
  id: Generated<string>;
  inventory_item_id: string;
  region_id: string;
  assignment_id: string | null;
  is_simulated: boolean;
  idempotency_key: string;
  endpoint_key: ColumnType<string, string | undefined, string>;
  actor_scope: string;
  movement_type: InventoryMovementType;
  on_hand_delta: number;
  reserved_delta: number;
  resulting_on_hand: number;
  resulting_reserved: number;
  resulting_available: Generated<number>;
  actor_user_id: string;
  notes: string | null;
  created_at: Timestamp;
}

export interface Phase2Database {
  regions: RegionsTable;
  districts: DistrictsTable;
  localities: LocalitiesTable;
  geographic_boundaries: GeographicBoundariesTable;
  audit_outbox: AuditOutboxTable;
  audit_logs: AuditLogsTable;
  idempotency_records: IdempotencyRecordsTable;
  background_jobs: BackgroundJobsTable;
  users: UsersTable;
  roles: RolesTable;
  permissions: PermissionsTable;
  role_permissions: RolePermissionsTable;
  user_roles: UserRolesTable;
  sessions: SessionsTable;
  staff_profiles: StaffProfilesTable;
  volunteer_profiles: VolunteerProfilesTable;
  citizen_profiles: CitizenProfilesTable;
  citizen_saved_locations: CitizenSavedLocationsTable;
  citizen_consent_records: CitizenConsentRecordsTable;
  citizen_recovery_events: CitizenRecoveryEventsTable;
  user_region_assignments: UserRegionAssignmentsTable;
  system_configurations: SystemConfigurationsTable;
  language_resources: LanguageResourcesTable;
  preparedness_guides: PreparednessGuidesTable;
  emergency_checklists: EmergencyChecklistsTable;
  emergency_contacts: EmergencyContactsTable;
  shelters: SheltersTable;
  alert_sources: AlertSourcesTable;
  alerts: AlertsTable;
  alert_geographies: AlertGeographiesTable;
  alert_translations: AlertTranslationsTable;
  alert_status_history: AlertStatusHistoryTable;
  audio_clips: AudioClipsTable;
  request_categories: RequestCategoriesTable;
  distress_requests: DistressRequestsTable;
  request_access_tokens: RequestAccessTokensTable;
  distress_request_updates: DistressRequestUpdatesTable;
  request_status_history: RequestStatusHistoryTable;
  request_location_history: RequestLocationHistoryTable;
  incidents: IncidentsTable;
  incident_requests: IncidentRequestsTable;
  incident_relationships: IncidentRelationshipsTable;
  incident_verifications: IncidentVerificationsTable;
  incident_status_history: IncidentStatusHistoryTable;
  incident_priority_history: IncidentPriorityHistoryTable;
  resource_categories: ResourceCategoriesTable;
  resources: ResourcesTable;
  resource_availability: ResourceAvailabilityTable;
  response_teams: ResponseTeamsTable;
  team_members: TeamMembersTable;
  assignments: AssignmentsTable;
  assignment_members: AssignmentMembersTable;
  assignment_status_history: AssignmentStatusHistoryTable;
  assignment_household_outcomes: AssignmentHouseholdOutcomesTable;
  field_updates: FieldUpdatesTable;
  resolution_reports: ResolutionReportsTable;
  resource_inventory_items: ResourceInventoryItemsTable;
  resource_inventory_movements: ResourceInventoryMovementsTable;
  synchronization_records: SynchronizationRecordsTable;
  notifications: NotificationsTable;
  notification_delivery_logs: NotificationDeliveryLogsTable;
  v_regional_operational_analytics: VRegionalOperationalAnalyticsView;
}

export interface SynchronizationRecordsTable {
  id: Generated<string>;
  client_submission_id: string;
  actor_type: SyncActorType;
  actor_user_id: string | null;
  actor_token_id: string | null;
  distress_request_id: string | null;
  is_simulated: ColumnType<boolean, boolean | undefined, boolean>;
  background_job_id: string | null;
  entity_type: string;
  entity_id: string;
  sync_outcome: SyncOutcomeStatus;
  client_recorded_at: Date | string | null;
  server_synced_at: Timestamp;
}

export interface NotificationsTable {
  id: Generated<string>;
  event_seq: Generated<number>;
  region_id: string | null;
  recipient_user_id: string | null;
  distress_request_id: string | null;
  alert_id: string | null;
  channel: ColumnType<NotificationChannel, NotificationChannel | undefined, NotificationChannel>;
  event_type: string;
  is_simulated: ColumnType<boolean, boolean | undefined, boolean>;
  payload_json: Record<string, unknown>;
  read_at: Date | string | null;
  created_at: Timestamp;
}

export interface NotificationDeliveryLogsTable {
  id: Generated<string>;
  notification_id: string;
  is_simulated: ColumnType<boolean, boolean | undefined, boolean>;
  channel: NotificationChannel;
  delivery_status: NotificationDeliveryStatus;
  attempt_count: ColumnType<number, number | undefined, number>;
  provider_response_code: string | null;
  error_message: string | null;
  attempted_at: Timestamp;
}

export interface VRegionalOperationalAnalyticsView {
  region_id: string;
  region_code: string;
  region_name_en: string;
  is_simulated: boolean;
  distress_total: number;
  distress_open: number;
  distress_closed: number;
  affected_people_open: number;
  incidents_total: number;
  incidents_active: number;
  incidents_closed: number;
  p1_critical_active: number;
  p2_high_active: number;
  resources_available: number;
  resources_assigned: number;
  assignments_active: number;
  assignments_completed: number;
  preserved_conflicts_pending: number;
  alerts_published: number;
}

export type NewAuditOutboxRow = Insertable<AuditOutboxTable>;
export type AuditOutboxRow = Selectable<AuditOutboxTable>;
export type IdempotencyRecordRow = Selectable<IdempotencyRecordsTable>;
