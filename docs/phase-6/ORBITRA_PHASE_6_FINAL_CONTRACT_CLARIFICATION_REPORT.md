# ORBITRA — Phase 6 Final Contract Clarification Report (`AUD-FIN-01` & `AUD-FIN-02`)

**Role:** Principal API Contract Architect & Security Auditor  
**Project:** ORBITRA — *Networked Emergency Response & Action Mobilization*  
**Workspace:** `c:\Users\Lenovo\Documents\Antigravity\Orbitra`  
**Date:** 2026-11-28  
**Authorization Scope:** **Documentation and OpenAPI Reconciliation ONLY** *(Phase 6, Phase 7, and Phase 9 implementation remain NOT AUTHORIZED)*

---

## 1. Exact Files Modified / Created (Documentation & OpenAPI Only)

1. **[openapi.yaml](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-1/openapi.yaml)** — Added `IncidentMutationAck` component schema (`additionalProperties: false`, strictly `id`, `status`, `version`) and updated `POST /incidents` (`"201"`), `PATCH /incidents/{incidentId}/status` (`"200"`), and `POST /incidents/{incidentId}/verify` (`"200"`) response schemas to mutually exclusive `oneOf: [IncidentSummary, IncidentMutationAck]` with explicit caller-permission selection rules.
2. **[04_RELATIVE_APPEND_AND_INCIDENT_DESIGN.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-6/04_RELATIVE_APPEND_AND_INCIDENT_DESIGN.md)** (§2.1) — Aligned incident creation and mutation response behavior explicitly to `IncidentSummary` | `IncidentMutationAck`.
3. **[05_API_RBAC_AND_TESTING_ALIGNMENT.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-6/05_API_RBAC_AND_TESTING_ALIGNMENT.md)** (§1 rows 9/11/12, §2 Option B notes, §4 item 3) — Updated response contracts to `IncidentSummary | IncidentMutationAck`, added acceptance test assertions verifying 3-field `IncidentMutationAck` responses without `simulation:read`, and formally recorded `AUD-FIN-02` as a mandatory Phase 9 carry-forward item.
4. **[ORBITRA_PHASE_6_COMPLETION_REPORT.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-6/ORBITRA_PHASE_6_COMPLETION_REPORT.md)** (§1, §2, §5) — Recorded `AUD-FIN-01` as resolved and `AUD-FIN-02` as a mandatory Phase 9 carry-forward item.
5. **[ORBITRA_PHASE_6_FINAL_CONTRACT_CLARIFICATION_REPORT.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-6/ORBITRA_PHASE_6_FINAL_CONTRACT_CLARIFICATION_REPORT.md)** *(this report)*.

---

## 2. `AUD-FIN-01` Resolution: Before vs. After Behavior (`POST /incidents`, `PATCH /status`, `POST /verify`)

### Before Clarification
- `04_RELATIVE_APPEND_AND_INCIDENT_DESIGN.md` (§2.1) and `05_API_RBAC_AND_TESTING_ALIGNMENT.md` (§1, §2) required returning minimal ack `{ id, status, version }` when creating/mutating a simulated incident (`is_simulated = TRUE`) without `simulation:read`.
- However, [openapi.yaml](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-1/openapi.yaml) typed `"201"` (`POST /incidents`) and `"200"` (`PATCH /incidents/{incidentId}/status`, `POST /incidents/{incidentId}/verify`) strictly as `#/components/schemas/IncidentSummary` (requiring all 12 properties including `title`, `incidentCode`, `hazardCategory`, `suggestedPriorityScore`, `effectivePriorityScore`, and `priorityBand`), causing contract conflict if minimal ack JSON were emitted.

### After Clarification (Operation-by-Operation Contract)
Added schema **`IncidentMutationAck`** (`additionalProperties: false`, strictly `required: [id, status, version]`, zero extra properties — ensuring non-overlapping JSON Schema `oneOf` separation from 12-field `IncidentSummary`):

| Operation (`openapi.yaml`) | Caller Requirements | Real Target (`isSimulated / is_simulated = false`) | Simulated Target WITH `simulation:read` | Simulated Target WITHOUT `simulation:read` |
|---|---|---|---|---|
| **`POST /incidents`** (`createIncident`) | `COORDINATOR`, `incidents:manage_region`, `REGION_SCOPED`, `CsrfHeader` (+ **`simulation:create`** iff `isSimulated=true`) | **`201` `IncidentSummary`** | **`201` `IncidentSummary`** | **`201` `IncidentMutationAck`** (`{ id, status, version }`) — `simulation:create` never grants simulated read projections |
| **`PATCH /incidents/{incidentId}/status`** (`patchIncidentStatus`) | `COORDINATOR`, `incidents:manage_region`, `REGION_SCOPED`, `CsrfHeader`, `version` optimistic lock, `is_simulated` DB parity | **`200` `IncidentSummary`** | **`200` `IncidentSummary`** | **`200` `IncidentMutationAck`** (`{ id, status, version }`) — status transition never acts as simulated read channel |
| **`POST /incidents/{incidentId}/verify`** (`verifyIncident`) | `COORDINATOR`, `incidents:manage_region`, `REGION_SCOPED`, `CsrfHeader`, `is_simulated` DB parity | **`200` `IncidentSummary`** | **`200` `IncidentSummary`** | **`200` `IncidentMutationAck`** (`{ id, status, version }`) — verification never exposes unauthorized `IncidentSummary` fields |

*(Preserved unrelated operations untouched: `POST /distress-requests/{id}/append` returns `DistressAppendResponse`, `POST /coordinator/distress-requests/{id}/revoke-token` returns `RevokeTokenResponse`, and `POST/DELETE /incidents/{id}/requests` return `GenericMessageResponse` — none disclose PII or full `IncidentSummary`/`CoordinatorDistressDetail` read projections.)*

