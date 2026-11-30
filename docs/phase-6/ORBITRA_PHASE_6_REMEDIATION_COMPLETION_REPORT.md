# ORBITRA — Phase 6 Targeted Remediation Completion Report (DEF-01 through DEF-05)

**Workspace:** `C:\Users\Lenovo\Documents\Antigravity\Orbitra`  
**Date:** 2026-11-28  
**Scope:** Authorized Phase 6 Targeted Remediation ONLY (`DEF-01` through `DEF-05` from [ORBITRA_PHASE_6_FINAL_INDEPENDENT_IMPLEMENTATION_AUDIT.md](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/docs/phase-6/ORBITRA_PHASE_6_FINAL_INDEPENDENT_IMPLEMENTATION_AUDIT.md))  
**Verdict:** **`PASS`** *(Targeted remediation of `DEF-01` through `DEF-05` complete and verified; real-browser Playwright Chromium E2E remains intentionally out-of-scope locally per authorization boundary.)*

---

## 1. Executive Summary

All five remediation findings (`DEF-01` through `DEF-05`) have been implemented within strict Phase 6 boundaries and verified across `@orbitra/shared`, `@orbitra/backend`, and `@orbitra/frontend`:

| Finding | Severity | Remediation Summary | Post-Remediation Status |
| :--- | :--- | :--- | :--- |
| **`DEF-01`** | Low | Extracted pure guest-token lifecycle rules in `guestTokenLifecycle.ts`; separated unlinked (`<= 180d`) vs active-incident-linked append/link refresh, deterministic `closed_at + 30d` closure expiry, and strict post-closure `reissue: true` rejection (`409 GUEST_TOKEN_CLOSURE_WINDOW_EXPIRED`). | **PASS (REMEDIATED)** |
| **`DEF-02`** | Low | Enforced `403 FORBIDDEN` (`Simulation read permission required.`) when `?includeSimulated=true` is requested without `simulation:read` on single-record GET routes (`GET /coordinator/distress-requests/:requestId`, `GET /incidents/:incidentId`, `GET /incidents/:incidentId/duplicate-suggestions`) *after* `OA-08` `404` concealment and `regionIds` scoping checks. | **PASS (REMEDIATED)** |
| **`DEF-03`** | Low (Test Gap) | Added full 9-cell `AUD-FIN-01` Vitest integration matrix covering real (`isSimulated: false`), `simulated + simulation:read`, and `simulated - simulation:read` across `POST /incidents`, `POST /incidents/:incidentId/verify`, and `PATCH /incidents/:incidentId/status`. | **PASS (REMEDIATED)** |
| **`DEF-04`** | Medium | Replaced `.slice(0, 4)` in `CoordinatorConsolePanel.tsx` with authoritative `ALLOWED_INCIDENT_STATUS_TRANSITIONS` shared from `@orbitra/shared`, added programmatic guard in `handleStatusPatch`, added `Link Request` (`POST /incidents/:id/requests`) and `Unlink` (`DELETE /incidents/:id/requests/:requestId` with `>= 5` char reason validation), gated `Revoke & Reissue Secret` on `distress:verify_region`, and added full UI workflow + RBAC Vitest coverage. | **PASS (REMEDIATED)** |
| **`DEF-05`** | Low (Test Gap) | Added explicit client-side validation in `GuestTrackerPanel.tsx` `handleAppend` and full jsdom form-submission tests verifying Relative Append (`Idempotency-Key === clientUpdateId`, `Authorization: Bearer`, `X-Reference-Code`), confirmation banner + `/track` refresh, `409` error handling, and zero secret persistence in `localStorage` or IndexedDB outbox. | **PASS (REMEDIATED)** |

---

## 2. Detailed Remediation & Before/After Behavior

### `DEF-01` — Guest Token Expiry and Refresh Lifecycle

- **Files Created / Modified:**
  - [guestTokenLifecycle.ts](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/backend/src/modules/distress/guestTokenLifecycle.ts) *(new pure helper module)*
  - [index.ts](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/backend/src/modules/distress/index.ts)
  - [distressRepoTypes.ts](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/backend/src/modules/distress/distressRepoTypes.ts)
  - [distressRouter.ts](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/backend/src/modules/distress/distressRouter.ts)
  - [kyselyDistressRepo.ts](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/backend/src/modules/distress/kyselyDistressRepo.ts)
  - [kyselyIncidentsRepo.ts](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/backend/src/modules/incidents/kyselyIncidentsRepo.ts)
