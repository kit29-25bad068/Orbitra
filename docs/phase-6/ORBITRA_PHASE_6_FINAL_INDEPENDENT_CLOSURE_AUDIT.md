# ORBITRA — Phase 6 Final Independent Documentation Closure Audit

**Role:** Independent Principal Security Auditor  
**Project:** ORBITRA — *Networked Emergency Response & Action Mobilization*  
**Workspace:** `c:\Users\Lenovo\Documents\Antigravity\Orbitra`  
**Audit Date:** 2026-11-28  
**Audit Scope:** Read-only independent verification of final Phase 0, Phase 1, Phase 5, and Phase 6 documentation and `openapi.yaml` against the approved Option B (`34 → 36` permissions) authorization model *(zero files edited beyond this report; zero code, SQL, or DB mutations)*

**Final Verdict:** **`READY WITH EXPLICIT CONDITIONS`**

---

## 1. Executive Summary

Independent inspection of the actual on-disk Phase 0, Phase 1, Phase 5, and Phase 6 specifications confirms that the **Option B (`34 → 36` permissions)** reconciliation eliminates the prior privilege coupling between analytics access (`analytics:read_region` / `analytics:read_platform`), simulated operational visibility (`simulation:read`), simulated operational drill creation (`simulation:create`), and domain operations. Core `DEC-03` real/simulated isolation, `DEC-10` five-role governance, `OA-08` `404` concealment, and guest-token least privilege are preserved coherently across all documentation layers.

Two minor documentation/OpenAPI schema ambiguities were identified alongside expected pre-implementation runtime deltas (frozen `34`-code runtime baseline in `@orbitra/shared` and Phase 5 handlers):

1. **`AMBIGUOUS` (Phase 6 Incident Mutation Response Schema):** `05_API_RBAC_AND_TESTING_ALIGNMENT.md` (§1 rows 9, 11, 12) and `04_RELATIVE_APPEND_AND_INCIDENT_DESIGN.md` (§2.1 line 55) specify returning minimal operational ack fields (`{ id, status, version }`) when a simulated incident mutation caller lacks `simulation:read`, whereas `openapi.yaml` (`POST /incidents` `"201"`, `PATCH /incidents/{incidentId}/status` `"200"`, `POST /incidents/{incidentId}/verify` `"200"`) currently types responses strictly as `$ref: "#/components/schemas/IncidentSummary"` (12 required fields).
2. **`AMBIGUOUS` (Phase 9 Analytics OpenAPI `ADMINISTRATOR` Permission Expression):** `openapi.yaml` (`GET /analytics/overview`, line 3789) sets `x-required-permissions: [analytics:read_region]` while putting `analytics:read_platform` inside `x-conditional-simulation-permissions.adminPlatformRolePermission`. Because `ADMINISTRATOR` holds `analytics:read_platform` (not `analytics:read_region`), automated policy guards evaluating `x-required-permissions` conjunctively would reject `ADMINISTRATOR` unless `anyOf` semantics are declared.
3. **Expected Pre-Implementation Code Deltas (Frozen Per Scope Rules):** `packages/shared/src/constants/permissions.ts` (`34` codes), `backend/src/modules/alerts/alertsRouter.ts` / `notifications/eventsRouter.ts` (`ANALYTICS_READ_*` placeholder checks), and `backend/src/lib/logger.ts` (`newTrackingSecret` / `*.newTrackingSecret` redaction paths) remain untouched pending Phase 6 implementation authorization.

---

## 2. Independent Verification Matrix (`Checks 1–12`)

