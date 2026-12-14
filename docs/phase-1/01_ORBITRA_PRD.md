# 01 — ORBITRA Product Requirements Document (Phase 1 Locked Specification)

**Project:** ORBITRA — *Networked Emergency Response & Action Mobilization* (`Connect • Inform • Protect`)  
**Phase:** Phase 1 — Architecture & Engineering Specifications  
**Upstream Baseline:** Approved Phase 0 Documentation (`DEC-01`–`DEC-14`, `RDM-01`–`RDM-06`)  
**Initial Geographic Focus:** Tamil Nadu, India (One Demonstration District; Multi-Region Schema from Day 1)  
**Document Status:** Phase 1 Specification (Pending Project Owner Phase 1 Sign-Off)

---

## 1. Scope & Binding Governance Constraints

This Phase 1 PRD translates the approved Phase 0 baseline into deterministic engineering specifications without altering, reversing, or weakening any Project Owner decision (`DEC-01`–`DEC-14`).

### 1.1 Binding MVP Inclusions & Explicit Deferrals
- **Included in MVP:**
  - Exactly **5 primary roles** (`Citizen`, `Volunteer`, `Coordinator`, `Field Responder`, `Administrator`) (`DEC-10`).
  - Guest citizen distress reporting (structured text only) and secure `POST` tracking (`DEC-02`, `DEC-04`).
  - Non-destructive **Relative Append** with verified ownership/token/coordinator attribution (`DEC-09`).
  - Mandatory `is_simulated` isolation and `[SIMULATED]` labelling across all operational records (`DEC-03`).
  - Two-person review and authorization for coordinator-authored alerts (`DEC-06`).
  - 6 initial languages (`ta`, `en`, `hi`, `te`, `ml`, `kn`) with human-reviewed UI/safety templates and **bounded prerecorded human-reviewed emergency audio clips** for essential guidance, with **reviewed text as mandatory fallback** and zero core-workflow dependency on audio (`DEC-07`).
  - Full-stack Phase 4 Preparedness & Shelter Directory (`RDM-06`) with freshness/stale indicators + **device-only IndexedDB Family Emergency Card** (`DEC-08`).
  - Distinct household-preserving Incidents with advisory PostGIS clustering, deterministic explainable prioritization, separated reusable assets vs. consumable inventory, concurrency-safe assignments, and offline-capable Field Responder updates preserving rejected notes on server cancellations (`RDM-03`).
  - Authoritative DB-backed in-app notifications (`DEC-11`) and transactional audit outbox (`RDM-02`).
  - **`AI_ENABLED=false` by default** (`DEC-13`).
- **Explicitly Excluded / Deferred from MVP (Must NOT be built or exposed as active MVP UI):**
  - Distress photo/audio file attachments (`DEC-02` → Post-MVP Tier 2).
  - Citizen registration & guest-account linking (`DEC-04` → Post-MVP Tier 2).
  - User-facing cross-region coordination & mutual-aid UI (`DEC-05` → Post-MVP Tier 2).
  - Online TTS / dynamic audio synthesis, full downloadable offline audio packs, & expanded audio libraries (`DEC-07` → Post-MVP / Future).
  - Live SMS notifications (`DEC-11` → Tier 4 until TRAI DLT compliance verified).
  - Live external alert auto-publishing (`SACHET`/`IMD`/`CWC`/`INCOIS` → `DEC-06` Tier 4 until authenticity/permissions/policy verified).
  - Gemini / AI-assisted processing (`DEC-13` → `AI_ENABLED=false` default; Tier 4 optional).
  - Browser-based BLE mesh (`Not feasible` in browser PWA; Tier 3 native mobile future).

---

## 2. Engineering Functional Specifications (`FR-*`)