- **Before:**
  - `kyselyDistressRepo.ts` applied a uniform `created_at + 179 * DAY_MS` ceiling on append refresh regardless of whether the request was actively linked to an unclosed incident.
  - `revokeOrReissueGuestToken` permitted `Math.max(now + 60_000, closed_at + 30d)`, allowing a 60-second reissue window after the post-closure 30-day window had already elapsed.
- **After:**
  - `computeInitialTokenExpiry(createdAt)` timestamps `created_at` and sets initial `expires_at = created_at + 90d` consistently in both `distressRouter.ts` and `kyselyDistressRepo.ts`.
  - `computeUnclosedTokenRefreshExpiry(...)` checks `closedAt === null` and `expires_at - now <= 15d`, extending to `GREATEST(expires_at, now + 30d)`:
    - Unlinked requests (`!isLinkedToActiveIncident`): capped at `created_at + 180d`.
    - Requests actively linked to a non-terminal incident (`isLinkedToActiveIncident`): extended without the 180-day unlinked ceiling until closure. Executed both on append in `kyselyDistressRepo.ts` and on incident creation/linking via `refreshActiveTokenOnIncidentLink` in `kyselyIncidentsRepo.ts`.
  - `computeClosureTokenExpiry(closedAt)` sets `expires_at = closed_at + 30d` deterministically upon request/incident closure.
  - `computeReissueTokenExpiry(...)` validates boundary conditions *before* revoking existing active tokens:
    - Closed requests with expired `closed_at + 30d` throw `409 GUEST_TOKEN_CLOSURE_WINDOW_EXPIRED`; within the window, reissued token inherits exact `closed_at + 30d`.
    - Unclosed unlinked requests past `created_at + 180d` throw `409 GUEST_TOKEN_UNLINKED_WINDOW_EXPIRED`.
    - Revoked tokens remain permanently invalid; 90d/180d PII anonymization remains decoupled.

### `DEF-02` — `includeSimulated` Authorization Semantics on Single-Record GETs

- **Files Modified:**
  - [distressRouter.ts](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/backend/src/modules/distress/distressRouter.ts) (`GET /coordinator/distress-requests/:requestId`, lines 645–647; plus collection route line 599–601)
  - [incidentsRouter.ts](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/backend/src/modules/incidents/incidentsRouter.ts) (`GET /incidents/:incidentId`, lines 188–190; `GET /incidents/:incidentId/duplicate-suggestions`, lines 313–315; plus collection route lines 96–98)
- **Before:**
  - Single-record GET endpoints checked `OA-08` (`404` when simulated record requested without both `includeSimulated=true` and `simulation:read`) and region authorization, then returned `200 OK` on an existing real (`isSimulated: false`) record even when the caller explicitly passed `?includeSimulated=true` without `simulation:read`.
- **After:**
  - Evaluation order on all three single-record GET operations is strictly:
    1. `OA-08` `404 NOT_FOUND` (`!meta || (meta.isSimulated && !(includeSimulated && hasSimRead))`) — guarantees zero simulated-record existence oracle.
    2. Region membership check (`403 FORBIDDEN_REGION` if outside `principal.regionIds`).
    3. `if (includeSimulated && !hasSimRead) throw AppError.forbidden('Simulation read permission required.');` (`403 FORBIDDEN`).
  - Matches `docs/phase-1/openapi.yaml` and `OA-08` simultaneously.

### `DEF-03` — Real-Incident vs Simulated Mutation Response Matrix Tests (`AUD-FIN-01`)

- **Files Modified:**
  - [phase6DistressAndIncidents.test.ts](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/backend/tests/phase6DistressAndIncidents.test.ts) (updated mock harness `revokeOrReissueGuestToken` to share `computeReissueTokenExpiry`; added `DEF-01` and `DEF-02 & DEF-03` test suites)
- **Before:**
  - `phase6DistressAndIncidents.test.ts` asserted `AUD-FIN-01` 3-field `{ id, status, version }` stripping on `simulated - simulation:read`, and covered `simulated + simulation:read` via `PATCH /incidents/:id/status` + `GET`, without an explicit Vitest matrix exercising real (`isSimulated: false`) incidents across all three mutations.
