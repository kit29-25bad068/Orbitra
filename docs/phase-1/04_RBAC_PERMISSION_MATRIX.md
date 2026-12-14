# 04 — ORBITRA Authentication, Roles & RBAC Permission Matrix

**Project:** ORBITRA  
**Phase:** Phase 1 — Architecture & Engineering Specifications  
**Scope:** Area D — Authentication, Authorization, Five Primary Roles & Governance  
**Document Status:** Phase 1 Specification

---

## 1. Strictly Five Primary Roles (`DEC-10`)

ORBITRA defines **exactly five** primary roles in `roles.code`. No sixth primary role is created:

1. **`CITIZEN`** — Guest emergency information & distress reporting (no registration required in MVP per `DEC-04`).
2. **`VOLUNTEER`** — Self-registered community responder governed by mandatory verification lifecycle (`REGISTERED → PENDING_VERIFICATION → VERIFIED / REJECTED → SUSPENDED`).
3. **`COORDINATOR`** — Region-scoped operational command lead (`user_region_assignments`); cross-region UI deferred (`DEC-05`).
4. **`FIELD_RESPONDER`** — Assignment-scoped field execution personnel.
5. **`ADMINISTRATOR`** — Platform configuration, staff/role provisioning, region/language governance, retention, and audit oversight.

---

## 2. Authentication, Session & Recovery Flows

### 2.1 Guest Citizen Flow (`DEC-04`, `Correction C`)
- **Distress Submission:** No login cookie required. Client sends `POST /api/v1/distress-requests` with `Idempotency-Key: <client_submission_id>`. Server returns `{ requestId, referenceCode, trackingSecret, expiresAt }`.
- **Tracking:** Client sends `POST /api/v1/distress-requests/track` with `{ referenceCode, trackingSecret }` in JSON body (never URL query strings). After 5 consecutive failed attempts on a reference code, token validation throttles exponentially (`locked_until`).
- **Token Expiry & Revocation:** Default expiry 30 days after incident closure (configurable). Coordinators/Admins can revoke compromised tokens (`POST /api/v1/coordinator/distress-requests/{requestId}/revoke-token`) and re-issue a fresh credential after out-of-band phone verification.

### 2.2 Staff & Volunteer Authentication Flow
- **Staff Provisioning:** Coordinators, Field Responders, and Administrators are provisioned by an `ADMINISTRATOR` (`POST /api/v1/admin/users`) via secure invite/reset-token activation; there is no public self-signup for privileged staff roles.
- **Volunteer Registration (`Correction F`):** Public registration (`POST /api/v1/volunteers/register`) creates `users` + `volunteer_profiles` in `REGISTERED` state, transitioning to `PENDING_VERIFICATION` upon submitting skills/availability/region preference. **Zero operational permissions are active until an authorized Coordinator or Administrator transitions the volunteer to `VERIFIED`.**
- **Session Lifecycle:**
  - `POST /api/v1/auth/login`: Verifies Argon2id password hash; locks account temporarily after 5 consecutive failures (`15 min`); inserts hashed session + CSRF secret into `sessions`; sets `HttpOnly; Secure; SameSite=Lax; Path=/api/v1` cookie (`orb_sid`) and returns CSRF token.
  - **Timeouts:** Idle timeout `8 hours` (`idle_expires_at` sliding on active authenticated API requests); absolute maximum lifetime `24 hours`.
  - **Revocation:** `POST /api/v1/auth/logout`, password reset, or Admin account suspension (`SUSPENDED`/`DEACTIVATED`) sets `sessions.revoked_at = now()`, immediately invalidating REST requests, SSE streams, and queued offline sync replays (`401`/`403`).
- **Password Recovery:** `POST /api/v1/auth/password/forgot` generates a 15-minute single-use hashed recovery token (delivered via configured operational channel / admin-assisted reset in MVP) and `POST /api/v1/auth/password/reset` revokes all active sessions upon completion.

---

## 3. Seven-Dimension Backend Authorization Guard