### 2.1 Auth, Identity & Volunteer Lifecycle (`FR-AUTH`)
- **`FR-AUTH-01` (Guest Citizen Mode):** Citizens access alerts, preparedness guides, shelter directory, device-only family card, distress submission, relative append, and status tracking without authentication accounts (`DEC-04`).
- **`FR-AUTH-02` (Guest Tracking Credential):** Upon server commit of a distress request, the backend issues a non-sequential Reference ID (`ORB-<REGION_CODE>-<8-ALPHANUM>`) and a 128-bit cryptographic tracking secret (`tracking_secret`). Only the HMAC-SHA256/SHA-256 hash is stored in `request_access_tokens` with configurable expiry, revocation flag, and replay/rate-limit counters.
- **`FR-AUTH-04` (Staff/Volunteer Sessions):** Argon2id password hashing; opaque 256-bit session tokens stored hashed server-side in `sessions`; `HttpOnly`, `Secure`, `SameSite=Lax` cookies; CSRF synchronizer/double-submit token on state-changing routes; idle timeout (8h) and absolute timeout (24h) configurable per security spec; instant server-side revocation.
- **`FR-AUTH-05` (Volunteer Verification Lifecycle):** States: `REGISTERED → PENDING_VERIFICATION → VERIFIED / REJECTED → SUSPENDED`. APIs must return `403 Forbidden` for any operational task, volunteer opportunity list, or shelter-status mutation unless `volunteer_profiles.verification_status === 'VERIFIED'` (`DEC-10`).
- **`FR-AUTH-06` (7-Dimension Backend AuthZ):** Every protected REST route and SSE stream enforces `(identity, role, lifecycle_status, permission, region_scope, ownership/assignment_scope, operational_status + is_simulated)`.

### 2.2 Regions & Geography (`FR-REG`)
- **`FR-REG-01` (Geographic Hierarchy):** `regions` (State/Operational Region) → `districts` → `localities` (Taluk/Ward/Village), storing `EPSG:4326` `MultiPolygon` boundaries in `geographic_boundaries`.
- **`FR-REG-02` / `FR-REG-03` (Regional Isolation):** Every staff operational query filters strictly by `user_region_assignments` on the backend. One Tamil Nadu demonstration district is seeded with documented boundary licensing (`DEC-05`).
- **`FR-REG-04` (Deferred Cross-Region UI):** Zero cross-region transfer or mutual-aid UI routes exist in MVP (`DEC-05`).
- **`FR-REG-05` (Boundary Fallback):** When voluntary GPS is missing or falls outside seeded polygons, distress intake accepts explicit `district_id` + `locality_id` + manual address/landmark.

### 2.3 Alert Management & Localization (`FR-ALT`, `FR-LOC`)
- **`FR-ALT-01` / `FR-ALT-02` (Two-Person Alert Lifecycle):** States: `DRAFT → VALIDATION → REVIEW → AUTHORIZED → PUBLISHED → EXPIRED / WITHDRAWN / SUPERSEDED`. For coordinator-authored operational alerts, database/service guards enforce `author_user_id != reviewer_user_id`, `author_user_id != authorizer_user_id`, `reviewer_user_id != authorizer_user_id`, and `author_user_id != publisher_user_id`, with full approval evidence before `PUBLISHED` (`DEC-06`, `DB-03`, `API-03`).
- **`FR-ALT-03` (External Feed Gate):** External adapters (`SACHET`, `IMD`, `CWC`, `INCOIS`) cannot transition alerts to `PUBLISHED` automatically until authenticity, legal permissions, and publication policy are verified (`DEC-06`). MVP seeds a `[SIMULATED]` mock adapter for testing/demo only.
- **`FR-ALT-04` / `FR-ALT-05` (Spatial Targeting & `is_simulated`):** Alerts target `alert_geographies` polygons/regions. Public endpoints (`GET /alerts`) return only `PUBLISHED` non-simulated alerts (`API-02`). Simulated alerts require `is_simulated = true` and persistent `[SIMULATED]` UI labels (`DEC-03`).
- **`FR-LOC-01`–`FR-LOC-05` (6 Languages & Content Tiers):** `ta`, `en`, `hi`, `te`, `ml`, `kn`. Four visually separated tiers: (1) Official Original, (2) Reviewed Simplified, (3) Translated (carrying `provenance`, `reviewer_user_id`, `is_reviewed`, `content_version`), (4) Optional AI-Assisted (`AI_ENABLED=false` default per `DEC-13`). Machine-translated/AI outputs are never auto-published as reviewed emergency instructions.
- **`FR-LOC-06` (Bounded Audio Support — `DEC-07`):**
  - **MVP:** Bounded static collection of prerecorded, language-reviewed MP3/Opus clips (`audio_clips` metadata table) mapped strictly to essential preparedness/hazard guidance templates. Reviewed text is always rendered alongside and serves as mandatory fallback if audio fails or is offline/unavailable. Core reporting and alert workflows have zero dependency on audio playback.
  - **Post-MVP / Future:** Online TTS, dynamic audio synthesis, full downloadable offline audio packs, and expanded audio libraries.

