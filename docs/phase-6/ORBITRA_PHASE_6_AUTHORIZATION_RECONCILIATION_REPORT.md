# ORBITRA — Phase 6 Authorization Model Reconciliation Report (Option B: 34 → 36 Permissions)

**Project:** ORBITRA — *Networked Emergency Response & Action Mobilization*  
**Workspace:** `c:\Users\Lenovo\Documents\Antigravity\Orbitra`  
**Audit Date:** 2026-11-28  
**Authorization Scope:** **Documentation & OpenAPI Reconciliation ONLY** *(Phase 6 Implementation & Phase 7+ Remain NOT AUTHORIZED)*

---

## 1. Owner Decision & Permission Catalogue Expansion

- **Project Owner Decision:** **OPTION B APPROVED.**
- **Before / After Permission Count:** **`34` → `36` Granular Permissions** (strictly `5` primary roles preserved per `DEC-10`: `CITIZEN`, `VOLUNTEER`, `COORDINATOR`, `FIELD_RESPONDER`, `ADMINISTRATOR` — zero extra roles introduced).
- **Exact Two Permissions Added (`docs/phase-1/04_RBAC_PERMISSION_MATRIX.md` §4):**
  1. **`simulation:read`** — Inspect simulated operational records via explicitly opted-in staff queries (`?includeSimulated=true`) and authorized simulated SSE/polling event streams (`OA-08`).
  2. **`simulation:create`** — Create explicitly flagged simulated operational exercises/drills (`isSimulated: true`) on authorized Coordinator paths (`DEC-03`, `Blocker 4`).
- **Four-Way Architectural Separation Achieved:**
  1. `analytics:read_region` / `analytics:read_platform`: Aggregated operational analytics only (`GET /analytics/*`, real vs. simulated separated); never authorize individual simulated operational records or creation.
  2. `simulation:read`: Opt-in simulated visibility; always paired with domain read permission + regional scope; never implies analytics, cross-region, creation, or mutation rights.
  3. `simulation:create`: Simulated creation only; requires Coordinator + CSRF + regional scope + `isSimulated: true`; never implies public simulated intake, real operational creation, read access, or mutation rights.
  4. Domain permissions (`distress:*`, `incidents:*`, `alerts:*`, `resources:*`, etc.): Govern real (`is_simulated = FALSE`) records and domain-specific mutations.

---

## 2. Exact Role Grants for New Permissions (`04_RBAC_PERMISSION_MATRIX.md` §4.1 & §5)

| Role (`DEC-10`) | `simulation:read` | `simulation:create` | Boundary Enforcement |
|---|---|---|---|
| **`COORDINATOR`** | **Granted** *(region-scoped)* | **Granted** *(region-scoped)* | Requires active `user_region_assignments` + domain permission (`distress:*`, `incidents:*`, `alerts:*`, etc.) + `CsrfHeader` on mutations. |
| **`ADMINISTRATOR`** | **Granted** *(domain-gated)* | **Denied** | Retains oversight visibility where domain permissions apply (`alerts:author`, `notifications:read_own`, platform purge `admin:system_manage`), while denied operational distress/incident read/creation. |
| **`CITIZEN` (Guest)** | **Denied** | **Denied** | Public intake (`POST /distress-requests`) forces `isSimulated: false`; guest tracking/append/SSE restricted exclusively to verified `distressRequestId`. |
| **`VOLUNTEER`** | **Denied** | **Denied** | Receives `is_simulated = FALSE` only across opportunities, assignments, and SSE streams (`VERIFIED` gate enforced). |
| **`FIELD_RESPONDER`** | **Denied** | **Denied** | Receives `is_simulated = FALSE` active assigned tasks and SSE streams only. |

---

## 3. Exact Files Modified (Documentation & OpenAPI Only)