Every protected REST endpoint and SSE stream runs a central authorization policy guard evaluating:
1. **Identity:** Valid `sessions` cookie (with CSRF header on non-GET) OR valid hashed `request_access_tokens` credential.
2. **Role & Account Status:** User `account_status === 'ACTIVE'` and role in `user_roles`.
3. **Volunteer Gate (`DEC-10`, `Correction F`):** If role is `VOLUNTEER`, operational actions require `verification_status === 'VERIFIED'`.
4. **Granular Permission (`permissions.code`):** Role holds the endpoint's required permission string.
5. **Region Scope (`DEC-05`):** For regional staff (`COORDINATOR`, `VOLUNTEER`), target record's `region_id` MUST exist in caller's active `user_region_assignments`.
6. **Assignment / Ownership Scope:** For `FIELD_RESPONDER`, target `assignment_id` / `distress_request_id` MUST belong to an active `assignment_members` row (`is_active = TRUE`) on a non-terminal assignment (`ASSIGNED`, `ACCEPTED`, `IN_PROGRESS`).
7. **Operational Status & Simulation Mode (`DEC-03`):** Coordinator alerts require `author_user_id != reviewer_user_id` and `author_user_id != publisher_user_id` (`DEC-06`). Simulated endpoints/queries enforce `is_simulated` separation.

---

## 4. Granular Permission Catalogue (`permissions.code` — `36` Canonical Permissions)

Per approved **Project Owner Option B Decision** (expanding the catalogue from `34` to `36` permissions while preserving strictly the **five primary roles** under `DEC-10`):

- **Preparedness & Shelters (`RDM-06`):** `preparedness:read`, `preparedness:manage`, `shelters:read`, `shelters:update_status`, `shelters:manage`
- **Alerts & Localization (`DEC-06`, `Correction H`):** `alerts:read_public`, `alerts:author`, `alerts:validate`, `alerts:review`, `alerts:authorize_publish`, `alerts:withdraw`, `translations:approve`
- **Distress & Incidents (`DEC-09`, `Correction D`):** `distress:submit_guest`, `distress:track_token`, `distress:append_token`, `distress:read_region`, `distress:verify_region`, `incidents:manage_region`, `incidents:override_priority`
- **Resources, Volunteers & Ops (`Correction E`, `F`):** `volunteers:review`, `volunteers:read_opportunities`, `volunteers:execute_task`, `resources:manage_region`, `inventory:move_region`, `assignments:dispatch`, `assignments:execute_assigned`
- **Notifications, Analytics & Admin (`DEC-03`, `DEC-12`):** `notifications:read_own`, `analytics:read_region` *(aggregated regional metrics only)*, `analytics:read_platform` *(aggregated platform metrics only, real/simulated separated)*, `admin:users_manage`, `admin:roles_manage`, `admin:regions_manage`, `admin:audit_read`, `admin:system_manage`
- **Simulation Governance (`DEC-03`, `OA-08` — Option B):** `simulation:read`, `simulation:create`

### 4.1 Orthogonal Separation of Analytics, Simulation & Domain Permissions
- **`simulation:read`** *(Default grants: `COORDINATOR` [region-scoped], `ADMINISTRATOR` [subject to endpoint-specific domain permissions]; Denied: `CITIZEN`, `VOLUNTEER`, `FIELD_RESPONDER`):* Authorizes opt-in visibility (`?includeSimulated=true`) of simulated operational records and authorized simulated SSE/polling events **only when combined with the endpoint's domain read permission** and caller's region assignment. Without both `?includeSimulated=true` and `simulation:read`, simulated single-record lookups MUST return `404 NOT_FOUND` (`OA-08`). Never grants analytics access, cross-region access, creation rights, or mutation rights.
- **`simulation:create`** *(Default grants: `COORDINATOR` [region-scoped] only; Denied: `ADMINISTRATOR`, `CITIZEN`, `VOLUNTEER`, `FIELD_RESPONDER`):* Authorizes creation of explicitly flagged simulated operational exercises/drills (`isSimulated: true`) via authenticated Coordinator session + CSRF + active region assignment on dedicated/explicit simulated creation paths. Never authorizes public simulated submissions, real operational record creation, simulated read access, or simulated record mutation.
- **`analytics:read_region` / `analytics:read_platform`:** Strictly authorize reading aggregated regional or platform analytics (`GET /analytics/*`) with real vs. simulated totals separated. Neither permission authorizes reading, creating, or mutating individual simulated distress requests, incidents, alerts, or other operational records, and neither may substitute for `simulation:read` or `simulation:create`.
- **Simulated Mutation Rule:** `simulation:read` is **not** a universal prerequisite for modifying simulated records. Every simulated mutation requires the relevant domain mutation permission, role, regional scope, and DB `is_simulated` parity (`simulation:create` applies only when creating new simulated records). Mutation rights are never inferred from `simulation:read`, read rights are never inferred from mutation permissions, and mutation responses must not expose an unauthorized simulated-record read channel.

