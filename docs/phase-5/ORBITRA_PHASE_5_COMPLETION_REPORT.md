# ORBITRA — PHASE 5 COMPLETION & INDEPENDENT CLOSURE AUDIT REPORT
## Original Roadmap Phase 5: Alert Management & Localization Integration

**Project:** ORBITRA — Networked Emergency Response & Action Mobilization  
**Phase Audited:** Phase 5 (Controlled Implementation — Phase 6+ Authorization: NOT GRANTED)  
**Audit Date:** 2026-11-28  
**Workspace:** `c:\Users\Lenovo\Documents\Antigravity\Orbitra`  
**Final Verdict:** **`APPROVE WITH SPECIFIC CONDITIONS`** *(Status labels: `VERIFIED` | `PARTIALLY VERIFIED` | `BLOCKED` | `NOT IMPLEMENTED`)*

---

## 1. Original Phase 5 Scope & Boundary Verification

Per `docs/phase-0/ORBITRA_DEVELOPMENT_ROADMAP.md` (§2 Phase 5) and `docs/phase-1/09_DEVELOPMENT_ROADMAP.md` (§3 Phase 5), original Phase 5 requires:
1. Alert CRUD and lifecycle with mandatory **two-person review & authorization (`DEC-06`)** (`author != reviewer`, `authorizer != author && != reviewer`, `publisher != author`) and strict `is_simulated` isolation (`DEC-03`).
2. Four-tier translation separation tracking provenance (`HUMAN_AUTHORED`, `HUMAN_TRANSLATED`, `BHASHINI_MT`, `GEMINI_AI`), reviewer, and version, with verified fallback to reviewed official source language (`OA-06`).
3. Batch 04 database tables (`alert_sources`, `alerts`, `alert_geographies`, `alert_translations`, `alert_status_history`, `audio_clips`) including the `audio_clips` alert foreign-key relationship (`DEC-07`, `OA-05`) while keeping online TTS / dynamic synthesis deferred.
4. `AlertSourceAdapter` with Mock/Simulated CAP adapter (`auto_publish_allowed = FALSE` per `DEC-06`).
5. Region-scoped SSE delivery (`GET /api/v1/events`, `Last-Event-ID`) and authenticated polling fallback (`GET /api/v1/events/poll`, `OA-04`), plus Citizen Alert Feed and Coordinator Alert Authoring/Review/Publish console.

**Phase 6–10 Boundary Confirmation:**
- Inspected all files across `backend/src`, `packages/shared/src`, and `frontend/src`. Zero Phase 6–10 modules, routes, or Batch 05+ tables (`distress_requests`, `incidents`, `resources`, `assignments`, `notifications` table) exist. **Phases 6–10 have NOT started.**

---

## 2. Independent Audit — Confirmed Defects Found & Corrections Applied

1. **Defect #1 — Repeated `REVIEW` Overwrite & Stale `VALIDATION` Preservation (`backend/src/modules/alerts/kyselyAlertsRepo.ts`, `backend/tests/phase5AlertsAndSse.test.ts`):**
   - *Finding:*
     - `POST /alerts/:alertId/review` did not reject repeated reviews once `reviewer_user_id` was populated (remaining in status `'REVIEW'`), allowing a third coordinator (`C`) to overwrite `reviewer_user_id = C`, which would then permit the original reviewer (`B`) to execute `AUTHORIZE`.
     - `PATCH /alerts/:alertId` permitted editing `'VALIDATION'` alerts without invalidating prior `validator_user_id` / `validated_at` or resetting status back to `'DRAFT'`.
     - `PATCH /alerts/:alertId` and `POST /alerts/:alertId/supersede` omitted past `expiresAt <= now` validation (`422`), whereas `createAlertDraft` and `PUBLISH` enforced it.
     - `approveAlertTranslation` lacked row locking (`.forUpdate()`) and allowed repeated approvals to overwrite `reviewer_user_id`.
   - *Correction Applied:* Rejected repeated `REVIEW` (`409 Conflict` when `reviewer_user_id !== null`), invalidated prior validation (`status -> 'DRAFT'`, `validator_user_id = null`, `validated_at = null`) on `VALIDATION` edits, enforced future `expiresAt` (`422`) on `PATCH` and `supersede`, and added `.forUpdate()` + `409 Conflict` on already-reviewed `alert_translations`.