---

## 3. `AUD-FIN-02`: Mandatory Phase 9 Carry-Forward Requirement (`/analytics/overview`)

Inspected `GET /analytics/overview` in [openapi.yaml](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-1/openapi.yaml) (lines 3790–3818), which currently lists `x-required-roles: [COORDINATOR, ADMINISTRATOR]` and `x-required-permissions: [analytics:read_region]` while placing `analytics:read_platform` inside `x-conditional-simulation-permissions.adminPlatformRolePermission`. Without redesigning or implementing Phase 9 now, **AUD-FIN-02** is formally recorded in `05_API_RBAC_AND_TESTING_ALIGNMENT.md` (§2) and `ORBITRA_PHASE_6_COMPLETION_REPORT.md` (§2, §5) as a **mandatory Phase 9 carry-forward item**:

1. Regional `COORDINATOR` access requires **`analytics:read_region`**.
2. Platform `ADMINISTRATOR` access requires **`analytics:read_platform`**.
3. `analytics:read_region` and `analytics:read_platform` are **role-conditional alternatives**, NOT simultaneous permission prerequisites.
4. Before Phase 9 implementation, OpenAPI security metadata on `/analytics/overview` MUST express this conditional **`anyOf`** authorization rule cleanly.
5. Analytics access remains strictly limited to aggregated non-PII metrics (`is_simulated` separation maintained) and MUST NEVER grant simulated operational record visibility (`simulation:read` remains separate).

---

## 4. Static Contract & Consistency Validation Results

Executed post-final-edit Node + `js-yaml` validation across `openapi.yaml`, `04_RBAC_PERMISSION_MATRIX.md`, `docs/phase-6/*`, and repository state:

- **OpenAPI 3.1 Parse & Integrity:** `openapiVersion: "3.1.0"`, `paths: 77`, `ops: 92`, `uniqueOpIds: 92`, `dupOpIds: []`, `brokenRefCount: 0`.
- **`AUD-FIN-01` Schema Verification:**
  - `IncidentMutationAck`: `properties: ["id", "status", "version"]`, `required: ["id", "status", "version"]`, `additionalProperties: false`.
  - `POST /incidents` `"201"`, `PATCH /incidents/{incidentId}/status` `"200"`, and `POST /incidents/{incidentId}/verify` `"200"` all declare exact mutually exclusive `oneOf: ["#/components/schemas/IncidentSummary", "#/components/schemas/IncidentMutationAck"]`.
  - Zero unauthorized simulated mutation responses expose `IncidentSummary` without `simulation:read`.
- **RBAC & Governance Invariants:**
  - `primaryRolesCount: 5` (`CITIZEN`, `VOLUNTEER`, `COORDINATOR`, `FIELD_RESPONDER`, `ADMINISTRATOR` per `DEC-10`).
  - `docPermCount: 36`, `uniqueDocPermCount: 36` (`simulation:read` & `simulation:create` retained under Option B).
  - `DEC-03` (`is_simulated` separation) and `OA-08` (`404` concealment across single-record GETs) preserved intact.
- **Phase 9 Carry-Forward & Scope Checks:**
  - `AUD-FIN-02` explicitly recorded in `05_API_RBAC_AND_TESTING_ALIGNMENT.md` and `ORBITRA_PHASE_6_COMPLETION_REPORT.md`; `/analytics/overview` `openapi.yaml` contract left unredesigned (`analyticsPermsUntouchedInOpenApi: ["analytics:read_region"]`).
  - `has0005: false`, `dotEnvExists: false`.

---

## 5. Unresolved Implementation Preconditions & Non-Implementation Confirmation

- **Remaining Preconditions Before/During Authorized Code Implementation (Not Specification Defects):**
  1. Expand `packages/shared/src/constants/permissions.ts`, `packages/shared/tests/shared.test.ts`, and Batch 02 `seedRbacAndPlatformConfig` (`34 -> 36`).
  2. Update Phase 5 `alertsRouter.ts` & `notifications/eventsRouter.ts` (`ANALYTICS_READ_* -> SIMULATION_READ`, plus `SIMULATION_CREATE` on simulated `POST /alerts`).
  3. Add `'newTrackingSecret'` and `'*.newTrackingSecret'` to `PINO_REDACTION_PATHS` in `backend/src/lib/logger.ts`.
  4. Author and verify `0005_batch05_distress_and_incidents` SQL, Phase 6 handlers/UI (enforcing `IncidentMutationAck` vs `IncidentSummary` per `AUD-FIN-01`), and Phase 6/Playwright E2E tests against provisioned `PostgreSQL 16.4` + `PostGIS 3.4.3`.
  5. Execute `AUD-FIN-02` OpenAPI security metadata clarification (`anyOf` `analytics:read_region` vs `analytics:read_platform`) prior to Phase 9 implementation.
- **Explicit Non-Implementation Confirmation:** **Zero** application source files (`packages/shared/src`, `backend/src`, `frontend/src`), **zero** shared permission constants, **zero** SQL migrations (`0005` absent), **zero** database operations, **zero** Git operations, and **zero** Phase 6, Phase 7, or Phase 9 implementation work were executed.

---

## 6. Final Status

- **Phase 6 Specifications Status:** **`READY FOR OWNER SIGN-OFF`** *(`AUD-FIN-01` resolved cleanly in OpenAPI and Phase 6 design/alignment docs; `AUD-FIN-02` formally recorded as a mandatory Phase 9 carry-forward requirement).*
- **Phase 6 / 7 / 9 Implementation Status:** **NOT AUTHORIZED — Awaiting explicit Project Owner approval.**