---

## 5. Endpoint-Level RBAC Permission Matrix

**Legend:** `Public` = Unauthenticated allowed | `Token` = Valid `request_access_tokens` only | `Region` = Assigned `region_id` only | `Task` = Active assigned task only | `VerVol` = `VERIFIED` Volunteer in region | `NonAuthor` = Must differ from `author_user_id` | `—` = Denied (`401`/`403`)

| Endpoint Group / Action | Citizen (Guest) | Volunteer (Pending / Rejected / Suspended) | Volunteer (`VERIFIED`) | Field Responder | Coordinator | Administrator |
|---|---|---|---|---|---|---|
| `GET /health/*` | Public | Public | Public | Public | Public | Public |
| `POST /auth/login`, `/password/*` | Public | Public | Public | Public | Public | Public |
| `POST /auth/logout`, `GET /auth/session` | — | Self | Self | Self | Self | Self |
| `POST /volunteers/register` | Public | — | — | — | — | — |
| `GET/PATCH /volunteers/me` | — | Self | Self | — | — | — |
| `GET /volunteers/opportunities` | — | **— (`403`)** | VerVol (Region) | — | Region | All |
| `GET /preparedness/*`, `GET /shelters` | Public | Public | Public | Public | Public | Public |
| `PATCH /shelters/:id/status` | — | **— (`403`)** | VerVol (`shelters:update_status` scoped) | — | Region | All |
| `POST/PATCH /preparedness/*`, `POST /shelters` | — | — | — | — | Region (if perm) | All |
| `GET /alerts` (Public published non-simulated only) | Public | Public | Public | Public | Public | Public |
| `GET /coordinator/alerts*` (Lifecycle + optional simulated) | — | — | — | — | Region (`alerts:author`; `+ simulation:read` if `includeSimulated=true`) | All (`alerts:author`; `+ simulation:read` if `includeSimulated=true`) |
| `POST /alerts`, `PATCH /alerts/:id` | — | — | — | — | Region (`alerts:author`; `+ simulation:create` on `POST` if `isSimulated=true`) | If permitted (`simulation:create` denied) |
| `POST /alerts/:id/validate`, `/submit-review` | — | — | — | — | Region (`alerts:validate`) | If permitted |
| `POST /alerts/:id/review` | — | — | — | — | Region + **NonAuthor** | If perm + **NonAuthor** |
| `POST /alerts/:id/authorize` | — | — | — | — | Region + **NonAuthor & NonReviewer** | If perm + **NonAuthor & NonReviewer** |
| `POST /alerts/:id/publish` | — | — | — | — | Region + **NonAuthor** | If perm + **NonAuthor** |
| `POST /alerts/:id/withdraw`, `/supersede` | — | — | — | — | Region | All |
| `POST /translations/approve` | — | — | — | — | Region (if perm) | All |
| `POST /distress-requests` (`isSimulated=false` only) | Public (Idemp.) | Public | Public | — | Region (on-behalf, `false` only) | — |
| `POST /coordinator/distress-requests/simulated` | — | — | — | — | Region (`simulation:create` + CSRF) | — |
| `POST /distress-requests/track` | Token | Token | Token | — | Region (via Coord GET) | — |
| `POST /distress-requests/:id/append` | Token (`DEC-09`) | — | — | — | Region (`distress:append_token` + CSRF; `is_simulated` parity) | — |
| `GET /coordinator/distress-requests*` | — | — | — | — | Region (`distress:read_region`; `+ simulation:read` if `includeSimulated=true`; `OA-08` `404`) | — (Audited break-glass only) |
| `POST /coordinator/distress-requests/:id/revoke-token` | — | — | — | — | Region (`distress:verify_region` + CSRF; `is_simulated` parity) | — |
| `POST/GET/PATCH /incidents*` | — | — | — | — | Region (`incidents:manage_region`; `+ simulation:create` on `POST` if `isSimulated`; `+ simulation:read` on `GET` if `includeSimulated=true`) | — |
| `POST /incidents/:id/priority-review` | — | — | — | — | Region | — |
| `GET/POST/PATCH /resources*`, `/inventory*`, `/teams*` | — | — | — | — | Region (`+ simulation:create` on `POST` if `isSimulated`; `+ simulation:read` on `GET` if `includeSimulated=true`) | Categories/Global |
| `POST /assignments`, `/reassign`, `/cancel` | — | — | — | — | Region (`+ simulation:create` on `POST` if `isSimulated`) | — |
| `GET /assignments` | — | — | Task (`is_simulated=false` only) | Task (`is_simulated=false` only) | Region (`+ simulation:read` if `includeSimulated=true`) | — |
| `POST /assignments/:id/accept`, `/decline`, `/field-updates`, `/complete` | — | — | Task (Active) | Task (Active) | — | — |
| `POST /assignments/:id/conflict-notes/:updateId/resolve` | — | — | — | — | Region | — |
| `POST /coordinator/volunteers/:id/verify` | — | — | — | — | Region (if perm) | All |
| `GET /events` (SSE) & `/events/poll`, `/notifications` | Token (`X-Reference-Code` + Bearer; own `distressRequestId` only) | Self (`/notifications`) | Self + Region (`is_simulated=false` only) | Self + Task (`is_simulated=false` only) | Self + Region (`+ simulation:read` for `is_simulated=true` events) | Self + Platform (`+ simulation:read` for `is_simulated=true` events) |
| `GET /analytics/*` | — | — | — | — | Region (`analytics:read_region`; aggregated only, `is_simulated` separated) | Platform (`analytics:read_platform`; aggregated only, `is_simulated` separated) |
| `GET/POST/PATCH /admin/*`, `/audit-logs`, `/admin/simulated-data/purge` | — | — | — | — | Limited regional ops audit only (`GET /admin/audit-logs`) | All (Purge Admin-only + confirm) |