### Check 1 — All 36 Permission Definitions & Five Primary Roles (`DEC-10`)
- **Exact File & Section:** `docs/phase-1/04_RBAC_PERMISSION_MATRIX.md` §1 (lines 10–18) & §4 (lines 53–62); `docs/phase-0/ORBITRA_USER_ROLES_AND_PERMISSIONS.md` §1 (line 12).
- **Expected Authorization Behavior:** Strictly five primary roles (`CITIZEN`, `VOLUNTEER`, `COORDINATOR`, `FIELD_RESPONDER`, `ADMINISTRATOR`) and exact 36 unique permission codes (`34` prior codes + `simulation:read` + `simulation:create`).
- **Actual Documented Behavior:** Five roles unchanged; §4 explicitly enumerates all 36 unique permission codes (`5` Preparedness/Shelters + `7` Alerts/Localization + `7` Distress/Incidents + `7` Resources/Volunteers/Ops + `8` Notifications/Analytics/Admin + `2` Simulation Governance = `36`, zero duplicates). Note: `packages/shared/src/constants/permissions.ts` remains frozen at `34` codes until implementation authorization.
- **Status:** **`PASS`** *(Specs)* / *(Code intentionally deferred)*
- **Security Impact if Not Compliant:** Unsynced `PERMISSION_CODES` during implementation would cause runtime `403` / typecheck failures until `permissions.ts` and Batch 02 seeders are updated from `34 -> 36`.

---

### Check 2 — Exact Role Grants for `simulation:read` and `simulation:create`
- **Exact File & Section:** `docs/phase-1/04_RBAC_PERMISSION_MATRIX.md` §4.1 (lines 64–66) & §5 (lines 88–111); `docs/phase-0/ORBITRA_USER_ROLES_AND_PERMISSIONS.md` §3 (lines 72–73).
- **Expected Authorization Behavior:**
  - `simulation:read`: granted to `COORDINATOR` (region-scoped) and `ADMINISTRATOR` (domain-gated); denied to `CITIZEN`, `VOLUNTEER`, `FIELD_RESPONDER`.
  - `simulation:create`: granted to `COORDINATOR` (region-scoped) only; denied to `ADMINISTRATOR`, `CITIZEN`, `VOLUNTEER`, `FIELD_RESPONDER`.
- **Actual Documented Behavior:** Matches verbatim across `04_RBAC_PERMISSION_MATRIX.md` §4.1/§5 and `ORBITRA_USER_ROLES_AND_PERMISSIONS.md` §3 (`POST /alerts` row 89 explicitly marks `ADMINISTRATOR` as `simulation:create denied`; `POST /coordinator/distress-requests/simulated` row 97 marks only `COORDINATOR`; `GET /assignments` row 106 & `/events` row 110 restrict `VOLUNTEER` and `FIELD_RESPONDER` to `is_simulated=false only`).
- **Status:** **`PASS`**
- **Security Impact if Not Compliant:** Granting `simulation:create` to `ADMINISTRATOR` or `simulation:read` to responders/volunteers would violate separation of governance vs. drills or expose simulated operational workflows in field views.

---

### Check 3 — OpenAPI Security Requirements vs. Authoritative RBAC Matrix
- **Exact File & Section / OpenAPI Operations:** `docs/phase-1/openapi.yaml` (`92` operations across `77` paths) vs. `docs/phase-1/04_RBAC_PERMISSION_MATRIX.md` §5; specifically `POST /alerts` (line 2021), `GET /coordinator/alerts*` (lines 2101–2160), `POST /coordinator/distress-requests/simulated` (line 2547), `GET /coordinator/distress-requests*` (lines 2595–2650), `GET/POST /incidents` & `GET /incidents/{incidentId}*` (lines 2685–2875), `GET/POST /resources*`, `/teams*`, `/inventory*`, `/assignments*` (lines 2990–3390), `GET /events*` (lines 3712–3770), `GET /analytics/overview` (line 3782), `POST /admin/simulated-data/purge` (line 3908+).
- **Expected Authorization Behavior:** Every simulated-data operation aligns 1:1 across `x-required-roles`, `x-required-permissions`, `x-conditional-simulation-permissions`, `IncludeSimulatedParam`, response schemas, and `04_RBAC_PERMISSION_MATRIX.md` §5.
- **Actual Documented Behavior:**
  - All Phase 5/6/7 `IncludeSimulatedParam` descriptions, `POST /coordinator/distress-requests/simulated` (`x-required-permissions: [simulation:create]`), `POST /alerts`, `POST /incidents`, `POST /resources`, `POST /teams`, `POST /inventory/items`, `POST /assignments`, and `GET /events*` match `04_RBAC_PERMISSION_MATRIX.md` §4.1 & §5.
  - **Two minor schema/metadata ambiguities noted:**
    1. `POST /incidents`, `PATCH /incidents/{incidentId}/status`, and `POST /incidents/{incidentId}/verify` declare strict `IncidentSummary` responses in `openapi.yaml` rather than a `oneOf` minimal ack for callers mutating simulated incidents without `simulation:read` (see Check 6).
    2. `GET /analytics/overview` (`openapi.yaml` line 3789) sets `x-required-permissions: [analytics:read_region]` while listing `ADMINISTRATOR` (`analytics:read_platform`) under `x-conditional-simulation-permissions.adminPlatformRolePermission` (see Check 4 & Check 7).
