# 09 — ORBITRA Engineering Execution Roadmap (Phase 1 Locked Plan)

**Project:** ORBITRA  
**Phase:** Phase 1 — Architecture & Engineering Specifications  
**Baseline:** Preserves Exact Phases `0`–`10` (`DEC-14`) & Corrections `RDM-01`–`RDM-06`  
**Document Status:** Phase 1 Locked Roadmap (Execution of Phases 2+ Not Authorized Until Phase 1 Exit Sign-Off)

---

## 1. Phase Continuity & Governance (`DEC-14`, `RDM-01`–`RDM-06`)

- **Original 11 Phases Preserved (`Phase 0`–`Phase 10`):** Zero phases added or split into minor numbered subphases.
- **Embedded Corrections:**
  - `RDM-01`: Continuous testing (`Vitest`, `Playwright`, security, regression) starts in **Phase 2** and runs in every phase.
  - `RDM-02`: Transactional `audit_outbox` defined in **Phase 1** (`03_DATABASE_DESIGN.md`) and implemented in **Phase 2–3**.
  - `RDM-03`: Phases **7 & 8** handle offline responder assignment cancellation conflicts (`409 Conflict` + note preservation).
  - `RDM-04`: Deployment configs, health probes, and environment validation start in **Phase 2** and continue through **Phase 10**.
  - `RDM-05`: Every phase gate requires reproducible test evidence against measurable criteria (`10_TESTING_AND_ACCEPTANCE.md`).
  - `RDM-06`: **Phase 4** explicitly owns Preparedness & Shelter backend DB operations, APIs, RBAC, and frontend workflows.

---

## 2. Phase 1 Stack & External Verification Status

| Area | Locked Phase 1 Engineering Decision | External Verification Gate Status |
|---|---|---|
| **Frontend** | React + TypeScript + Vite + Tailwind + `vite-plugin-pwa` (Workbox) + `idb` + Zod | Self-contained (MVP Ready) |
| **Backend** | Node.js + Express 5 + TypeScript + Kysely + Zod + Pino + `argon2` | Self-contained (MVP Ready) |
| **Database** | PostgreSQL 16 + PostGIS 3.4 (`EPSG:4326`) + SQL migrations | Self-contained (MVP Ready) |
| **Tamil Nadu GIS Data** | 1 demo TN district boundary GeoJSON (`source_name` + `license_type` tracked in `geographic_boundaries`) | **Pending Phase 2 Seed Audit** (`RSK-INT-05`) |
| **Alert Feeds (`SACHET`/`IMD`/`CWC`/`INCOIS`)** | `AlertSourceAdapter` contract; MVP uses manual + `[SIMULATED]` mock adapter | **Unverified / Gated (`DEC-06`)** |
| **Bhashini / Online TTS** | Human-reviewed 6-lang templates + bounded prerecorded clips in MVP (`DEC-07`) | **Unverified / Deferred (`DEC-07`)** |
| **SMS (`TRAI DLT`)** | Authoritative In-App + SSE/Polling in MVP; `SMS_ENABLED=false` | **Unverified / Deferred (`DEC-11`)** |
| **Gemini AI** | `AI_ENABLED=false` default; zero-PII adapter contract only | **Disabled by Default (`DEC-13`)** |

---

## 3. Phase 2–10 Execution Gates (Authorized Only After Owner Phase 1 Sign-Off)

| Phase | Core Implementation & Backend Ownership | Mandatory Phase Gate Evidence (`RDM-01`, `RDM-04`, `RDM-05`) |
|---|---|---|
| **Phase 0** | Product Discovery & Technical Feasibility Audit | **`PHASE 0: APPROVED FOR CLOSURE BY PROJECT OWNER`** |
| **Phase 1** | Engineering Handbook (`01`–`10`), OpenAPI 3.1, Traceability, Completion Report | Current phase — awaiting Project Owner Phase 1 approval |
| **Phase 2** | Monorepo, CI, dev/test env, `/health/*`, Kysely/PostGIS migrations (Batch 01), `audit_outbox` + `idempotency_records`, 6-lang i18n, UI kit | Green CI: migration tests, transactional audit atomicity test, idempotency replay test, env config boot test |
| **Phase 3** | Staff/Volunteer auth (Argon2id/CSRF/sessions), 5-role RBAC, `region_id` isolation, Volunteer verification lifecycle | Negative RBAC & cross-region isolation suite (`401/403` for pending volunteers & cross-region reads) |
| **Phase 4** | **Full-stack Preparedness & Shelters (`RDM-06`):** DB + APIs + RBAC + Citizen PWA shell (`<=300KB` gz target), bounded audio clips (`DEC-07`), device-only Family Card (`DEC-08`) | Bundle check (`<=300KB` gz), shelter status authz & staleness E2E, zero-network-sync Family Card check, `axe-core` WCAG scan |
| **Phase 5** | Two-person Alert lifecycle (`DEC-06`), `is_simulated` isolation (`DEC-03`), translation provenance/fallbacks, region-scoped SSE + polling | Same-author publish rejection (`403`), `[SIMULATED]` isolation tests, SSE `Last-Event-ID` reconnect & fallback tests |
| **Phase 6** | Guest structured-text distress (`DEC-02`, `DEC-04`), `POST /track` security, Relative Append (`DEC-09`), PostGIS duplicate clustering & household-preserving Incidents | Idempotent dropped-response recovery test, URL-token absence check, non-destructive append & household link/unlink E2E |
| **Phase 7** | Deterministic priority engine + override audits, separated reusable assets vs. consumable inventory, `version`-locked dispatch, Responder task execution & household outcomes | Concurrency tests (zero double-assign, zero negative stock), `409` cancellation conflict test (`RDM-03`), responder PII revocation test |
| **Phase 8** | Workbox precaching, IndexedDB persistent queues, lifecycle sync (`online`/`visibilitychange`/`SyncManager`), lost-response recovery & conflict UI | Playwright offline/flaky-network E2E across restart, honest local vs. server status, `409` responder note preservation (`RDM-03`) |
| **Phase 9** | In-app notifications (`DEC-11`), atomic worker (`SKIP LOCKED`/DLQ), `is_simulated`-separated analytics, Admin console & retention/anonymization jobs | Worker crash-recovery/DLQ tests, analytics isolation check, PII anonymization preserving `audit_logs` |
| **Phase 10** | Full Section 16 Tamil Nadu flood E2E demo, OWASP security scan, `k6` surge test (`DEC-01`), backup/restore RTO/RPO drill, DPDP legal gate (`DEC-12`) | Reproducible `k6` (`p95 <= 500ms @ 100 req/s`), `RTO <= 4h`/`RPO <= 15m` restore log, 0 critical/high vulns, legal sign-off |

---

## Post-Phase-10 Owner-Authorized Enhancement Increment (`DEC-04-ADD`, 2026-12-14)

- **Scope:** Additive Citizen Emergency Profile (`0008` migration, `/api/v1/citizens/*`, `/api/v1/admin/citizens/*`) and Quick Emergency intake (`/quick-emergency` with `LIVE_GPS`/`SAVED_HOME`/`SAVED_WORKPLACE`/`MANUAL` distinction and browser speech-to-text) integrated without renumbering original Phases 0–10 or breaking guest workflows (`DEC-04`), Family Card local-only rules (`DEC-08`), or deferred items (`DEC-02`, `DEC-11`, `DEC-12`, `DEC-13`).