### 2.4 Preparedness, Shelters & Family Card (`FR-PREP` — Phase 4 Full-Stack Ownership `RDM-06`)
- **`FR-PREP-01`:** Phase 4 implements PostgreSQL tables, backend APIs, RBAC, and PWA UI for `preparedness_guides`, `emergency_checklists`, and `emergency_contacts` across all 6 languages.
- **`FR-PREP-02` (Shelter Freshness):** `shelters` exposes `operational_status` (`OPEN`, `FULL`, `CLOSED`, `AT_RISK`, `UNVERIFIED`), `capacity_total`, `capacity_occupied`, `last_verified_at`, and `verified_by_user_id`. UI displays explicit stale/unverified warnings if `last_verified_at` is null or exceeds the configured staleness threshold (e.g., > 6 hours).
- **`FR-PREP-03` (Device-Only Family Card — `DEC-08`):** Stored solely in browser IndexedDB (`family_emergency_card` object store). Zero backend endpoints or network sync payloads. UI mandates: one-tap permanent local deletion, shared-device privacy notice, and storage-eviction disclaimer.

### 2.5 Distress Reporting, Relative Append & Incidents (`FR-DIST`, `FR-INC`)
- **`FR-DIST-01`–`FR-DIST-04`:** Structured text-only submission (`DEC-02`) with `client_submission_id` UUIDv4 idempotency (`Idempotency-Key`), voluntary GPS + manual address/landmark, 8 categories (`EVACUATION`, `MEDICAL`, `DRINKING_WATER`, `FOOD_SUPPLIES`, `INFANT_CARE`, `ELDERLY_ASSISTANCE`, `MOBILITY_ASSISTANCE`, `OTHER`), affected count, water depth indicator, urgency, notes, min contact. Tracking exclusively via `POST /api/v1/distress-requests/track` (no query-string tokens).
- **`FR-DIST-05` (Non-Destructive Relative Append — `DEC-09`, `DB-12`):** Appends an immutable `distress_request_updates` record (actor type: `GUEST_TOKEN` or `COORDINATOR`, `sequence_no`, previous & resulting effective state snapshots) while leaving original `distress_requests` fields untouched and updating `effective_*` triage columns transactionally.
- **`FR-INC-01`–`FR-INC-04` (Household-Preserving Incidents):** `distress_requests` and `incidents` are distinct. PostGIS `ST_DWithin` + time-window clustering generates advisory `incident_relationships`/duplicate suggestions. Coordinators explicitly link/unlink households without destructive merging (`OPEN → VERIFIED → IN_PROGRESS → RESOLVED → CLOSED` + `INVALID` / `DUPLICATE_CLOSED`).

### 2.6 Prioritization, Resources, Assignments & Field Ops (`FR-PRI`, `FR-RES`, `FR-OPS`)
- **`FR-PRI-01`–`FR-PRI-03`:** Deterministic weighted rule engine (0–100 score + P1–P4 band + JSON factor breakdown) operating independently of AI (`DEC-13`) on both ungrouped requests and incidents. Overrides require `override_reason` and write to `incident_priority_history` + `audit_outbox`.
- **`FR-RES-01`–`FR-RES-02`:** Strictly separates **reusable assets/teams** (`resources` + `response_teams` with `version` locking) from **consumable inventory** (`resource_inventory_items` tracking `quantity_on_hand`, `quantity_reserved`, and generated `quantity_available >= 0` + append-only idempotent `resource_inventory_movements` per `DB-04`). Both enforce `is_simulated` composite FKs (`DB-02`).
- **`FR-OPS-01`–`FR-OPS-03`:** Assignment states: `CREATED → ASSIGNED → ACCEPTED → IN_PROGRESS → COMPLETED` + `DECLINED`, `CANCELLED`, `REASSIGNED`. Responders view active assigned tasks + minimum household PII only, record per-household outcomes (`assignment_household_outcomes`), and queue updates offline. Stale offline transitions against newer cancellations/reassignments return `409 OFFLINE_ASSIGNMENT_STALE_CONFLICT` with `conflictDetails`, preserve rejected notes in `field_updates` (`sync_conflict_status = 'PRESERVED_FOR_REVIEW'`) for coordinator resolution (`API-07`, `RDM-03`), and trigger local cache purge.

### 2.7 Notifications, Audit & Administration (`FR-NOTIF`, `FR-ADM`)
- **`FR-NOTIF-01`:** DB-backed in-app notifications (`notifications`) + region/user-scoped SSE (`Last-Event-ID`) + authenticated polling fallback. SMS remains deferred (`DEC-11`).
- **`FR-ADM-01`–`FR-ADM-02`:** Analytics exclude `is_simulated = true` by default (`DEC-03`). Transactional `audit_outbox` → append-only `audit_logs` guarantees zero silent audit loss (`RDM-02`). Admin console manages staff, 5 roles, regions, languages, simulation data purge, worker DLQ/health, and retention policies (`DEC-12`).