- **Status:** **`AMBIGUOUS`** *(Phase 6 specs consistent conceptually; 2 OpenAPI schema/metadata refinements identified)*
- **Security Impact if Not Compliant:** An OpenAPI contract validator or generated server middleware could either reject `ADMINISTRATOR` on `/analytics/overview` or fail schema validation if returning stripped minimal acks instead of `IncidentSummary`.

---

### Check 4 — Analytics Permissions Scope (`analytics:read_region` & `analytics:read_platform`)
- **Exact File & Section / OpenAPI Operations:** `04_RBAC_PERMISSION_MATRIX.md` §4 (line 61), §4.1 (line 67), §5 (line 111); `05_API_SPECIFICATION.md` §1.4 (line 38), §2 (line 132); `docs/phase-1/openapi.yaml` (`GET /analytics/overview`, lines 3782–3806); `docs/phase-6/05_API_RBAC_AND_TESTING_ALIGNMENT.md` §2 (lines 53, 55).
- **Expected Authorization Behavior:** `analytics:read_region` and `analytics:read_platform` authorize aggregated analytics only (`GET /analytics/*`), never authorizing access to individual simulated operational records or substituting for `simulation:read`/`simulation:create`.
- **Actual Documented Behavior:** `04_RBAC_PERMISSION_MATRIX.md` §4.1, `05_API_SPECIFICATION.md` §1.4, and `openapi.yaml` `IncludeSimulatedParam` explicitly prohibit analytics permissions from substituting for `simulation:read` or `simulation:create`. Zero non-analytics endpoints in `openapi.yaml` reference `analytics:*` permissions. On `GET /analytics/overview`, accessing simulated aggregate slices via `?includeSimulated=true` additionally enforces `simulation:read` while keeping real/simulated totals separate.
- **Status:** **`PASS`** *(with minor note that `GET /analytics/overview` `x-required-permissions` should clarify `[analytics:read_region]` OR `[analytics:read_platform]` cleanly in Phase 9)*
- **Security Impact if Not Compliant:** Conflating analytics with simulation would grant analytics-holding custom roles unauthorized access to simulated household distress PII or drill creation.

---