1. [ORBITRA_USER_ROLES_AND_PERMISSIONS.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-0/ORBITRA_USER_ROLES_AND_PERMISSIONS.md) — Clarified §2 #7 & §3 matrix rows distinguishing `simulation:read` and `simulation:create` from aggregated analytics (`DEC-03` & `DEC-10` preserved untouched).
2. [04_RBAC_PERMISSION_MATRIX.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-1/04_RBAC_PERMISSION_MATRIX.md) — Expanded §4 from `34` to `36` permissions (`simulation:read`, `simulation:create`), added §4.1 four-way separation & mutation clarification, and updated §5 matrix rows.
3. [05_API_SPECIFICATION.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-1/05_API_SPECIFICATION.md) — Updated §1.4, §1.9, and §2 inventory to separate analytics, simulated read, simulated create, and simulated mutations (preventing unauthorized read-channel responses).
4. [openapi.yaml](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-1/openapi.yaml) — Updated `IncludeSimulatedParam`, `SimulatedDistressCreateRequest`, `POST /coordinator/distress-requests/simulated`, `POST /alerts`, `POST /incidents`, `GET /incidents/{incidentId}/duplicate-suggestions`, `POST /resources`, `POST /teams`, `POST /inventory/items`, `POST /assignments`, `GET /events`, `GET /events/poll`, and `GET /analytics/overview`.
5. [ORBITRA_PHASE_1_COMPLETION_REPORT.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-1/ORBITRA_PHASE_1_COMPLETION_REPORT.md) — Added §8.5 recording Option B (`34 -> 36`) alignment.
6. [ORBITRA_PHASE_5_COMPLETION_REPORT.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-5/ORBITRA_PHASE_5_COMPLETION_REPORT.md) — Added §6 Option B documentation addendum updating simulated alert/SSE target rules to `simulation:read` / `simulation:create` while confirming Phase 5 code stays untouched.
7. [01_BATCH05_DATABASE_SPECIFICATION.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-6/01_BATCH05_DATABASE_SPECIFICATION.md) — Documented DB `is_simulated` parity independence from `36`-permission RBAC grants.
8. [02_BATCH05_MIGRATION_PLAN.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-6/02_BATCH05_MIGRATION_PLAN.md) — Added precondition to update `@orbitra/shared` & Batch 02 `seedRbacAndPlatformConfig` (`34 -> 36`) when implementation begins.
9. [03_GUEST_TOKEN_SECURITY_AND_ANONYMIZATION.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-6/03_GUEST_TOKEN_SECURITY_AND_ANONYMIZATION.md) — Removed `analytics:read_*` from `/revoke-token`; enforced `distress:verify_region` + region + `is_simulated` parity with minimal non-PII `RevokeTokenResponse`.
10. [04_RELATIVE_APPEND_AND_INCIDENT_DESIGN.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-6/04_RELATIVE_APPEND_AND_INCIDENT_DESIGN.md) — Enforced Option B across Coordinator `/append`, `POST /incidents` (`simulation:create` when `isSimulated=true`), simulated incident mutations (domain perms without automatic `simulation:read` prerequisite and without read-channel leaks), and `GET /incidents/{incidentId}/duplicate-suggestions` (`OA-08` `simulation:read`).
11. [05_API_RBAC_AND_TESTING_ALIGNMENT.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-6/05_API_RBAC_AND_TESTING_ALIGNMENT.md) — Updated §1 endpoint table, §2 matrix & reconciliation notes, and §4 acceptance criteria to Option B.
12. [ORBITRA_PHASE_6_COMPLETION_REPORT.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-6/ORBITRA_PHASE_6_COMPLETION_REPORT.md) — Updated completion status, Option B finding `AUD-P6-07`, and pre-implementation conditions.
13. [ORBITRA_PHASE_6_AUTHORIZATION_RECONCILIATION_REPORT.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-6/ORBITRA_PHASE_6_AUTHORIZATION_RECONCILIATION_REPORT.md) *(this report)*.

---

## 4. Endpoint-by-Endpoint Authorization Reconciliation

