import type { PrimaryRole } from './roles.js';

/**
 * Authoritative Granular Permission Catalogue (04_RBAC_PERMISSION_MATRIX.md §4).
 */
export const PERMISSION_CODES = {
  PREPAREDNESS_READ: 'preparedness:read',
  PREPAREDNESS_MANAGE: 'preparedness:manage',
  SHELTERS_READ: 'shelters:read',
  SHELTERS_UPDATE_STATUS: 'shelters:update_status',
  SHELTERS_MANAGE: 'shelters:manage',
  ALERTS_READ_PUBLIC: 'alerts:read_public',
  ALERTS_AUTHOR: 'alerts:author',
  ALERTS_VALIDATE: 'alerts:validate',
  ALERTS_REVIEW: 'alerts:review',
  ALERTS_AUTHORIZE_PUBLISH: 'alerts:authorize_publish',
  ALERTS_WITHDRAW: 'alerts:withdraw',
  TRANSLATIONS_APPROVE: 'translations:approve',
  DISTRESS_SUBMIT_GUEST: 'distress:submit_guest',
  DISTRESS_TRACK_TOKEN: 'distress:track_token',
  DISTRESS_APPEND_TOKEN: 'distress:append_token',
  DISTRESS_READ_REGION: 'distress:read_region',
  DISTRESS_VERIFY_REGION: 'distress:verify_region',
  INCIDENTS_MANAGE_REGION: 'incidents:manage_region',
  INCIDENTS_OVERRIDE_PRIORITY: 'incidents:override_priority',
  VOLUNTEERS_REVIEW: 'volunteers:review',
  VOLUNTEERS_READ_OPPORTUNITIES: 'volunteers:read_opportunities',
  VOLUNTEERS_EXECUTE_TASK: 'volunteers:execute_task',
  RESOURCES_MANAGE_REGION: 'resources:manage_region',
  INVENTORY_MOVE_REGION: 'inventory:move_region',
  ASSIGNMENTS_DISPATCH: 'assignments:dispatch',
  ASSIGNMENTS_EXECUTE_ASSIGNED: 'assignments:execute_assigned',
  NOTIFICATIONS_READ_OWN: 'notifications:read_own',
  ANALYTICS_READ_REGION: 'analytics:read_region',
  ANALYTICS_READ_PLATFORM: 'analytics:read_platform',
  SIMULATION_READ: 'simulation:read',
  SIMULATION_CREATE: 'simulation:create',
  ADMIN_USERS_MANAGE: 'admin:users_manage',
  ADMIN_ROLES_MANAGE: 'admin:roles_manage',
  ADMIN_REGIONS_MANAGE: 'admin:regions_manage',
  ADMIN_AUDIT_READ: 'admin:audit_read',
  ADMIN_SYSTEM_MANAGE: 'admin:system_manage'
} as const;

export type PermissionCode = (typeof PERMISSION_CODES)[keyof typeof PERMISSION_CODES];

export interface PermissionSeedDefinition {
  code: PermissionCode;
  module: string;
  description: string;
}