### Check 5 — Simulated Creation Authorization (`simulation:create` + Domain + Role + Region)
- **Exact File & Section / OpenAPI Operations:** `04_RBAC_PERMISSION_MATRIX.md` §4.1 (line 66) & §5 (lines 89, 97, 102, 104, 105); `05_API_SPECIFICATION.md` §1.4 (lines 40, 45); `openapi.yaml` (`POST /coordinator/distress-requests/simulated` lines 2547–2565, `POST /incidents` lines 2714–2733, `POST /alerts` lines 2019–2037, `POST /resources`, `POST /teams`, `POST /inventory/items`, `POST /assignments`, `PublicDistressCreateRequest` line 575).
- **Expected Authorization Behavior:** Simulated creation requires `COORDINATOR` role, active regional assignment, CSRF protection, domain creation permission where shared (`incidents:manage_region`, `alerts:author`, etc.), `simulation:create`, and strict `isSimulated: true`; public intake rejects `isSimulated: true`.
- **Actual Documented Behavior:** Verified across every documented simulated creation operation in `openapi.yaml` and `04`/`05`/`05_API_RBAC_AND_TESTING_ALIGNMENT.md`: `POST /distress-requests` enforces `PublicDistressCreateRequest.isSimulated.enum = [false]` (`403 SIMULATION_CREATION_DENIED`); `POST /coordinator/distress-requests/simulated` requires `[COORDINATOR]` + `[simulation:create]` + `REGION_SCOPED` + `CsrfHeader`; `POST /incidents` (and `POST /alerts`, `/resources`, `/teams`, `/inventory/items`, `/assignments`) enforce their domain permission + conditional `simulation:create` when `isSimulated === true`.
- **Status:** **`PASS`**
- **Security Impact if Not Compliant:** Missing `simulation:create` would allow `ADMINISTRATOR` or any citizen/real-only Coordinator to inject fake training emergencies into operational pipelines.

---

### Check 6 — Simulated Mutations Without Universal `simulation:read` & Response Non-Leakage
- **Exact File & Section / OpenAPI Operations:** `04_RBAC_PERMISSION_MATRIX.md` §4.1 (line 68); `05_API_SPECIFICATION.md` §1.4 (line 44); `docs/phase-6/03_GUEST_TOKEN_SECURITY_AND_ANONYMIZATION.md` §1.2 (line 28); `docs/phase-6/04_RELATIVE_APPEND_AND_INCIDENT_DESIGN.md` §1.2 (line 18) & §2.1 (line 55); `docs/phase-6/05_API_RBAC_AND_TESTING_ALIGNMENT.md` §1 (rows 3, 7, 9, 11, 12, 14, 15) & §2 (line 54); `openapi.yaml` (`DistressAppendResponse`, `RevokeTokenResponse`, `GenericMessageResponse`, `IncidentSummary`).
- **Expected Authorization Behavior:** Simulated mutations enforce domain mutation permissions + role + region + DB `is_simulated` parity without universally requiring `simulation:read`; mutation responses must never expose an unauthorized simulated-record read channel.
- **Actual Documented Behavior:**
  - **Distress `/append`, `/revoke-token`, and `/incidents/{id}/requests` link/unlink:** `PASS`. `DistressAppendResponse`, `RevokeTokenResponse`, and `GenericMessageResponse` return strictly minimal confirmation/receipt schemas without `CoordinatorDistressDetail` PII or read projections.
  - **Incident `POST /incidents`, `PATCH /incidents/{id}/status`, `POST /incidents/{id}/verify`:** `04` §2.1 (line 55) & `05_API_RBAC_AND_TESTING_ALIGNMENT.md` (§1 rows 9, 11, 12) explicitly specify gating full `IncidentSummary` read fields (`title`, `hazardCategory`, priority scores) behind `simulation:read` and returning minimal `{ id, status, version }` acks otherwise; **however**, `openapi.yaml` currently defines `"200"`/`"201"` on those three routes strictly as `$ref: "#/components/schemas/IncidentSummary"` (12 required fields), creating a schema contract ambiguity if minimal ack JSON is emitted.
- **Status:** **`AMBIGUOUS`** *(Compliant on `/append`, `/revoke-token`, `/requests`; minor OpenAPI `oneOf` `IncidentMutationAck` vs `IncidentSummary` schema gap on incident mutation responses)*
- **Security Impact if Not Compliant:** Without schema clarity, returning `IncidentSummary` without `simulation:read` could leak simulated incident metadata (`title`, `priorityBand`) via mutation endpoints, while stripping fields breaks strict OpenAPI `IncidentSummary` schema validation. *(Severity: Low/Moderate — incidents contain zero citizen PII per `01` §3.7 line 299.)*

---

