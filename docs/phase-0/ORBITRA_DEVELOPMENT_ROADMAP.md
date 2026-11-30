# ORBITRA — Dependency-Aware Development Roadmap (Approved Baseline)

**Project:** ORBITRA  
**Phase:** Phase 0 — Product Discovery & Technical Feasibility Audit  
**Reference:** Master System Blueprint (Section 14), Phase 0 Brief (Section K), Owner Decision `DEC-14`  
**Document Status:** Approved Phase 0 Roadmap Baseline (Incorporating `RDM-01`–`RDM-06` and `DEC-01`–`DEC-14`)

---

## 1. Roadmap Governance & Approved Corrections (`DEC-14`)

This roadmap **preserves the exact 11 original phases (`Phase 0` through `Phase 10`)** from the Master System Blueprint without adding extra phases or splitting existing phases into minor numbered subphases (`DEC-14`).

### Approved Roadmap Corrections (`RDM-01` to `RDM-06`)
1. **`RDM-01` — Continuous Testing:** Testing begins in **Phase 2** and continues through every phase (unit, integration, security, regression, and acceptance tests). Phase 10 is final comprehensive validation, not the start of testing.
2. **`RDM-02` — Transactional Audit Reliability:** Transactional outbox (or equivalent atomic mechanism) is designed in **Phase 1** and implemented when authorized implementation phases begin (Phase 2/3 onward).
3. **`RDM-03` — Assignment Cancellation Conflicts:** **Phase 7** and **Phase 8** explicitly handle responders working offline while assignments are cancelled/reassigned, ensuring stale offline updates never overwrite newer server decisions while preserving rejected responder notes for authorized review.
4. **`RDM-04` — Early Deployment Preparation:** **Phase 2** establishes dev/test environments; deployment compatibility, configuration management, health checks, and environment validation continue across Phases 2–9, culminating in **Phase 10** final release validation.
5. **`RDM-05` — Measurable Release Criteria:** Define measurable security, performance, recovery (RTO/RPO), and acceptance criteria in Phase 1; require reproducible test evidence at every phase gate (never claim pass without evidence).
6. **`RDM-06` — Phase 4 Backend Ownership:** Explicitly assigns **Preparedness and Shelter backend implementation** (database operations, APIs, authorization, and frontend functionality) to **Phase 4** so Phase 4 delivers complete vertical workflows, not a frontend-only shell.

---

## 2. Phase-by-Phase Execution Plan (Phases 0–10)

### Phase 0: Product Discovery and Feasibility
- **Objectives:** Validate vision, requirements, 5-role access model, architecture, offline/security realities, external integration feasibility, MVP boundaries, and risks prior to Phase 1.
- **Tasks:** Audit Master Blueprint; incorporate `DEC-01`–`DEC-14` and `RDM-01`–`RDM-06`; produce all 9 Phase 0 deliverables, Owner Decision Register, and Phase 0 Closure Report.
- **Dependencies:** ORBITRA Master System Blueprint.
- **Deliverables:** Nine Phase 0 deliverables + `ORBITRA_PHASE_0_OWNER_DECISION_REGISTER.md` + `ORBITRA_PHASE_0_CLOSURE_REPORT.md`.
- **Verification & Acceptance:** 15-point cross-document consistency audit; zero code/migrations/implementations created.
- **Exit Condition (Mandatory Gate):** Explicit Project Owner Phase 0 closure sign-off before Phase 1 may begin. (**Status:** `PHASE 0: APPROVED FOR CLOSURE BY PROJECT OWNER` — applies strictly to Phase 0; separate authorization required for Phase 1.)

### Phase 1: System Architecture & Engineering Specifications
- **Objectives:** Finalize concrete data models, OpenAPI 3.1 contracts, RBAC matrix, offline/sync protocol, measurable NFRs (`DEC-01`), RTO/RPO targets, worker recovery design, and DPDP retention/anonymization specs (`DEC-12`).
- **Tasks:** Author engineering handbook (`01`–`10` docs); specify PostgreSQL + PostGIS schema (`is_simulated`, nullable guest `submitted_by_user_id`, `distress_request_updates`, `assignment_household_outcomes`, `resource_inventory_movements`, `idempotency_records`, `audit_outbox` per `RDM-02`); define OpenAPI 3.1 contracts for all MVP modules (excluding deferred Tier 2/4 features per `DEC-02`, `DEC-04`, `DEC-05`, `DEC-11`); select ORM/query builder, Zod schemas, Workbox strategy, and verify Tamil Nadu GIS boundary licensing; define measurable acceptance benchmarks (`RDM-05`).
- **Dependencies:** Project Owner approval of Phase 0 Closure Report.
- **Deliverables:** Approved Phase 1 Engineering Handbook (`01`–`10`), OpenAPI 3.1 contracts, and logical/physical data specifications.
- **Verification & Acceptance:** Architecture, security, and API contract review against all 14 Owner Decisions and Corrections A–J.
- **Exit Condition:** Explicit Project Owner sign-off on Phase 1 specifications before implementation begins.