---

## 3. Measurable Non-Functional Requirements (`NFR-*`)

*(Note: Performance and recovery numbers below are **Phase 1 planning targets** requiring formal verification in Phases 2–10 per `DEC-01` and `RDM-05`; they must never be represented as measured performance prior to reproducible test evidence.)*

| ID | Category | Measurable Planning Target / Requirement | Verification Method |
|---|---|---|---|
| `NFR-PERF-01` | Bundle Budget (`DEC-01`) | Citizen initial PWA shell `<= 300 KB` gzipped (excluding lazy staff routes and optional audio clips). | Vite bundle analyzer CI check (Phase 4 & 10) |
| `NFR-PERF-02` | Intake Latency (`DEC-01`) | `POST /api/v1/distress-requests` `p95 <= 500 ms` under `100 req/s` simulated burst workload. | `k6` load test (Phase 10) |
| `NFR-PERF-03` | Dashboard Query Latency | Coordinator triage/incident list `p95 <= 1,500 ms` with 10,000 seeded regional records. | `k6` + PostgreSQL `EXPLAIN` (Phase 7 & 10) |
| `NFR-REL-01` | Recovery Targets | **Planning Targets:** `RTO <= 4 hours`, `RPO <= 15 minutes` (daily snapshots + WAL archiving). | Automated restore drill (Phase 10) |
| `NFR-REL-02` | Worker Resilience | Background jobs use atomic claiming (`SKIP LOCKED`), max 5 retries with exponential backoff, DLQ retention, and crash-recovery lease expiry (`60s`). | Fault-injection integration test (Phase 9) |
| `NFR-OFF-01` | Offline Persistence | Queued Citizen requests and Responder field updates survive tab close/browser restart in IndexedDB with zero duplicate server commits on retry/lost response. | Playwright offline & network-abort E2E (Phase 8) |
| `NFR-SEC-01` | AuthZ & Isolation | `100%` of protected endpoints enforce backend RBAC + `region_id` + `is_simulated` isolation; zero URL query secrets. | Automated negative security test suite (Phases 3–10) |
| `NFR-AUD-01` | Audit Reliability | `100%` of committed sensitive mutations produce an `audit_outbox` / `audit_logs` record in the same ACID transaction. | Transactional rollback/commit tests (Phase 2–9) |
| `NFR-COMP-01` | Accessibility | WCAG 2.1 AA automated checks (`axe-core`) pass with 0 critical violations across all 6 languages. | Playwright + `axe-core` (Phase 4–10) |
| `NFR-COMP-02` | Legal / DPDP Gate | Formal retention/anonymization schedule specified in `08_SECURITY_AND_PRIVACY.md`; live citizen launch gated on legal review (`DEC-12`). | Legal review sign-off checklist (Phase 10) |

---

## 4. Product Requirements Addendum (2026-12-14): Citizen Emergency Profile & Quick Emergency (`DEC-04-ADD`)

Historical Section 1.1 (`DEC-04` deferral of optional citizen registration) is preserved verbatim above as the Phase 0/1 baseline. Under Project Owner Authorization `DEC-04-ADD`:
- **`FR-CIT-01` (Two-Path Citizen Landing Experience):** Citizen Portal highlights (1) **Quick Emergency** (zero-login, fresh GPS attempt with manual/district/village fallback and optional editable browser SpeechRecognition transcript) and (2) **My ORBITRA Citizen Account** (optional registration/login/recovery/profile), while preserving `/report`, `/track`, `/alerts`, `/preparedness`, `/shelters`, and IndexedDB-only `/family-card` (`DEC-08`).
- **`FR-CIT-02` (Location Source Provenance):** Every emergency report explicitly distinguishes `LIVE_GPS` (captured on submission with `gps_captured_at` & accuracy) from `SAVED_HOME`, `SAVED_WORKPLACE`, and `MANUAL` entries; saved locations never silently act as live coordinates.
- **`FR-CIT-03` (Minimal Household Context & Ownership History):** Consented `household_member_count` + `residence_type` snapshots attach to distress reports only when opted in (`includeProfileHouseholdContext=true`); Citizen history exposes strictly the authenticated Citizen's own reports with zero internal operational notes. **Household exposure notifications remain deferred**, and production Citizen data collection remains gated on `DEC-12` DPDP legal approval.