### Check 7 — `ADMINISTRATOR` Simulation Visibility (Meaningful, Domain-Gated, Boundary-Safe)
- **Exact File & Section:** `04_RBAC_PERMISSION_MATRIX.md` §4.1 (lines 65–66) & §5 (lines 88–89, 100, 110–112); `packages/shared/src/constants/permissions.ts` (lines 141–160); `openapi.yaml` (`/coordinator/alerts*`, `/coordinator/distress-requests*`, `/incidents*`, `/events*`, `/analytics/overview`, `/admin/simulated-data/purge`).
- **Expected Authorization Behavior:** `ADMINISTRATOR` holds `simulation:read` (for oversight where permitted by domain permissions and SSE) and NEVER bypasses role exclusions, domain permissions, regional/platform scope, or `simulation:create` denial.
- **Actual Documented Behavior:**
  - `ADMINISTRATOR` is denied (`—`) on `/coordinator/distress-requests*`, `/incidents*`, and `/assignments*` in `04_RBAC_PERMISSION_MATRIX.md` §5 and `openapi.yaml` (`x-required-roles: [COORDINATOR]`).
  - `ADMINISTRATOR` is explicitly denied `simulation:create` (`04` §4.1 line 66, §5 line 89).
  - On `/coordinator/alerts*`, `04` §5 line 88 requires **`alerts:author` + `simulation:read`** — meaningful oversight when explicitly domain-delegated, yet blocked by default because `DEFAULT_ROLE_PERMISSIONS.ADMINISTRATOR` omits `alerts:author`.
  - On `/events` & `/events/poll`, `ADMINISTRATOR` holds `notifications:read_own` + `simulation:read`, receiving redacted `NotificationEventPayload` (zero PII) across platform governance scope.
  - On `/admin/simulated-data/purge`, `ADMINISTRATOR` uses `admin:system_manage` exclusively `WHERE is_simulated = TRUE` (`realOperationalRowsAffected === 0`).
- **Status:** **`PASS`** *(with minor note on `GET /analytics/overview` `x-required-permissions` `[analytics:read_region]` vs `ADMINISTRATOR` holding `analytics:read_platform`)*
- **Security Impact if Not Compliant:** Unchecked admin simulation privileges could expose citizen household PII without break-glass audit or allow unisolated drill injection.

---

### Check 8 — Guest Tracking Tokens Strictly Scoped to Own Verified Request
- **Exact File & Section / OpenAPI Operations:** `04_RBAC_PERMISSION_MATRIX.md` §2.1 & §5 (lines 96–100, 110); `05_API_SPECIFICATION.md` §1.6 & §1.9 (lines 91–95, 111); `docs/phase-6/03_GUEST_TOKEN_SECURITY_AND_ANONYMIZATION.md` §1.1–1.2; `docs/phase-6/04_RELATIVE_APPEND_AND_INCIDENT_DESIGN.md` §1.2 (line 17); `docs/phase-6/05_API_RBAC_AND_TESTING_ALIGNMENT.md` §1 (rows 2, 3, `—`) & §2 (line 46); `openapi.yaml` (`/distress-requests/track`, `/append`, `/events*`).
- **Expected Authorization Behavior:** Guest tokens use 192-bit CSPRNG + `HMAC-SHA256`, constant-time verification, strict `request_access_tokens(distress_request_id, is_simulated)` binding, and access **strictly their single verified `distressRequestId`** across `/track`, `/append`, and `/events*` — never granting general simulated-record access.
- **Actual Documented Behavior:** Verified in `03` §1.1–1.2, `04` §1.2, `05` §1.9, and `05_API_RBAC_AND_TESTING_ALIGNMENT.md` §1–2: zero URL secrets, `Authorization: Bearer` + `X-Reference-Code` headers bound to exact `distress_requests.id`, `DistressTrackRedactedResponse` hides GPS/staff notes/other households, and guest `/events*` streams restrict exclusively to the single verified `distressRequestId`.
- **Status:** **`PASS`**
- **Security Impact if Not Compliant:** Weak token scoping would turn guest drill or live tokens into platform-wide SSE or household PII leaks.