### Phase 2: Foundation and Design System
- **Objectives:** Establish repository structure, dev/test environments (`RDM-04`), CI continuous testing pipeline (`RDM-01`), running React/Express/PostgreSQL+PostGIS baseline, design system, 6-language i18n framework, and foundational transactional audit/idempotency middleware (`RDM-02`).
- **Tasks:** Initialize monorepo; configure TypeScript, module-boundary linting, Pino redacted logging, Zod error contract, transactional `audit_outbox`/`audit_logs` middleware (`RDM-02`), `idempotency_records` middleware, DB migrations + Tamil Nadu demo region seed, 6-language i18n loader, shared accessible UI components, `/health/live` & `/health/ready` checks, and `AI_ENABLED=false` config guardrail (`DEC-13`).
- **Dependencies:** Phase 1 approved technical specifications.
- **Deliverables:** Running dev/test environment (`RDM-04`), CI automated test runner (`RDM-01`), baseline foundation with health checks, audit outbox, and idempotency hooks.
- **Verification & Acceptance (`RDM-01`, `RDM-05`):** Reproducible unit/integration tests verify migrations, health checks, module boundaries, transactional audit outbox atomicity, idempotency replay, and 6-language rendering.
- **Exit Condition:** Reproducible green CI test evidence and verified deployment-compatible foundation.

### Phase 3: Authentication, Authorization, Regions & Volunteer Onboarding
- **Objectives:** Implement secure staff/volunteer session authentication, guest token primitives, strict backend regional isolation (`DEC-05`), and the 5-role + volunteer verification model (`DEC-10`, `Correction F`).
- **Tasks:** Implement Argon2id + `HttpOnly` sessions + CSRF; implement central 7-dimension RBAC + `region_id` backend guards (REST & SSE scoping foundation); implement Region/District/Taluk/Locality spatial containment APIs; implement Volunteer lifecycle (`REGISTERED → PENDING_VERIFICATION → VERIFIED / REJECTED → SUSPENDED`) with staff approval; emit transactional audit events; validate env config (`RDM-04`).
- **Dependencies:** Phase 2 foundation.
- **Deliverables:** Auth, Region, and Volunteer APIs + Staff/Volunteer onboarding UI views + automated security & negative authorization test suite.
- **Verification & Acceptance (`RDM-01`, `RDM-05`):** Automated security/regression tests prove unapproved volunteers, cross-region access, self-escalation, and unauthenticated requests fail (`401/403`) with audit entries recorded.
- **Exit Condition:** Reproducible RBAC and regional isolation test evidence passing.

### Phase 4: Citizen Application (Preparedness, Shelters, Localization & Citizen Shell)
- **Objectives:** Deliver **complete vertical workflows (backend + database + APIs + authorization + frontend)** for Citizen Preparedness and Shelter Directory (`RDM-06`), device-only Family Emergency Card (`DEC-08`), and the single-origin code-split Citizen PWA shell (`~300 KB` gzipped target baseline per `DEC-01`).
- **Tasks:** Implement **Phase 4 backend DB operations, APIs, and RBAC (`RDM-06`)** for `preparedness_guides`, `emergency_checklists`, `emergency_contacts`, and `shelters` (exposing operational status, `last_verified_at`, capacity, and stale/unverified indicators per `Correction G`, plus scoped shelter-status updates); build Citizen PWA shell, 6-language selector, bounded prerecorded human-reviewed emergency audio clips with mandatory reviewed text fallback (`DEC-07`), device-only IndexedDB Family Emergency Card (`DEC-08` with one-tap deletion & shared-device/eviction notices), and Citizen alert/distress UI views wired to Phase 1 OpenAPI contracts.
- **Dependencies:** Phase 2 design system/i18n + Phase 3 RBAC/regions + Phase 1 OpenAPI contracts.
- **Deliverables:** Complete end-to-end Citizen Preparedness & Shelter backend + frontend vertical workflow, device-only Family Card, and Citizen shell bundle-size measurement (`DEC-01`).
- **Verification & Acceptance (`RDM-01`, `RDM-05`, `RDM-06`):** Unit, integration, security (shelter write authorization), and Playwright E2E tests confirm language switching, shelter freshness/staleness display, device-only family card deletion (zero network sync), WCAG checks, and shell bundle measurement.
- **Exit Condition:** Verified full-stack Phase 4 preparedness/shelter workflows passing with reproducible test evidence.