2. **Defect #2 — `OA-08` Simulated Alert UUID Oracle on `GET /coordinator/alerts/:alertId` (`backend/src/modules/alerts/alertsRouter.ts`):**
   - *Finding:* Pre-handler `resolveTargetRegionId` and a post-auth `403` check caused `GET /coordinator/alerts/:simulatedId` to return `403 FORBIDDEN_REGION` or `403 FORBIDDEN` when queried without `includeSimulated=true` or without simulation-read permission, violating `05_API_SPECIFICATION.md` §1.4 (`OA-08`), which requires returning **`404 NOT_FOUND`** when querying a simulated record's UUID without both `includeSimulated=true` AND `simulation:read` permission.
   - *Correction Applied (Phase 5 Code State Preserved):* Evaluated `includeSimulated && hasSimPerm` via `getStaffAlert` before regional comparison so unauthorized/non-opted simulated UUID queries always return `404 NOT_FOUND` (zero existence or cross-region oracle). Under the frozen `34`-permission Phase 5 code baseline, `alertsRouter.ts` temporarily checked `analytics:read_region` / `analytics:read_platform`; see **Option B Addendum (§6)** below for the approved `simulation:read` / `simulation:create` specification alignment.

3. **Defect #3 — `SseEventBus` Replay Gap Detection, Client Resync Cursor & Cached Expired Alert Badge (`sseEventBus.ts`, `eventsRouter.ts`, `alertsRouter.ts`, `app.ts`, `PublicAlertsPanel.tsx`):**
   - *Finding:*
     - `SseEventBus.pollSince` checked `this.buffer.length === MAX_RETAINED_EVENTS` before setting `resyncRequired = true`, failing to flag gaps caused by 24h TTL eviction (`pruneExpired`) or server restarts (`sinceEventId > latestEventSeq`).
     - `PublicAlertsPanel.tsx` ignored `resyncRequired: true` in `runPollFallback` when `events` was empty and retained stale `lastEventSeqRef` on `resync_required`, failed to mark cached alerts whose `expiresAt` had elapsed while offline (`EXPIRED`), and `supersede` did not emit `ALERT_SUPERSEDED` to trigger immediate client alert-list refresh.
     - `eventsRouter.ts` lacked response `close` cleanup and `writableEnded`/`destroyed` guards before `res.write`.
   - *Correction Applied:* Added `evictedBeforeSeq` tracking across both capacity and TTL pruning plus `sinceEventId > latestEventSeq` detection in `SseEventBus`; added `safeWrite` and idempotent `req`/`res` `close` cleanup in `eventsRouter.ts`; emitted `ALERT_SUPERSEDED` on `supersede`; updated `PublicAlertsPanel.tsx` to reset `lastEventSeqRef` and reload `/alerts` on `resyncRequired`, and display `EXPIRED` badges for cached expired alerts.

4. **Defect #4 — Defense-in-Depth Guide Review Check in `listPublicAudioClips` (`backend/src/modules/preparedness/preparednessRepo.ts`):**
   - *Finding:* `listPublicAudioClips` joined `alerts` to require `PUBLISHED` + `is_simulated = false` for `ALERT` clips, but did not join `preparedness_guides` to verify `pg.is_reviewed = true` on `PREPAREDNESS_GUIDE` clips.
   - *Correction Applied:* Joined `preparedness_guides as pg` enforcing `pg.is_reviewed = true` alongside `ac.is_reviewed = true AND ac.is_simulated = false`.