---

### Check 9 — SSE & Polling Authorization, Simulated Event Filtering & Replay
- **Exact File & Section / OpenAPI Operations:** `04_RBAC_PERMISSION_MATRIX.md` §5 (line 110); `05_API_SPECIFICATION.md` §1.9 (lines 109–112); `openapi.yaml` (`GET /events` lines 3712–3747, `GET /events/poll` lines 3748–3781); `docs/phase-5/ORBITRA_PHASE_5_COMPLETION_REPORT.md` §3 (line 59) & §6 (line 105); `docs/phase-6/05_API_RBAC_AND_TESTING_ALIGNMENT.md` §1 (row `—`) & §2 (line 46).
- **Expected Authorization Behavior:** Staff streams require active session, `notifications:read_own`, `VERIFIED` gate for volunteers (`403 VOLUNTEER_NOT_VERIFIED`), regional/task filtering, `simulation:read` to receive `is_simulated=true` events (`VOLUNTEER`/`FIELD_RESPONDER` receive `is_simulated=false` only), `24h / 1,000-event` replay with `resync_required`/`resyncRequired`, and redacted `NotificationEventPayload`. Guest SSE requires `fetch()` headers and isolates solely to verified `distressRequestId`.
- **Actual Documented Behavior:** All requirements cleanly aligned in `openapi.yaml`, `05_API_SPECIFICATION.md` §1.9, `04_RBAC_PERMISSION_MATRIX.md` §5, and `ORBITRA_PHASE_5_COMPLETION_REPORT.md` §6. *(Note: Frozen Phase 5 runtime handler `backend/src/modules/notifications/eventsRouter.ts` lines 27–35 currently checks `ANALYTICS_READ_REGION` / `ANALYTICS_READ_PLATFORM` and MUST be updated to `SIMULATION_READ` when code edits are authorized.)*
- **Status:** **`PASS`** *(Specs aligned; pending Phase 5 code sync explicitly documented)*
- **Security Impact if Not Compliant:** Mis-scoped SSE replay buffers could leak cross-region notifications or simulated drill panic events to real citizens/responders.

---

### Check 10 — `OA-08` `404` Concealment & `DEC-03` Real/Simulated Isolation
- **Exact File & Section / OpenAPI Operations:** `docs/phase-0/ORBITRA_PHASE_0_OWNER_DECISION_REGISTER.md` (`DEC-03` line 17); `05_API_SPECIFICATION.md` §1.2 (lines 20, 23) & §1.4 (line 43); `openapi.yaml` (`IncludeSimulatedParam` lines 92–100, `/coordinator/alerts/{alertId}`, `/coordinator/distress-requests/{requestId}`, `/incidents/{incidentId}`, `/incidents/{incidentId}/duplicate-suggestions`, `/resources/{resourceId}`, `/teams/{teamId}`, `/inventory/items/{itemId}`, `/assignments/{assignmentId}`); `docs/phase-6/01_BATCH05_DATABASE_SPECIFICATION.md` (§3.2–3.11); `docs/phase-6/04_RELATIVE_APPEND_AND_INCIDENT_DESIGN.md` (§2.1–2.2).
- **Expected Authorization Behavior:** All single-record staff GETs carrying `IncludeSimulatedParam` return `404 NOT_FOUND` before region-mismatch `403` whenever target `is_simulated=true` and caller lacks `?includeSimulated=true && simulation:read`. Public routes force `is_simulated=false`. PostgreSQL composite `(id, is_simulated)` / `(id, region_id, is_simulated)` FKs forbid cross-mode mixing (`DB-02`, `DB-R09`, `DB-R10`).
- **Actual Documented Behavior:** Programmatically verified `0` single-record `IncludeSimulatedParam` endpoints in `openapi.yaml` missing `"404"`; `GET /incidents/{incidentId}/duplicate-suggestions` now explicitly documents `IncludeSimulatedParam`, `OA-08` `404` precedence prior to regional `403`, and same-`region_id`/same-`is_simulated` candidate filtering. Batch 05 tables enforce composite `is_simulated` FKs and `CHECK`s matching `03_DATABASE_DESIGN.md`.
- **Status:** **`PASS`**
- **Security Impact if Not Compliant:** Returning `403 FORBIDDEN_REGION` before evaluating `includeSimulated && simulation:read` leaks existence of cross-region simulated UUIDs (`OA-08` oracle); lacking composite FKs risks mixing simulated drills with live emergencies (`DEC-03`).