- **After:**
  - Explicitly verifies all **9 cells** (`{ Real, Simulated + simulation:read, Simulated - simulation:read }` x `{ POST /incidents, POST /incidents/:incidentId/verify, PATCH /incidents/:incidentId/status }`):
    - Real (`isSimulated: false`) incidents return full `IncidentSummary` with `incidentCode`, `title`, `hazardCategory`, `priorityBand`, and `isSimulated: false` regardless of `simulation:read`.
    - Simulated (`isSimulated: true`) + `simulation:read` returns full `IncidentSummary`.
    - Simulated (`isSimulated: true`) without `simulation:read` returns strictly `['id', 'status', 'version']` (`Object.keys(body).sort()`).

### `DEF-04` — Coordinator Incident Status Transition & Link/Unlink Workflow

- **Files Modified:**
  - [phase6.ts](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/packages/shared/src/contracts/phase6.ts) (`ALLOWED_INCIDENT_STATUS_TRANSITIONS`, `getPermittedIncidentTransitions`)
  - [kyselyIncidentsRepo.ts](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/backend/src/modules/incidents/kyselyIncidentsRepo.ts) (reuses shared `ALLOWED_INCIDENT_STATUS_TRANSITIONS`)
  - [CoordinatorConsolePanel.tsx](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/frontend/src/components/CoordinatorConsolePanel.tsx)
  - [phase6DistressAndIncidentsUi.test.tsx](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/frontend/tests/phase6DistressAndIncidentsUi.test.tsx)
- **Before:**
  - `CoordinatorConsolePanel.tsx` rendered incident status buttons using `INCIDENT_STATUSES.filter(...).slice(0, 4)`, exposing invalid transitions (such as `OPEN -> CLOSED`), hiding `DUPLICATE_CLOSED`, omitting `INVALID` on `OPEN` incidents, lacking UI controls for linking/unlinking distress requests on existing incidents, and rendering the revoke button without `distress:verify_region` gating.
- **After:**
  - Renders transition buttons exclusively from shared `ALLOWED_INCIDENT_STATUS_TRANSITIONS[inc.status]`:
    - `OPEN` -> `Verify Incident`, `VERIFIED`, `INVALID`, `DUPLICATE_CLOSED`
    - `VERIFIED` -> `IN_PROGRESS`, `RESOLVED`, `INVALID`, `DUPLICATE_CLOSED`
    - `IN_PROGRESS` -> `RESOLVED`, `CLOSED`, `DUPLICATE_CLOSED`
    - `RESOLVED` -> `CLOSED`, `Reopen (IN_PROGRESS)`
    - `CLOSED`, `INVALID`, `DUPLICATE_CLOSED` -> terminal state (zero transition buttons, no `Verify Incident`)
  - `handleStatusPatch` enforces `ALLOWED_INCIDENT_STATUS_TRANSITIONS[inc.status].includes(status)` programmatically before dispatching `PATCH /incidents/:id/status` with `{ status, version }`.
  - Adds per-incident `Link Request` (`POST /incidents/:id/requests` for eligible same-region, same-`isSimulated`, unlinked requests) and `Unlink <referenceCode>` (`DELETE /incidents/:id/requests/:requestId` with client-side `>= 5` character reason validation).
  - Gates `Revoke & Reissue Secret` on `distress:verify_region`, gates incident controls on `incidents:manage_region`, shows `Syncing...` (`loading || busyAction`) indicator, and surfaces API/validation errors via `AlertBanner`.

### `DEF-05` — Relative Append Client Validation & UI Submission Verification