| Phase | Endpoint | Roles | Domain Permission(s) | Simulation Permission(s) | Scope, `OA-08` & Response Behavior |
|---|---|---|---|---|---|
| **Ph 5** | `POST /alerts` | `[COORDINATOR, ADMINISTRATOR]` | `alerts:author` | `simulation:create` *(when `isSimulated=true`; Coord only)* | `REGION_SCOPED`, `CsrfHeader`; Admin lacks `simulation:create`. |
| **Ph 5** | `GET /coordinator/alerts` | `[COORDINATOR, ADMINISTRATOR]` | `alerts:author` | `simulation:read` *(when `includeSimulated=true`)* | `403` if `?includeSimulated=true` without `simulation:read`; defaults `is_simulated=false`. |
| **Ph 5** | `GET /coordinator/alerts/{alertId}` | `[COORDINATOR, ADMINISTRATOR]` | `alerts:author` | `simulation:read` *(required for sim)* | `OA-08`: returns `404` if simulated without `includeSimulated=true && simulation:read`. |
| **Ph 6** | `POST /distress-requests` | `PUBLIC` (`[]`) | `[]` | **Prohibited** (`isSimulated=false` only) | Rejects `isSimulated=true` (`403 SIMULATION_CREATION_DENIED`). |
| **Ph 6** | `POST /coordinator/distress-requests/simulated` | `[COORDINATOR]` | — | **`simulation:create`** | `REGION_SCOPED`, `CsrfHeader`, strict `isSimulated=true`; analytics & `distress:verify_region` do not substitute. |
| **Ph 6** | `GET /coordinator/distress-requests` | `[COORDINATOR]` | `distress:read_region` | `simulation:read` *(when `includeSimulated=true`)* | Defaults `is_simulated=false`; `403` if `?includeSimulated=true` without `simulation:read`. |
| **Ph 6** | `GET /coordinator/distress-requests/{requestId}` | `[COORDINATOR]` | `distress:read_region` | `simulation:read` *(required for sim)* | `OA-08`: returns `404` before region check if simulated without `includeSimulated=true && simulation:read`. |
| **Ph 6** | `POST /coordinator/distress-requests/{requestId}/revoke-token` | `[COORDINATOR]` | `distress:verify_region` | Not universally required (`is_simulated` DB parity enforced) | `REGION_SCOPED`, `CsrfHeader`; returns minimal `{ revoked, reissued, newTrackingSecret, expiresAt }` (`Cache-Control: no-store`, zero PII read channel). |
| **Ph 6** | `POST /distress-requests/{requestId}/append` | `Guest Token` OR `[COORDINATOR]` | `distress:append_token` | Not universally required (`is_simulated` DB parity enforced) | `OA-01` dual auth; returns minimal delta confirmation (`DistressAppendResponse`, zero household PII read channel). |
| **Ph 6** | `GET /incidents` | `[COORDINATOR]` | `incidents:manage_region` | `simulation:read` *(when `includeSimulated=true`)* | Defaults `is_simulated=false`; `403` if `?includeSimulated=true` without `simulation:read`. |
| **Ph 6** | `POST /incidents` | `[COORDINATOR]` | `incidents:manage_region` | `simulation:create` *(when `isSimulated=true`)* | Enforces matching `region_id` + `is_simulated` across linked requests (`DB-R09`); gates full read representation on `simulation:read`. |
| **Ph 6** | `GET /incidents/{incidentId}` & `GET /incidents/{incidentId}/duplicate-suggestions` | `[COORDINATOR]` | `incidents:manage_region` | `simulation:read` *(required for sim)* | `OA-08`: returns `404` prior to region `403` if simulated without `includeSimulated=true && simulation:read`; suggestions filter strictly by matching `region_id` & `is_simulated`. |
| **Ph 6** | `PATCH /incidents/{id}/status`, `POST /incidents/{id}/verify`, `POST/DELETE /incidents/{id}/requests` | `[COORDINATOR]` | `incidents:manage_region` | Not universally required (`is_simulated` DB parity enforced) | Do not infer `simulation:read`; gate full `IncidentSummary` read projection if `simulation:read` is absent. |
| **Ph 5/6** | `GET /events` & `GET /events/poll` | Staff `[VOL, COORD, RESP, ADMIN]` OR `Guest Token` | Staff: `notifications:read_own` | Staff: `simulation:read` *(for `is_simulated=true` events)* | `VOLUNTEER`/`FIELD_RESPONDER` receive `is_simulated=false` only; Guest tokens see verified own `distressRequestId` only. |
| **Ph 7–9** | `GET /resources*`, `/teams*`, `/inventory*`, `/assignments*` | `COORD` (plus `VOL`/`RESP` on `/assignments*`) | Respective domain read perm | `simulation:read` *(via `IncludeSimulatedParam`)* | `OA-08` `404` on single GETs; `VOLUNTEER`/`FIELD_RESPONDER` lack `simulation:read` (`is_simulated=false` only). |
| **Ph 7** | `POST /resources`, `/teams`, `/inventory/items`, `/assignments` | `[COORDINATOR]` | Domain write perm | `simulation:create` *(when `isSimulated=true`)* | Documented in `openapi.yaml` via `x-conditional-simulation-permissions`. |
| **Ph 9** | `GET /analytics/overview` | `[COORDINATOR, ADMINISTRATOR]` | `analytics:read_region` (Coord) / `analytics:read_platform` (Admin) | `simulation:read` *(if `includeSimulated=true` slice requested)* | Aggregated metrics only (`is_simulated` separated); never exposes individual operational records. |
| **Ph 9** | `POST /admin/simulated-data/purge` | `[ADMINISTRATOR]` | `admin:system_manage` | Admin-only purge (`dryRun` + confirm) | Strictly `WHERE is_simulated = TRUE`, `realOperationalRowsAffected === 0`. |

---

## 5. Phase 5 & Phase 6 Reconciliation Findings + `DEC-03` / `OA-08` Preservation