export const PERMISSION_DEFINITIONS: readonly PermissionSeedDefinition[] = [
  { code: PERMISSION_CODES.PREPAREDNESS_READ, module: 'preparedness', description: 'Read published preparedness guides and contacts' },
  { code: PERMISSION_CODES.PREPAREDNESS_MANAGE, module: 'preparedness', description: 'Create and review preparedness guides' },
  { code: PERMISSION_CODES.SHELTERS_READ, module: 'preparedness', description: 'Read public shelter directory' },
  { code: PERMISSION_CODES.SHELTERS_UPDATE_STATUS, module: 'preparedness', description: 'Update shelter operational status' },
  { code: PERMISSION_CODES.SHELTERS_MANAGE, module: 'preparedness', description: 'Create and manage shelters in region' },
  { code: PERMISSION_CODES.ALERTS_READ_PUBLIC, module: 'alerts', description: 'Read published non-simulated alerts' },
  { code: PERMISSION_CODES.ALERTS_AUTHOR, module: 'alerts', description: 'Author and edit alert drafts' },
  { code: PERMISSION_CODES.ALERTS_VALIDATE, module: 'alerts', description: 'Validate alert drafts' },
  { code: PERMISSION_CODES.ALERTS_REVIEW, module: 'alerts', description: 'Perform independent peer review of alerts' },
  { code: PERMISSION_CODES.ALERTS_AUTHORIZE_PUBLISH, module: 'alerts', description: 'Authorize and publish alerts' },
  { code: PERMISSION_CODES.ALERTS_WITHDRAW, module: 'alerts', description: 'Withdraw published alerts' },
  { code: PERMISSION_CODES.TRANSLATIONS_APPROVE, module: 'alerts', description: 'Approve reviewed alert translations' },
  { code: PERMISSION_CODES.DISTRESS_SUBMIT_GUEST, module: 'distress', description: 'Submit structured guest distress requests' },
  { code: PERMISSION_CODES.DISTRESS_TRACK_TOKEN, module: 'distress', description: 'Track distress request with guest credential' },
  { code: PERMISSION_CODES.DISTRESS_APPEND_TOKEN, module: 'distress', description: 'Append non-destructive update via token or coordinator' },
  { code: PERMISSION_CODES.DISTRESS_READ_REGION, module: 'distress', description: 'Read distress requests within assigned region' },
  { code: PERMISSION_CODES.DISTRESS_VERIFY_REGION, module: 'distress', description: 'Manage guest tokens and verify regional distress' },
  { code: PERMISSION_CODES.INCIDENTS_MANAGE_REGION, module: 'incidents', description: 'Create, verify, cluster, and update regional incidents' },
  { code: PERMISSION_CODES.INCIDENTS_OVERRIDE_PRIORITY, module: 'incidents', description: 'Override deterministic priority score with reason' },
  { code: PERMISSION_CODES.VOLUNTEERS_REVIEW, module: 'auth', description: 'Verify, reject, or suspend volunteer onboarding' },
  { code: PERMISSION_CODES.VOLUNTEERS_READ_OPPORTUNITIES, module: 'auth', description: 'View regional volunteer opportunities (VERIFIED only)' },
  { code: PERMISSION_CODES.VOLUNTEERS_EXECUTE_TASK, module: 'assignments', description: 'Execute assigned volunteer field tasks (VERIFIED only)' },
  { code: PERMISSION_CODES.RESOURCES_MANAGE_REGION, module: 'resources', description: 'Manage reusable assets and response teams' },
  { code: PERMISSION_CODES.INVENTORY_MOVE_REGION, module: 'resources', description: 'Record regional consumable inventory movements' },
  { code: PERMISSION_CODES.ASSIGNMENTS_DISPATCH, module: 'assignments', description: 'Dispatch, reassign, and cancel regional assignments' },
  { code: PERMISSION_CODES.ASSIGNMENTS_EXECUTE_ASSIGNED, module: 'assignments', description: 'Execute assigned field task updates and outcomes' },
  { code: PERMISSION_CODES.NOTIFICATIONS_READ_OWN, module: 'notifications', description: 'Read own authorized notifications and SSE stream' },
  { code: PERMISSION_CODES.ANALYTICS_READ_REGION, module: 'audit', description: 'Read regional operational analytics' },
  { code: PERMISSION_CODES.ANALYTICS_READ_PLATFORM, module: 'audit', description: 'Read platform-wide analytics (real/simulated separated)' },
  { code: PERMISSION_CODES.SIMULATION_READ, module: 'simulation', description: 'Opt-in visibility of simulated operational records and authorized SSE events' },
  { code: PERMISSION_CODES.SIMULATION_CREATE, module: 'simulation', description: 'Create explicitly flagged simulated operational exercises and drills' },
  { code: PERMISSION_CODES.ADMIN_USERS_MANAGE, module: 'auth', description: 'Provision and manage staff/volunteer user accounts' },
  { code: PERMISSION_CODES.ADMIN_ROLES_MANAGE, module: 'auth', description: 'Assign roles and inspect role permissions' },
  { code: PERMISSION_CODES.ADMIN_REGIONS_MANAGE, module: 'regions', description: 'Create/update regions and regional assignments' },
  { code: PERMISSION_CODES.ADMIN_AUDIT_READ, module: 'audit', description: 'Inspect immutable audit logs and DLQ jobs' },
  { code: PERMISSION_CODES.ADMIN_SYSTEM_MANAGE, module: 'audit', description: 'Manage system configuration and simulated purge' }
];