- **Files Modified:**
  - [GuestTrackerPanel.tsx](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/frontend/src/components/GuestTrackerPanel.tsx) (added explicit JS validation guards in `handleAppend` alongside HTML constraints: `updateNote.trim().length >= 2`, `affectedCountDelta` integer `-50..50`, `updatedWaterDepthCm` integer `0..2000`)
  - [phase6DistressAndIncidentsUi.test.tsx](file:///c:/Users/Lenovo/Documents/Antigravity/Orbitra/frontend/tests/phase6DistressAndIncidentsUi.test.tsx)
- **Before:**
  - Citizen UI test asserted rendering of `"Send Additional Update (Relative Append)"` without submitting the append form, checking append request headers/payload, checking `/track` reload, or verifying error paths.
- **After:**
  - Verifies client-side validation error (`Update note must be at least 2 characters.`) blocks network dispatch.
  - Submits Relative Append (`Water reached first floor`, delta `1`, depth `90`, urgency `CRITICAL`) via `Send Update`, verifies `Idempotency-Key === body.clientUpdateId`, `Authorization: Bearer <trackingSecret>`, `X-Reference-Code`, `actorMode: 'GUEST'`, confirmation banner (`Update #1 confirmed (affected count: 3).`), reloaded `/track` history (`#1 (GUEST_TOKEN): Water reached first floor [People: 3]`, `Urgency: CRITICAL`), `409 REQUEST_CLOSED` failure banner (`REQUEST_CLOSED: Cannot append to closed request.`), and zero raw secret persistence in `window.localStorage` or `listQueuedDistressDrafts()`.

---

## 3. Complete Verification Evidence

Executed post-final-edit via:

```powershell
cmd /c "npm run lint && npm run typecheck && npm run test && npm run build && npm audit --omit=dev"
```

| Check | Result | Observed Output Summary |
| :--- | :--- | :--- |
| **`npm run lint`** | **PASS** | `eslint .` exited with code `0` |
| **`npm run typecheck`** | **PASS** | `@orbitra/shared`, `@orbitra/backend`, `@orbitra/frontend` `tsc --noEmit` exited with code `0` |
| **`npm run test -w @orbitra/shared`** | **PASS** | `1` file (`tests/shared.test.ts`), `7` passed (`0` failed, `0` skipped) |
| **`npm run test -w @orbitra/backend`** | **PASS** | `8` files, `38` passed (`0` failed, `0` skipped), including `tests/phase6DistressAndIncidents.test.ts` (`5` passed) |
| **`npm run test -w @orbitra/frontend`** | **PASS** | `5` files, `13` passed (`0` failed, `0` skipped), including `tests/phase6DistressAndIncidentsUi.test.tsx` (`4` passed) |
| **Combined Monorepo Tests** | **PASS** | **`14` test files, `58` tests passed, `0` failed, `0` skipped** |
| **`npm run build`** | **PASS** | `@orbitra/shared` `tsc`, `@orbitra/backend` `tsc`, `@orbitra/frontend` `vite build` (`156` modules, `generateSW` `7` entries) exited with code `0` |
| **`npm audit --omit=dev`** | **PASS** | `found 0 vulnerabilities` |

---

## 4. Scope Audit, Environment & Git Status

- **Authorization Boundary Compliance:** Only `DEF-01` through `DEF-05` were modified. Zero SQL schema/migration edits, zero dependency additions (`package.json` / `package-lock.json` untouched), zero Phase 7–10 features, and zero external integration activations (`AI_ENABLED`, `SMS_ENABLED` unchanged).
- **Phase 7+ Codebase Scan:** `Select-String` across `backend\src`, `frontend\src`, `packages\shared\src` for `priority-review`, `volunteer_assignment`, `resource_dispatch`, `ai_assistant`, and `sms_webhook` returned zero matches.
- **Database Preservation:** Host Windows service `postgresql-x64-17` on port `5432` verified `Running` and untouched. No destructive rollback or schema mutation performed.
- **Secrets / Environment Files:** `Get-ChildItem -Filter ".env*" -Recurse` found only `.env.example` (no `.env` files committed or left in workspace).
- **Git Status:** `NO_GIT_REPO (no .git directory)` verified (`Test-Path .git` -> `False`); no Git repository was initialized or committed to.

---

## 5. Remaining Limitations & Carry-Forward Conditions

1. **Playwright Real-Browser Chromium E2E (External / Out of Remediation Scope):** Playwright CLI and browser binaries remain intentionally absent in this workspace per the Owner boundary (`"Do not install Playwright or other dependencies"`). End-to-end Chromium verification against a live running frontend + backend + PostgreSQL 16.4 / PostGIS 3.4.3 server should be executed in CI or a browser-enabled staging host prior to full Phase 6 sign-off closure.
2. **Backend Test Harness Scope:** `backend/tests/phase6DistressAndIncidents.test.ts` exercises Fastify routes, Zod validation, `guestTokenLifecycle.ts`, `kyselyDistressRepo.ts`/`kyselyIncidentsRepo.ts` SQL compilation, and an in-memory harness; live PG16 runtime verification covered Batches 01–05 schema/constraints/E2E in the prior implementation phase and SQL schema/migrations were unchanged by this remediation.
3. **Phase 9 Carry-Forward (`AUD-FIN-02`):** Unchanged and preserved for Phase 9 (`AUDIT_RETENTION_YEARS` / `audit_logs` archiving before post-90d PII retention cleanup).