---

### Check 11 — Phase 5 & Future-Phase Contracts Do Not Acquire Unjustified Permissions
- **Exact File & Section / OpenAPI Operations:** `openapi.yaml` (Phases 5, 7–9 endpoints: `/alerts*`, `/resources*`, `/teams*`, `/inventory*`, `/assignments*`, `/analytics/overview`, `/admin/*`); `docs/phase-5/ORBITRA_PHASE_5_COMPLETION_REPORT.md` §6.
- **Expected Authorization Behavior:** Strictly only `simulation:read` and `simulation:create` added; zero extra permissions invented; no unnecessary `simulation:read` or `simulation:create` attached to non-simulated paths (`/health`, `/auth`, `/volunteers`, `/regions`, `/preparedness`, `/shelters`, `/alerts/{id}/review|authorize|publish|withdraw|supersede`, `/inventory/movements`, `/admin/*` except `/analytics/overview` optional sim slice); `VOLUNTEER`/`FIELD_RESPONDER` never granted simulation permissions.
- **Actual Documented Behavior:** Exact `36` permissions (`+2` only); zero Phase 7–10 scope features designed prematurely; `VOLUNTEER`/`FIELD_RESPONDER` strictly excluded from `simulation:read` and `simulation:create` across `04_RBAC_PERMISSION_MATRIX.md` and `openapi.yaml`; `alerts:review`/`authorize`/`publish`/`withdraw`/`supersede` preserve clean domain permissions without gratuitous simulation bloat.
- **Status:** **`PASS`**
- **Security Impact if Not Compliant:** Permission sprawl or attaching simulation permissions to responder roles would break `DEC-10` least privilege.

---

### Check 12 — Preservation of Unrelated Approved Phase 0–5 Decisions & Contracts
- **Exact File & Section:** `docs/phase-0/ORBITRA_PHASE_0_OWNER_DECISION_REGISTER.md` (`DEC-01`–`DEC-14`), `docs/phase-1/04_RBAC_PERMISSION_MATRIX.md` §2 & §6, `docs/phase-1/05_API_SPECIFICATION.md` §1.1, §1.5–1.8, §3, `backend/src/*`, `packages/shared/src/*`, `backend/src/db/migrations/0001–0004`.
- **Expected Authorization Behavior:** `DEC-01`–`DEC-14` untouched; `DEC-06` two-person alert rules untouched; `12`-point sealed replay contract untouched; `0001`–`0004` SQL & Phase 2–5 application code untouched. *(Also note: `04_RBAC_PERMISSION_MATRIX.md` §5 line 88 fixed the previously noted Phase 5 report discrepancy where `FIELD_RESPONDER` had been listed with `Region` access on `GET /coordinator/alerts*`, bringing `04` into 1:1 parity with `openapi.yaml`.)*
- **Actual Documented Behavior:** Verified all `DEC-01`–`DEC-14` rules, `DEC-06` two-person separation (`author != reviewer != authorizer`), `OA-10` sealed replay contract, `8` migration files (`0001`–`0004`, zero `0005`), `.env` absent, and `packages/shared/src/constants/permissions.ts` (`34` codes) / Phase 2–5 TypeScript code completely untouched.
- **Status:** **`PASS`**
- **Security Impact if Not Compliant:** Silent alteration of `DEC-06`, `DEC-12`, or Phase 2–5 contracts would invalidate prior phase closures.

---