---

## 6. Two-Person Alert Control Enforcement (`DEC-06`, `DB-03`, `API-03`)
- An alert's `author_user_id` cannot execute `REVIEW`, `AUTHORIZE`, or `PUBLISH`.
- Furthermore, `authorizer_user_id` cannot equal `reviewer_user_id`, ensuring independent review and authorization before publication (`PUBLISHED`).

---

## 7. Citizen Profile & Quick Emergency RBAC Addendum (2026-12-14, `DEC-04-ADD`)

- **Five Roles & 36 Permissions Preserved (`DEC-10`):** No new primary role or bypass of the 36-permission catalogue is introduced; `CITIZEN` keeps its 6 baseline permissions (`preparedness:read`, `shelters:read`, `alerts:read_public`, `distress:submit_guest`, `distress:track_token`, `distress:append_token`).
- **Role-Isolated Endpoints:** `/api/v1/citizens/me/*` enforces `allowedRoles: ['CITIZEN']`, CSRF validation on mutations, strict `user_id = principal.userId` ownership filtering, and `Cache-Control: no-store`. Staff roles (`VOLUNTEER`, `COORDINATOR`, `FIELD_RESPONDER`, `ADMINISTRATOR`) cannot call `/api/v1/citizens/me/*`, and `CITIZEN` accounts receive `403` on staff/admin/coordinator/volunteer endpoints.
- **Administrator-Assisted Recovery:** `GET /api/v1/admin/citizens/recovery-requests` and `POST /api/v1/admin/citizens/:userId/recovery-token` require `ADMINISTRATOR` (`ADMIN_USERS_MANAGE`) + CSRF + documented verification method/notes, setting `users.must_change_password = true` until reset/rotated.