---

## 3. Domain-by-Domain Audit Evidence

| Audit Area | Findings & Verification Summary |
|---|---|
| **Alert Lifecycle & Two-Person `DEC-06`** | Strict state transitions (`DRAFT` -> `VALIDATION` -> `REVIEW` -> `AUTHORIZED` -> `PUBLISHED` -> `WITHDRAWN`/`SUPERSEDED`), immutable post-review/authorization content (`409` on `PATCH`), `version` optimistic locks (`409`), same-author rejection on `REVIEW`/`PUBLISH` + author/reviewer exclusion on `AUTHORIZE` (`403` + `ALERT_TWO_PERSON_VIOLATION_DENIED` transactional outbox event), repeated `REVIEW` rejection (`409`), validation reset on `VALIDATION` edit, and parent `regionId`/`isSimulated` inheritance on `supersede`. Enforced in both TypeScript repo/tests and SQL `CHECK` constraints (`0004`). Duplicate-submission protection relies on `version` optimistic locking (`API-03`) rather than `Idempotency-Key` headers (none specified in `openapi.yaml` `/alerts*` paths; `Idempotency-Key` starts on Phase 6 `/distress-requests`). |
| **External CAP Source Safety** | `createMockCapAlertSourceAdapter()` in `alertSourceAdapter.ts` makes zero outbound HTTP calls, sets `isVerifiedPolicyApproved: false` and `autoPublishAllowed: false`, produces `DRAFT`-only candidates, and `alert_sources` SQL enforces `CHECK (source_type <> 'EXTERNAL_FEED' OR auto_publish_allowed = FALSE)`. `seedAlertSources` seeds `COORDINATOR_MANUAL`, `SIMULATED_DRILL`, and `EXTERNAL_CAP_MOCK` (`auto_publish_allowed = FALSE`, zero live alerts seeded). |
| **SSE & Polling Security (`OA-04`)** | `GET /api/v1/events` (`Last-Event-ID`) and `GET /api/v1/events/poll` require `SessionCookie`, active account, `NOTIFICATIONS_READ_OWN`, and `VERIFIED` status for `VOLUNTEER` (`403 VOLUNTEER_NOT_VERIFIED`). Under Option B (`36`-permission specification), `COORDINATOR`/`ADMINISTRATOR` simulated event visibility (`is_simulated=true`) requires **`simulation:read`** alongside `notifications:read_own` (existing frozen Phase 5 `eventsRouter.ts` temporarily checked `analytics:read_*`; see §6). Streams filter strictly by `regionIds` (global only for `ADMINISTRATOR`), exclude `isSimulated: true` from volunteers/responders, strip household PII (`NotificationRedactedPayloadSchema`), enforce 24h / 1,000-event retention with accurate `resyncRequired` gap/restart signaling, and clean up timers/listeners on close. |
| **Translations & Audio Provenance** | Public `GET /alerts*` exposes only `status = 'PUBLISHED'`, `isSimulated = false`, non-expired alerts with `isReviewed = true` (`HUMAN_AUTHORED`/`HUMAN_TRANSLATED`) translations; missing target translations fall back cleanly to official source language with explicit attribution. All 6 UI languages (`ta`, `en`, `hi`, `te`, `ml`, `kn`) include Phase 5 keys. Batch 04 `audio_clips` enforces exclusive arc (`num_nonnulls(preparedness_guide_id, alert_id) = 1`), `duration_seconds <= 300`, `byte_size > 0`, `is_reviewed = true`, `is_simulated = false`, zero synthetic audio, and reviewed text fallback. |
| **Database (`0004`) & API Conformance** | `0004` `.up.sql` & `.down.sql` are symmetric; `0001`–`0003` remain unaltered. All implemented routes, schemas, status codes, CSRF headers, and error envelopes align with `openapi.yaml` (`403`/`404`/`409`/`422`). **Spec Note Recorded:** `04_RBAC_PERMISSION_MATRIX.md` §5 (line 79) lists `FIELD_RESPONDER` with `Region` access on `GET /coordinator/alerts*`, whereas `openapi.yaml` (lines 2104, 2135) restricts `/coordinator/alerts*` to `[COORDINATOR, ADMINISTRATOR]` (`alerts:author`). Implementation adheres 1:1 to `openapi.yaml` (`FIELD_RESPONDER` uses `GET /alerts*` + `/events*`); this spec discrepancy is noted without modifying locked Phase 1 specs. |