## 3. Summary of Open Findings & Pre-Implementation Conditions

| ID | Classification | Exact Reference | Condition / Action Required | Timing |
|---|---|---|---|---|
| **`AUD-FIN-01`** | **Minor (`AMBIGUOUS`)** | `openapi.yaml` (`POST /incidents`, `PATCH /incidents/{id}/status`, `POST /incidents/{id}/verify`) vs `04` §2.1 & `05` §1 | Align response schema (`IncidentSummary` vs minimal `IncidentMutationAck` `oneOf` or explicit `simulation:read` requirement for full `IncidentSummary` payload on simulated incidents) so implementation never violates OpenAPI response schema validation. | Before / At Phase 6 Impl Start |
| **`AUD-FIN-02`** | **Minor (`AMBIGUOUS` — Phase 9)** | `openapi.yaml` (`GET /analytics/overview` line 3789) | Clarify `x-required-permissions` as `anyOf` (`analytics:read_region` for `COORDINATOR` OR `analytics:read_platform` for `ADMINISTRATOR`) rather than conjunctive `[analytics:read_region]`. | Before Phase 9 Impl |
| **`AUD-FIN-03`** | **Expected Code Gate** | `packages/shared/src/constants/permissions.ts`, `tests/shared.test.ts`, Batch 02 `seedRbacAndPlatformConfig` | Expand runtime permission catalogue from `34 -> 36` (`simulation:read`, `simulation:create`) with exact Option B role grants. | When Phase 6 Impl Authorized |
| **`AUD-FIN-04`** | **Expected Code Gate** | `backend/src/modules/alerts/alertsRouter.ts` & `notifications/eventsRouter.ts` | Migrate temporary `ANALYTICS_READ_REGION`/`ANALYTICS_READ_PLATFORM` simulation checks to `SIMULATION_READ` (and enforce `SIMULATION_CREATE` on simulated `POST /alerts`). | When Phase 6 Impl Authorized |
| **`AUD-FIN-05`** | **Expected Code Gate** | `backend/src/lib/logger.ts` (`PINO_REDACTION_PATHS`) | Add `'newTrackingSecret'` and `'*.newTrackingSecret'` with automated Vitest `[REDACTED]` proof before enabling `/revoke-token` (`03` §1.2, `05` §4 #2). | When Phase 6 Impl Authorized |
| **`AUD-FIN-06`** | **Expected Code/DB Gate** | Batch 05 `0005` SQL + Phase 6 tests & Playwright E2E | Create and verify `0005_batch05_distress_and_incidents` (`up`/`down`, `chk_incidents_hazard_category`, `MATCH SIMPLE` FKs) and full Phase 6 test suites against provisioned `PostgreSQL 16.4` + `PostGIS 3.4.3`. *(Historical note: Phase 5 report lines 61/92 `FIELD_RESPONDER` `GET /coordinator/alerts*` note is already resolved cleanly by `04` §5 line 88 = `—`.)* | When Phase 6 Impl Authorized |

---

## 4. Final Independent Closure Audit Verdict

**Final Verdict:**

# **`READY WITH EXPLICIT CONDITIONS`**

- **Specification Sign-Off:** Phase 6 specifications and the Option B (`34 → 36` permissions) documentation/OpenAPI reconciliation satisfy all security isolation (`DEC-03`, `DEC-10`, `OA-08`, guest-token boundaries, canonical hazard categories, Pino redaction requirements) and are ready for Project Owner sign-off **subject to resolving the minor OpenAPI response-schema condition `AUD-FIN-01`** (`IncidentSummary` vs minimal ack on unpermitted simulated incident mutations) at or prior to Phase 6 implementation start (plus `AUD-FIN-02` for Phase 9 analytics).
- **Boundary Confirmation:** Zero existing files, application source code, SQL migrations, database records, or runtime permissions were modified in this audit. **Phase 6 application implementation and Phase 7+ remain NOT AUTHORIZED — awaiting explicit Project Owner approval.**