export const DEFAULT_ROLE_PERMISSIONS: Record<PrimaryRole, readonly PermissionCode[]> = {
  CITIZEN: [
    PERMISSION_CODES.PREPAREDNESS_READ,
    PERMISSION_CODES.SHELTERS_READ,
    PERMISSION_CODES.ALERTS_READ_PUBLIC,
    PERMISSION_CODES.DISTRESS_SUBMIT_GUEST,
    PERMISSION_CODES.DISTRESS_TRACK_TOKEN,
    PERMISSION_CODES.DISTRESS_APPEND_TOKEN
  ],
  VOLUNTEER: [
    PERMISSION_CODES.PREPAREDNESS_READ,
    PERMISSION_CODES.SHELTERS_READ,
    PERMISSION_CODES.SHELTERS_UPDATE_STATUS,
    PERMISSION_CODES.ALERTS_READ_PUBLIC,
    PERMISSION_CODES.VOLUNTEERS_READ_OPPORTUNITIES,
    PERMISSION_CODES.VOLUNTEERS_EXECUTE_TASK,
    PERMISSION_CODES.ASSIGNMENTS_EXECUTE_ASSIGNED,
    PERMISSION_CODES.NOTIFICATIONS_READ_OWN
  ],
  FIELD_RESPONDER: [
    PERMISSION_CODES.PREPAREDNESS_READ,
    PERMISSION_CODES.SHELTERS_READ,
    PERMISSION_CODES.ALERTS_READ_PUBLIC,
    PERMISSION_CODES.ASSIGNMENTS_EXECUTE_ASSIGNED,
    PERMISSION_CODES.NOTIFICATIONS_READ_OWN
  ],
  COORDINATOR: [
    PERMISSION_CODES.PREPAREDNESS_READ,
    PERMISSION_CODES.PREPAREDNESS_MANAGE,
    PERMISSION_CODES.SHELTERS_READ,
    PERMISSION_CODES.SHELTERS_UPDATE_STATUS,
    PERMISSION_CODES.SHELTERS_MANAGE,
    PERMISSION_CODES.ALERTS_READ_PUBLIC,
    PERMISSION_CODES.ALERTS_AUTHOR,
    PERMISSION_CODES.ALERTS_VALIDATE,
    PERMISSION_CODES.ALERTS_REVIEW,
    PERMISSION_CODES.ALERTS_AUTHORIZE_PUBLISH,
    PERMISSION_CODES.ALERTS_WITHDRAW,
    PERMISSION_CODES.TRANSLATIONS_APPROVE,
    PERMISSION_CODES.DISTRESS_READ_REGION,
    PERMISSION_CODES.DISTRESS_VERIFY_REGION,
    PERMISSION_CODES.DISTRESS_APPEND_TOKEN,
    PERMISSION_CODES.INCIDENTS_MANAGE_REGION,
    PERMISSION_CODES.INCIDENTS_OVERRIDE_PRIORITY,
    PERMISSION_CODES.VOLUNTEERS_REVIEW,
    PERMISSION_CODES.VOLUNTEERS_READ_OPPORTUNITIES,
    PERMISSION_CODES.RESOURCES_MANAGE_REGION,
    PERMISSION_CODES.INVENTORY_MOVE_REGION,
    PERMISSION_CODES.ASSIGNMENTS_DISPATCH,
    PERMISSION_CODES.NOTIFICATIONS_READ_OWN,
    PERMISSION_CODES.ANALYTICS_READ_REGION,
    PERMISSION_CODES.SIMULATION_READ,
    PERMISSION_CODES.SIMULATION_CREATE,
    PERMISSION_CODES.ADMIN_AUDIT_READ
  ],
  ADMINISTRATOR: [
    PERMISSION_CODES.PREPAREDNESS_READ,
    PERMISSION_CODES.PREPAREDNESS_MANAGE,
    PERMISSION_CODES.SHELTERS_READ,
    PERMISSION_CODES.SHELTERS_UPDATE_STATUS,
    PERMISSION_CODES.SHELTERS_MANAGE,
    PERMISSION_CODES.ALERTS_READ_PUBLIC,
    PERMISSION_CODES.ALERTS_WITHDRAW,
    PERMISSION_CODES.TRANSLATIONS_APPROVE,
    PERMISSION_CODES.VOLUNTEERS_REVIEW,
    PERMISSION_CODES.VOLUNTEERS_READ_OPPORTUNITIES,
    PERMISSION_CODES.RESOURCES_MANAGE_REGION,
    PERMISSION_CODES.NOTIFICATIONS_READ_OWN,
    PERMISSION_CODES.ANALYTICS_READ_PLATFORM,
    PERMISSION_CODES.SIMULATION_READ,
    PERMISSION_CODES.ADMIN_USERS_MANAGE,
    PERMISSION_CODES.ADMIN_ROLES_MANAGE,
    PERMISSION_CODES.ADMIN_REGIONS_MANAGE,
    PERMISSION_CODES.ADMIN_AUDIT_READ,
    PERMISSION_CODES.ADMIN_SYSTEM_MANAGE
  ]
};