---

## 4. Verification Evidence Split by Layer (Post-Final-Edit)

| Evidence Layer | Scope & Conditions | Exact Outcome |
|---|---|---|
| **1. Static Verification** | `eslint .`, `tsc --noEmit` (`shared`, `backend`, `frontend`), Batch 01–04 DDL inspection, Kysely SQL compilation (`DummyDriver` + `PostgresQueryCompiler`), Vite production bundle check | **`VERIFIED`** — Exit `0`. Citizen shell gzip bundle = **`126.16 kB`** (`122.41 kB` JS + `3.37 kB` CSS + `0.38 kB` HTML), split `CoordinatorAlertsPanel` chunk = **`8.77 kB` (`2.52 kB` gzip)**, PWA Workbox `6 entries (437.21 KiB)`. `npm audit --omit=dev` = **`found 0 vulnerabilities`**. |
| **2. Mocked / Unit / Integration Tests** | Full monorepo `vitest run` covering Phases 2–5: `@orbitra/shared` (`6/6`), `@orbitra/backend` (`33/33`), `@orbitra/frontend` (`9/9`) — **12 test files, 48/48 passed, 0 failed, 0 skipped** | **`VERIFIED`** — Covers Phase 5 lifecycle, `DEC-06` violations, repeated-review `409`, `VALIDATION` edit reset, `OA-08` `404` on simulated UUIDs, `SseEventBus` resync & isolation, `MockCapAlertSourceAdapter`, Phase 5 UI translation fallback/CSRF/`resyncRequired`/cached `EXPIRED`, plus full Phase 2–4 auth, CSRF, shelters, offline & Family Card regressions. |
| **3. Live Database Execution** | Actual PostgreSQL 16/17 + PostGIS 3.4 runtime execution of `0001`–`0004` DDL, `CHECK`/FK constraints, seeds (`seedAlertSources`), rollbacks, and spatial queries | **`BLOCKED`** — Local Windows PostgreSQL 17 lacks PostGIS (`POSTGIS=0`), Docker is unavailable (`DOCKER=False`), and no `.env` credentials exist (`DOT_ENV=False`). |
| **4. Real-Browser E2E Execution** | Live Chromium/Playwright browser walkthrough against live Express API + Postgres testing real SSE streaming, Workbox SW caching boundaries, IndexedDB Family Card, and cookie auth | **`BLOCKED`** — Unexecuted pending PostGIS runtime provisioning. |

### Exact Post-Final-Edit Command Results
- `npm run build -w @orbitra/shared` -> Exit `0`
- `npm run lint` (`eslint .`) -> Exit `0`
- `npm run typecheck` (`shared`, `backend`, `frontend`) -> Exit `0`
- `npm run test` -> Exit `0` (**12 files, 48/48 passed, 0 failed, 0 skipped**):
  - `@orbitra/shared`: 1 file, **6/6 passed** (`tests/shared.test.ts` `28ms`; `2.01s` total)
  - `@orbitra/backend`: 7 files, **33/33 passed** (`16.09s` total): `phase4PreparednessAndShelters.test.ts` (`5/5`), `phase5AlertsAndSse.test.ts` (`4/4`), `healthAndMiddleware.test.ts` (`4/4`), `migrationsStatic.test.ts` (`2/2`), `auditAndIdempotency.test.ts` (`4/4`), `configAndGuardrails.test.ts` (`6/6`), `phase3AuthAndRbac.test.ts` (`8/8`)
  - `@orbitra/frontend`: 4 files, **9/9 passed** (`14.74s` total): `phase5AlertsUi.test.tsx` (`3/3`), `phase3Onboarding.test.tsx` (`2/2`), `phase4CitizenShell.test.tsx` (`2/2`), `designSystem.test.tsx` (`2/2`)