- **Phase 5 Compatibility Finding:** Existing frozen Phase 5 runtime handlers ([alertsRouter.ts](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/backend/src/modules/alerts/alertsRouter.ts) & [eventsRouter.ts](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/backend/src/modules/alerts/eventsRouter.ts)) check `ANALYTICS_READ_REGION` / `ANALYTICS_READ_PLATFORM` under the pre-Option-B `34`-code `permissions.ts` baseline. Per strict non-code restrictions, Phase 5 code was **not modified**; instead, `ORBITRA_PHASE_5_COMPLETION_REPORT.md` §6 and `openapi.yaml` now target `simulation:read` / `simulation:create`, and updating Phase 5 checks (`ANALYTICS_READ_* -> SIMULATION_READ`) is recorded as a mandatory code-sync task alongside updating `permissions.ts` (`34 -> 36`).
- **Phase 6 Authorization Findings:** Eliminated all reliance on `analytics:read_*` and `distress:verify_region` for simulated distress creation (`POST /coordinator/distress-requests/simulated` uses `simulation:create` exclusively) and simulated visibility (`simulation:read`); explicitly decoupled simulated mutations (`/append`, `/revoke-token`, incident mutations) from universal `simulation:read` prerequisites while enforcing minimal non-PII mutation responses so mutations cannot become unauthorized read channels.
- **`DEC-03` & `OA-08` Preservation Evidence:** Database composite `(id, is_simulated)` and `(id, region_id, is_simulated)` FKs enforce real/simulated isolation independently of RBAC (`DB-02`, `DB-R09`, `DB-R10`); public intake continues rejecting `isSimulated: true` (`403`); single-record staff GETs (including `/incidents/{incidentId}/duplicate-suggestions`) execute `includeSimulated && simulation:read` evaluation before region checks so hidden simulated UUIDs always yield `404 NOT_FOUND` without revealing regional existence.

---

## 6. Static OpenAPI & Consistency Validation Results

Executed programmatic Node + `js-yaml` validation across [openapi.yaml](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-1/openapi.yaml), [04_RBAC_PERMISSION_MATRIX.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-1/04_RBAC_PERMISSION_MATRIX.md), [permissions.ts](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/packages/shared/src/constants/permissions.ts), and reconciled Phase 0/1/5/6 docs:

- `openapiVersion: "3.1.0"`, `paths: 77`, `ops: 92`, `uniqueOpIds: 92`, `dupOpIds: []`, `brokenRefCount: 0`.
- `docPermCount: 36`, `uniqueDocPermCount: 36`, `dupDocPerms: false`, `addedPerms: ["simulation:read", "simulation:create"]` (`sharedCodePermCountUntouched: 34`).
- `invalidPermsVsMatrix: []` (100% of `x-required-permissions` and `x-conditional-simulation-permissions` match the 36-permission matrix).
- `analyticsOnNonAnalytics: []`, `volRespWithSimPerm: []`, `singleGetMissing404: []`, `staleWorkaroundHits: []`.
- `publicDistressSimEnum: [false]`, `simDistressRequiredPerms: ["simulation:create"]`.
- `has0005: false`, `dotEnvExists: false`.

---

## 7. Unresolved Code Preconditions & Scope Confirmation

- **Pending Implementation Preconditions (When Implementation Is Explicitly Authorized):**
  1. Update `packages/shared/src/constants/permissions.ts` (`PERMISSION_CODES`, `PERMISSION_DEFINITIONS`, `DEFAULT_ROLE_PERMISSIONS`), `packages/shared/tests/shared.test.ts` (`34 -> 36`), and Batch 02 `seedRbacAndPlatformConfig`.
  2. Update Phase 5 `alertsRouter.ts` & `eventsRouter.ts` (`ANALYTICS_READ_* -> SIMULATION_READ`) to eliminate runtime analytics coupling.
  3. Add `'newTrackingSecret'` and `'*.newTrackingSecret'` to `PINO_REDACTION_PATHS` in `backend/src/lib/logger.ts`.
  4. Author and verify `0005_batch05_distress_and_incidents` SQL, Phase 6 routes/UI, and Phase 6 tests against provisioned `PostgreSQL 16.4` + `PostGIS 3.4.3`.
- **Non-Modification Confirmation:** **Zero** edits were made to application source code (`packages/shared/src`, `backend/src`, `frontend/src`), **zero** SQL migrations were created (`0005` absent), **zero** SQL or seed changes were executed, **zero** Phase 5 source files were edited, **zero** Git operations (`init`/`commit`/`push`) occurred, and **no** Phase 6 implementation or Phase 7+ work was started.

---

## 8. Final Verdict

- **Specification Sign-Off Status:** **PHASE 6 SPECIFICATIONS ARE READY FOR PROJECT OWNER SIGN-OFF** *(under the approved Option B `36`-permission model)*.
- **Implementation Status:** **PHASE 6 IMPLEMENTATION AND PHASE 7+ REMAIN NOT AUTHORIZED** *(awaiting explicit Project Owner approval to proceed).*