### Phase 5: Alert Management & Localization Integration
- **Objectives:** Deliver the complete alert lifecycle with **two-person review & authorization (`DEC-06`)**, strict `is_simulated` separation (`DEC-03`), translation provenance/versioning (`Correction H`), region-scoped SSE + polling (`Correction I`), and live Citizen alert consumption.
- **Tasks:** Implement Alert CRUD & 6-state lifecycle enforcing author ≠ reviewer/publisher (`DEC-06`) and `is_simulated` isolation (`DEC-03`); implement 4-tier content separation tracking translation provenance, reviewer, and version (`Correction H`); expose bounded prerecorded language-reviewed emergency guidance clips with mandatory reviewed text fallback while keeping online TTS/dynamic synthesis deferred (`DEC-07`); implement `AlertSourceAdapter` with Mock/Simulated CAP adapter (external feeds gated behind `DEC-06` verification); implement region-scoped SSE (`Last-Event-ID`) + authenticated polling fallback (`Correction I`).
- **Dependencies:** Phase 3 RBAC/regions + Phase 4 Citizen Alert view.
- **Deliverables:** Coordinator Alert Authoring/Review/Publish console, Alert & Localization APIs, SSE/polling stream, localized Citizen Alert feed.
- **Verification & Acceptance (`RDM-01`, `RDM-05`):** Tests verify same-user publish rejection (`403`), `[SIMULATED]` isolation, translation fallback to reviewed source language, SSE regional isolation + reconnect recovery, and E2E alert publication.
- **Exit Condition:** Verified two-person alert lifecycle and Citizen alert delivery with reproducible evidence.

### Phase 6: Distress Reporting and Incident Management
- **Objectives:** Deliver guest structured-text distress reporting (`DEC-02`, `DEC-04`), secure `POST` tracking (`Correction C`), non-destructive Relative Append (`DEC-09`), spatial duplicate suggestions, and household-preserving Incident triage (`Correction D`).
- **Tasks:** Implement `POST /distress-requests` with `client_submission_id` idempotency (including lost-HTTP-response recovery), hashed `request_access_tokens` (expiry/revocation/replay protection), and CGNAT-safe throttling; implement `POST /distress-requests/track` (zero URL query secrets); implement non-destructive Relative Append (`DEC-09`) with auth/ownership verification and change history; implement PostGIS `ST_DWithin` duplicate suggestions, Incident lifecycle, and audited link/unlink preserving every household record (`Correction D`).
- **Dependencies:** Phase 3 auth/regions + Phase 4 Citizen shell.
- **Deliverables:** Guest Distress submission/tracking/append workflows + Coordinator Incident Triage & Clustering console.
- **Verification & Acceptance (`RDM-01`, `RDM-05`):** Security & E2E tests verify guest submission without login, idempotent retry on simulated dropped response, URL-token absence, `403` on unauthorized tracking/append, non-destructive relative append history, and household preservation across clustering/unlinking.
- **Exit Condition:** Verified distress persistence, tracking security, and household-preserving incident organization.

### Phase 7: Prioritization, Resources, Assignments & Field Operations
- **Objectives:** Deliver deterministic explainable prioritization (`DEC-13`), separated reusable assets vs. consumable inventory (`Correction E`), concurrency-safe assignment dispatch, and Field Responder operations with conflict-safe per-household outcomes (`RDM-03`).
- **Tasks:** Implement deterministic explainable priority engine (`AI_ENABLED=false`) + audited coordinator overrides; implement reusable assets/teams separate from consumable inventory (`resource_inventory_movements`, preventing negative inventory and double assignment); implement assignment lifecycle (`version` optimistic locking); build Field Responder views with minimum household PII, immediate revocation on completion/cancellation, per-household outcomes, and conflict handling (`RDM-03`: preserve rejected stale updates for coordinator review); update Citizen tracker status.
- **Dependencies:** Phase 3 RBAC/volunteers + Phase 6 Incidents.
- **Deliverables:** Explainable Prioritization engine, Asset & Inventory manager, Assignment dispatcher, Field Responder portal.
- **Verification & Acceptance (`RDM-01`, `RDM-05`):** Concurrency tests prove zero double assignments and zero negative inventory; negative auth tests prove responder PII revocation on completion/cancellation; conflict tests verify `409` on stale transition + note preservation (`RDM-03`).
- **Exit Condition:** Verified dispatch, inventory integrity, and responder completion workflow with reproducible evidence.