- `npm run build` (`vite build`, `6.46s`, `152 modules`) -> Exit `0` (`index.html` `0.60 kB` / `0.38 kB` gz, `index-CgdVxFu5.css` `14.51 kB` / `3.37 kB` gz, `CoordinatorAlertsPanel-DiT56pNS.js` `8.77 kB` / `2.52 kB` gz, `index-Dzpr8-aH.js` `423.70 kB` / `122.41 kB` gz, `precache 6 entries (437.21 KiB)`)
- `npm audit --omit=dev` -> Exit `0` (**`found 0 vulnerabilities`**)

---

## 5. Open Conditions & Final Verdict

- **Outstanding Conditions:**
  1. Live PostgreSQL 16/17 + PostGIS 3.4 execution of Batches 01–04 (`0001`–`0004` migrations, rollbacks, `CHECK`/FK constraints, `seedAlertSources`, and spatial queries) remains **`BLOCKED`** pending environment provisioning.
  2. Real-browser Playwright E2E validation against live API + PostGIS (Workbox SW, live SSE reconnect, cross-origin cookies, `axe-core` WCAG scan) remains **`BLOCKED`**.
  3. Carried-forward conditions unchanged: 7 transitive dev-tooling advisories (`vitest` / `vite-plugin-pwa`), synthetic TN GIS boundary licensing (`PENDING_LICENSING_DO_NOT_USE_PROD`), MVP password-reset outbound delivery (`NOT IMPLEMENTED`), and reconciling the non-code `FIELD_RESPONDER` row note in `04_RBAC_PERMISSION_MATRIX.md` line 79 vs `openapi.yaml` lines 2104/2135 if desired in spec maintenance.
- **Explicit Phase Boundary:** **Phases 6–10 have NOT started.**

**Final Verdict:**

`APPROVE WITH SPECIFIC CONDITIONS`

---

## 6. Option B Authorization Specification Addendum (`34 -> 36` Permissions; Documentation Only)

- **Owner Decision Impact on Phase 5 Targets:** Under the approved **Option B** RBAC model (`04_RBAC_PERMISSION_MATRIX.md` §4–§5, `36` permissions total), `analytics:read_region` and `analytics:read_platform` are restricted strictly to aggregated analytics and MUST NOT substitute for simulated operational visibility or creation:
  - `GET /coordinator/alerts` and `GET /coordinator/alerts/{alertId}` (`?includeSimulated=true` & `OA-08` `404` gate) enforce **`simulation:read`** paired with `alerts:author`.
  - `GET /events` and `GET /events/poll` enforce **`simulation:read`** paired with `notifications:read_own` before streaming/returning `is_simulated = true` events (`VOLUNTEER`/`FIELD_RESPONDER` remain `is_simulated = false` only).
  - Authoring a simulated alert (`POST /alerts` with `isSimulated: true`) enforces `alerts:author` + **`simulation:create`** (`COORDINATOR`-scoped; `ADMINISTRATOR` denied `simulation:create`).
- **Frozen Phase 5 Code Boundary:** Existing Phase 5 source files (`backend/src/modules/alerts/alertsRouter.ts`, `eventsRouter.ts`) and migrations (`0004`) are **NOT modified** in this documentation-only pass. Migrating Phase 5 router runtime checks from `ANALYTICS_READ_*` to `SIMULATION_READ` / `SIMULATION_CREATE` is a required pending code alignment task once `packages/shared/src/constants/permissions.ts` (`34 -> 36`) is authorized for implementation.