### Phase 8: Offline Resilience & Synchronization Hardening
- **Objectives:** Complete and stress-test offline PWA precaching, IndexedDB persistence across restarts, lifecycle-driven queue sync, lost-response recovery, and offline responder assignment-conflict resolution (`RDM-03`, `Correction A`).
- **Tasks:** Configure Workbox precaching for Citizen shell, 6-language packs, preparedness guides, and cached alerts/shelters (with staleness indicators); harden IndexedDB queues for Citizen distress drafts/appends and Responder pre-fetched active tasks; implement lifecycle sync (`online`, `visibilitychange`, startup) + Chromium `BackgroundSync` with backoff; test and enforce `409 Conflict` handling preserving rejected responder notes when assignments were cancelled/reassigned offline (`RDM-03`) and purging responder caches on completion/revocation.
- **Dependencies:** Phases 4–7 full-stack workflows (built atop Phase 2 idempotency foundations).
- **Deliverables:** Hardened Citizen & Responder offline sync engine, storage-quota/eviction warnings, and automated offline/network-drop E2E test suite.
- **Verification & Acceptance (`RDM-01`, `RDM-05`):** Playwright offline/flaky-network tests prove: (a) cached preparedness/shelters/alerts render offline with freshness timestamps; (b) `Saved Locally` never displays `Server Confirmed` prior to server ack; (c) dropped HTTP response + reconnect syncs once without duplicates; (d) stale offline responder updates against cancelled assignments never overwrite server state and preserve notes for review (`RDM-03`).
- **Exit Condition:** Verified offline persistence, idempotent sync, and conflict-preservation evidence.

### Phase 9: Notifications, Analytics and Administration
- **Objectives:** Deliver authoritative in-app notifications (`DEC-11`), atomic worker processing (`Correction J`), `is_simulated`-separated analytics (`DEC-03`), and Administrator governance/retention tools (`DEC-12`).
- **Tasks:** Implement in-app notification center + delivery logs + atomic worker claiming/retries/DLQ/crash recovery (`Correction J`, keeping SMS deferred per `DEC-11`); implement regional & platform analytics strictly separating real vs. `is_simulated` records (`DEC-03`); implement Admin console for 5-role/user management, regions, alert sources, translation review/provenance governance, tamper-resistant audit explorer, system health, and retention/anonymization jobs preserving audit integrity (`DEC-12`, `Correction B`).
- **Dependencies:** Phases 3–8 operational data and transactional audit outbox.
- **Deliverables:** In-app notification & worker system, `is_simulated`-filtered Analytics dashboard, Admin governance console.
- **Verification & Acceptance (`RDM-01`, `RDM-05`):** Tests verify worker crash recovery/DLQ without duplicate notifications, analytics isolation of `is_simulated`, retention anonymization preserving audit integrity, and zero unverified SMS claims (`DEC-11`).
- **Exit Condition:** Verified administrative, analytics, worker, and notification workflows.

### Phase 10: Testing, Security Hardening, Performance & Deployment
- **Objectives:** Execute full end-to-end validation, security penetration checks, `k6` surge load benchmarking (`DEC-01`), backup/restore RTO/RPO drills (`Correction J`), legal DPDP pre-launch check (`DEC-12`), and final deployment validation (`RDM-04`, `RDM-05`).
- **Tasks:** Execute full Blueprint Section 16 Tamil Nadu flood scenario (`[SIMULATED]` mode) E2E suite; run OWASP API/authz/CSRF/CGNAT-throttling security suite & dependency audit; run `k6` load benchmarks against Phase 1 NFRs (`DEC-01` ~500 ms p95 @ 100 req/s target) and Citizen shell size checks; execute PostgreSQL backup & point-in-time restore drill verifying RTO/RPO targets (`Correction J`); verify DPDP legal review status before any real citizen pilot (`DEC-12`); finalize deployment runbooks (`RDM-04`).
- **Dependencies:** Phases 0–9 complete with passing phase-gate test evidence.
- **Deliverables:** Reproducible E2E, security, `k6` performance, and backup/restore evidence packages (`RDM-05`), deployment runbooks, and release candidate sign-off report.
- **Verification & Acceptance (`RDM-05`):** Zero critical/high security defects; reproducible `k6` & restore metrics meeting Phase 1 targets; 100% of Blueprint Section 15 acceptance criteria verified; all deferred Tier 2–4 features cleanly excluded or gated.
- **Exit Condition:** Explicit Project Owner final release approval.
