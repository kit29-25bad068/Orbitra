# ORBITRA — Product Requirements Document (Phase 0 Approved Baseline)

**Project:** ORBITRA — *Networked Emergency Response & Action Mobilization* (`Connect • Inform • Protect`)  
**Phase:** Phase 0 — Product Discovery & Technical Feasibility Audit  
**Primary Reference:** ORBITRA Master System Blueprint  
**Initial Geographic Focus:** Tamil Nadu, India (Flood & Cyclone Emergencies)  
**Document Status:** Approved Phase 0 Baseline (Incorporating Project Owner Decisions `DEC-01`–`DEC-14`)

---

## 1. Epistemic Labels Used in This Document

- **[BLUEPRINT FACT]:** Explicitly stated in the ORBITRA Master System Blueprint.
- **[OWNER DECISION]:** Binding requirement established by Project Owner approval (`DEC-01`–`DEC-14`).
- **[ASSUMPTION]:** Planning premise requiring formal validation in Phase 1/Phase 10.
- **[RECOMMENDATION]:** Engineering refinement incorporated into Phase 0 baseline.

---

## 2. Executive Summary & Problem Statement

### 2.1 Vision [BLUEPRINT FACT]
ORBITRA is a multilingual, mobile-first, offline-first emergency coordination web platform connecting citizens, volunteers, coordinators, field responders, and administrators across the full emergency lifecycle: alert dissemination, localized safety guidance, distress reporting, incident triage, explainable prioritization, resource/team assignment, field progress reporting, and auditable closure.

### 2.2 Core Problems Addressed
1. **Alert-to-Action Gap [BLUEPRINT FACT]:** Existing warning channels broadcast general alerts, but citizens lack a unified way to report household-specific distress and track rescue progress.
2. **Linguistic & Accessibility Barriers [BLUEPRINT FACT]:** Technical meteorological/hydrological warnings are hard to act upon without localized, simplified, reviewed instructions in Tamil and regional languages.
3. **Connectivity Fragility [BLUEPRINT FACT]:** Floods and cyclones disrupt cellular/mobile broadband precisely when citizens and responders need coordination most.
4. **Fragmented Triage & Loss of Household Context [BLUEPRINT FACT]:** Ad-hoc calls/messages lead to lost household needs, duplicate dispatch, and un-auditable prioritization.

### 2.3 Product Principles [BLUEPRINT FACT]
1. **People first:** Simple, accessible emergency workflows.
2. **Reliability over appearance:** Never represent an offline/queued request as received by the server before server acknowledgement.
3. **Human oversight:** Automated prioritization and AI tools assist—never replace—authorized human decision-makers.
4. **Privacy by design:** Collect only minimum necessary data.
5. **Offline resilience:** Critical workflows tolerate connectivity drops.
6. **Transparency:** Official alerts, simulated/demo data, and AI-assisted content must remain visibly distinct.
7. **Modular engineering:** Independent modules sharing common data/services.

---

## 3. Stakeholders, Personas & Major User Journeys

See [ORBITRA_USER_ROLES_AND_PERMISSIONS.md](./ORBITRA_USER_ROLES_AND_PERMISSIONS.md) for the complete 5-role validation and permission matrix (`DEC-10`).

### 3.1 Five Primary User Roles (`DEC-10`)
1. **Citizen (Guest in MVP; Optional Registered deferred to Post-MVP per `DEC-04`)**
2. **Volunteer** (lifecycle: `REGISTERED → PENDING_VERIFICATION → VERIFIED / REJECTED → SUSPENDED`)
3. **Coordinator** (region-scoped emergency operations; optional delegated permissions)
4. **Field Responder** (assignment-scoped field execution)
5. **Administrator** (platform configuration, RBAC, audit, retention)

No sixth primary role is introduced in MVP (`DEC-10`). Content/translation review and shelter-status updates are modelled as explicit assignable permissions within the five approved roles.

### 3.2 Major End-to-End User Journeys
1. **Journey J1 — Public Alert & Preparedness Access (Citizen):** Select language → view active regional alerts (official vs. `[SIMULATED]` vs. translated provenance tags) → access cached flood/cyclone checklists, contacts, and shelter directory with freshness timestamps (online or offline).
2. **Journey J2 — Guest Distress Submission & Tracking (Citizen):** Submit structured text household distress request without registration (online → immediate server reference + hashed secret credential; offline → local saved/queued state) → track live server status via secure `POST` tracking endpoint → optionally submit non-destructive relative append updates (`DEC-09`).
3. **Journey J3 — Two-Person Alert Authoring & Publication (Coordinator):** Author alert → independent reviewer verifies geography/hazard/reviewed simplified & translated guidance → independent authorizer/publisher publishes to targeted region → update/expire/withdraw (`DEC-06`).
4. **Journey J4 — Distress Triage, Incident Clustering & Dispatch (Coordinator):** Review incoming regional distress requests → inspect spatial duplicate suggestions (no auto-merging) → verify & link requests into an incident (preserving household records) → review explainable suggested priority & record any override reason → assign eligible teams/resources.
5. **Journey J5 — Field Execution & Offline Sync (Field Responder):** Pre-cache assigned tasks → view minimum household requirements & location → accept/decline → record field progress offline → synchronize updates on reconnection (preserving notes if coordinator cancelled/reassigned offline) → submit per-household & assignment completion report.
6. **Journey J6 — Volunteer Onboarding & Task Support (Volunteer):** Register (`REGISTERED → PENDING_VERIFICATION`) → await staff vetting (`VERIFIED` required before any operational permission) → view approved regional opportunities → accept/update permitted tasks.
7. **Journey J7 — Platform Governance & Audit (Administrator):** Configure regions, staff accounts, roles, alert sources, languages, retention policies; inspect tamper-resistant audit logs and system health.

---

## 4. Traceable Functional Requirements

### 4.1 Authentication, Identity & Access (`FR-AUTH`)
| ID | Requirement | Source / Status | Scope |
|---|---|---|---|
| `FR-AUTH-01` | Support guest citizen access to public alerts, preparedness guidance, shelters, and distress submission without registration. | [BLUEPRINT FACT] + [OWNER DECISION `DEC-04`] | MVP |
| `FR-AUTH-02` | Issue a non-guessable, hashed guest tracking secret alongside a non-sequential Reference ID upon server acknowledgement; define expiry, revocation, replay resistance, and lost-response recovery. | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |
| `FR-AUTH-03` | Optional citizen registration and linking prior guest requests are **deferred to Post-MVP** (`DEC-04`). | [OWNER DECISION `DEC-04`] | Post-MVP |
| `FR-AUTH-04` | Authenticate staff and volunteers via secure session-based auth (Argon2id hashing, `HttpOnly`/`Secure` cookies, CSRF protection, session expiry, and instant revocation). | [BLUEPRINT FACT] | MVP |
| `FR-AUTH-05` | Enforce volunteer verification lifecycle `REGISTERED → PENDING_VERIFICATION → VERIFIED / REJECTED → SUSPENDED`; keep operational permissions disabled until `VERIFIED`. | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |
| `FR-AUTH-06` | Enforce all role, permission, region-scope, ownership, sensitivity, and operational-status checks on the backend for every protected API and SSE channel. | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |

### 4.2 Multi-Region & Geographic Management (`FR-REG`)
| ID | Requirement | Source / Status | Scope |
|---|---|---|---|
| `FR-REG-01` | Model hierarchical administrative divisions: State/Region → District → Taluk/Locality with PostGIS boundaries (`EPSG:4326`). | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |
| `FR-REG-02` | Enforce strict regional authorization and isolation across all endpoints, database queries, and SSE streams by staff `user_region_assignments`. | [BLUEPRINT FACT] + [OWNER DECISION `DEC-05`] | MVP |
| `FR-REG-03` | Support one selected Tamil Nadu district/region for initial demonstration while maintaining multi-region-ready data architecture from Day 1. | [BLUEPRINT FACT] + [OWNER DECISION `DEC-05`] | MVP |
| `FR-REG-04` | User-facing cross-region coordination and mutual-aid workflows are **deferred from MVP** (`DEC-05`); do not expose cross-region transfer UIs in MVP. | [OWNER DECISION `DEC-05`] | Post-MVP |
| `FR-REG-05` | Handle distress coordinates falling outside configured boundaries or lacking GPS via fallback locality/district selection. | [RECOMMENDATION] | MVP |

### 4.3 Emergency Alert Management (`FR-ALT`)
| ID | Requirement | Source / Status | Scope |
|---|---|---|---|
| `FR-ALT-01` | Support alert lifecycle states: `DRAFT → VALIDATION → REVIEW → AUTHORIZED → PUBLISHED → EXPIRED / WITHDRAWN`, plus versioned updates (`SUPERSEDED`). | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |
| `FR-ALT-02` | Enforce **two-person review and authorization** for coordinator-authored operational alerts, separating authoring, reviewing, and publishing responsibilities with full auditability (`DEC-06`). | [OWNER DECISION `DEC-06`] | MVP |
| `FR-ALT-03` | External alert feed ingestion (SACHET, IMD, CWC, INCOIS) sits behind `AlertSourceAdapter` with a separate verification policy: **no external feed may be treated as verified or auto-published until authenticity, permissions, and publication policy are verified** (`DEC-06`). | [BLUEPRINT FACT] + [OWNER DECISION `DEC-06`] | Tier 4 / Post-Verification |
| `FR-ALT-04` | Target alerts to PostGIS geographical polygons/regions and maintain full alert status and publication history. | [BLUEPRINT FACT] | MVP |
| `FR-ALT-05` | Enforce mandatory `is_simulated` separation across DB constraints, API filtering, analytics, and persistent `[SIMULATED]` UI labelling; simulated alerts must never enter real workflows (`DEC-03`). | [OWNER DECISION `DEC-03`] | MVP |

### 4.4 Alert Intelligence & Multilingual Localization (`FR-LOC`)
| ID | Requirement | Source / Status | Scope |
|---|---|---|---|
| `FR-LOC-01` | Support 6 initial languages (`ta`, `en`, `hi`, `te`, `ml`, `kn`) with schema/key support expandable to all 22 scheduled Indian languages. | [BLUEPRINT FACT] | MVP |
| `FR-LOC-02` | Strictly separate and label 4 content tiers: (1) Official Original Alert, (2) Reviewed Simplified Explanation, (3) Translated Explanation, (4) Optional AI-Assisted Summary. | [BLUEPRINT FACT] | MVP |
| `FR-LOC-03` | Set `AI_ENABLED=false` as default (`DEC-13`). Core reporting, alerts, prioritization, and dispatch must not depend on Gemini/AI. Any future AI integration requires a zero-PII boundary and mandatory human review before publication. | [OWNER DECISION `DEC-13`] | MVP (`false`) / Tier 4 |
| `FR-LOC-04` | Provide deterministic fallbacks: AI failure → reviewed safety templates; translation failure → reviewed source-language content; audio failure → text guidance. Never auto-publish machine-translated emergency instructions. | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |
| `FR-LOC-05` | Track translation provenance, reviewer identity, `reviewed` vs. `unreviewed` status, completeness, and content version per language resource. | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |
| `FR-LOC-06` | Deliver basic audio support in MVP via a **bounded collection of prerecorded, human-reviewed clips** limited to essential, language-reviewed emergency guidance (approved MVP implementation of the Blueprint's basic audio-support requirement, not an explicit original Blueprint mandate). Keep reviewed text instructions as the mandatory fallback, ensure audio failure never blocks core workflows, and **defer online TTS / dynamic synthesis, full downloadable offline audio packs, and expanded audio libraries to Post-MVP / Future** (`DEC-07`). | [OWNER DECISION `DEC-07`] | MVP (Bounded Clips) / Post-MVP (TTS & Full Packs) |

### 4.5 Citizen Preparedness & Shelters (`FR-PREP`)
| ID | Requirement | Source / Status | Scope |
|---|---|---|---|
| `FR-PREP-01` | Provide reviewed, offline-cacheable preparedness checklists, flood/cyclone safety guides, and emergency contact directories backed by Phase 4 backend APIs and DB persistence (`RDM-06`). | [BLUEPRINT FACT] + [OWNER DECISION `DEC-14`] | MVP |
| `FR-PREP-02` | Provide a regional Shelter Directory exposing current operational status (`OPEN`, `FULL`, `CLOSED`, `AT_RISK`), last-verified timestamp, capacity (where available), and clear stale/unverified indicators. | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |
| `FR-PREP-03` | Support optional Family Emergency Card strictly **device-only in IndexedDB** for MVP (`DEC-08`); zero server sync; include user-controlled deletion, shared-device privacy warning, and storage-loss disclaimer. | [OWNER DECISION `DEC-08`] | MVP (Local-only) |

### 4.6 Distress Reporting (`FR-DIST`)
| ID | Requirement | Source / Status | Scope |
|---|---|---|---|
| `FR-DIST-01` | Enable guest citizens to submit structured text-based distress requests (voluntary GPS + manual address/landmark, affected count, water depth, 8 assistance categories, urgency, optional notes, min contact). | [BLUEPRINT FACT] + [OWNER DECISION `DEC-02`] | MVP |
| `FR-DIST-02` | Enforce idempotent submission via client-generated `client_submission_id` so retries (including lost HTTP response recovery) never create duplicate server records. | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |
| `FR-DIST-03` | Clearly distinguish request lifecycle states (`Draft → Saved Locally → Queued → Synchronizing → Server Received / Confirmed → Reviewed → Assigned → In Progress → Completed`, plus `Failed`). Never show server confirmation prior to server ack. | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |
| `FR-DIST-04` | Enable secure guest status tracking via `POST /api/v1/distress-requests/track` (or `Authorization` header); never place tracking secrets in URL query parameters. | [OWNER DECISION] + [RECOMMENDATION] | MVP |
| `FR-DIST-05` | Support non-destructive "Relative Append" updates (`DEC-09`) under explicit tracking-credential/ownership/coordinator verification rules, preserving original distress submission and attributable change history. | [OWNER DECISION `DEC-09`] | MVP |
| `FR-DIST-06` | Photo and audio distress attachments (`request_attachments`) are **deferred to Post-MVP** (`DEC-02`); no partial attachment UI controls in MVP. | [OWNER DECISION `DEC-02`] | Post-MVP |

### 4.7 Incident Management (`FR-INC`)
| ID | Requirement | Source / Status | Scope |
|---|---|---|---|
| `FR-INC-01` | Maintain `distress_requests` and `incidents` as distinct entities; preserve every household-level identity and outcome across clustering. | [BLUEPRINT FACT] | MVP |
| `FR-INC-02` | Provide spatial clustering and duplicate-similarity suggestions as coordinator decision support; prohibit automatic destructive merging or deletion of original requests. | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |
| `FR-INC-03` | Enforce an explicit Incident lifecycle (`OPEN → VERIFIED → IN_PROGRESS → RESOLVED → CLOSED`, plus `INVALID / DUPLICATE_CLOSED`) with full status history. | [RECOMMENDATION] | MVP |
| `FR-INC-04` | Support controlled linking and unlinking of household distress requests to/from incidents with audited justification. | [RECOMMENDATION] | MVP |

### 4.8 Explainable Prioritization Engine (`FR-PRI`)
| ID | Requirement | Source / Status | Scope |
|---|---|---|---|
| `FR-PRI-01` | Compute deterministic, explainable suggested priority (score + band + contributing factors) from urgency, hazard severity, water depth, medical dependency, infants/elderly, mobility, waiting time, and verification status (independent of AI per `DEC-13`). | [BLUEPRINT FACT] + [OWNER DECISION `DEC-13`] | MVP |
| `FR-PRI-02` | Support coordinator review and priority override with mandatory recorded reason and immutable priority history. | [BLUEPRINT FACT] | MVP |
| `FR-PRI-03` | Compute suggested priority at both ungrouped distress request triage level and aggregated incident level. | [RECOMMENDATION] | MVP |

### 4.9 Resource, Assignment & Field Responder Operations (`FR-RES`, `FR-OPS`)
| ID | Requirement | Source / Status | Scope |
|---|---|---|---|
| `FR-RES-01` | Separate reusable assets/teams (`teams`, `verified volunteers`, `vehicles`, `boats`) from consumable relief supplies (`water`, `food`, `infant kits`) with `is_simulated` isolation. | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |
| `FR-RES-02` | Enforce concurrency-safe availability updates, prevent double assignment and negative inventory, and record idempotent inventory movements. | [RECOMMENDATION] | MVP |
| `FR-OPS-01` | Support assignment lifecycle (`CREATED → ASSIGNED → ACCEPTED → IN_PROGRESS → COMPLETED` + `DECLINED`, `CANCELLED`, `REASSIGNED`) with optimistic concurrency control. | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |
| `FR-OPS-02` | Restrict field responders to active assigned incidents and minimum household data; terminate access and purge offline task caches on completion, cancellation, or revocation. | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |
| `FR-OPS-03` | Enable offline responder progress updates and per-household + assignment completion reports; reject stale transitions against newer coordinator cancellations/reassignments while preserving rejected responder notes for authorized review (`RDM-03`). | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |

### 4.10 Notifications, Analytics & Administration (`FR-NOTIF`, `FR-ADM`)
| ID | Requirement | Source / Status | Scope |
|---|---|---|---|
| `FR-NOTIF-01` | Treat database state + in-app notifications (MVP default) as authoritative; defer SMS until TRAI DLT compliance is verified (`DEC-11`). | [BLUEPRINT FACT] + [OWNER DECISION `DEC-11`] | MVP (In-App) / Tier 4 (SMS) |
| `FR-ADM-01` | Provide regional/platform analytics strictly separating real vs. `is_simulated` datasets (`DEC-03`). | [OWNER DECISION `DEC-03`] | MVP |
| `FR-ADM-02` | Provide admin management for staff accounts, 5-role permissions, regions, alert sources, languages, retention/anonymization policies, tamper-resistant audit logs, and system health. | [BLUEPRINT FACT] + [RECOMMENDATION] | MVP |

---

## 5. Non-Functional Requirements (`NFR`)

| ID | Category | Requirement & Planning Baseline | Source / Status |
|---|---|---|---|
| `NFR-OFF-01` | Offline | Citizen preparedness, cached alerts/shelters, device-only family card, and distress draft/queue creation work offline after one prior online visit. | [BLUEPRINT FACT] + [OWNER DECISION `DEC-08`] |
| `NFR-OFF-02` | Offline | Pending queues survive browser restarts in IndexedDB; sync uses lifecycle triggers (`online`, `visibilitychange`, startup) + Chromium `BackgroundSync` where supported. | [BLUEPRINT FACT] + [RECOMMENDATION] |
| `NFR-OFF-03` | Offline | UI displays connectivity state, staleness/last-verified timestamps, and explicit local vs. server-confirmed states. | [BLUEPRINT FACT] + [RECOMMENDATION] |
| `NFR-PERF-01` | Performance | **[PLANNING BASELINE `DEC-01` — Requires Phase 1 Formal Spec & Phase 10 Validation]:** Citizen PWA core shell `~300 KB` gzipped or less; distress intake proposed `p95 <= 500 ms` under `100 req/s` test workload; additional concurrency/availability/surge targets to be finalized in Phase 1. | [OWNER DECISION `DEC-01`] + [ASSUMPTION] |
| `NFR-PERF-02` | Performance | Workers use atomic claiming, retries, dead-letter handling, duplicate prevention, and crash recovery without starving distress intake writes. | [RECOMMENDATION] |
| `NFR-SEC-01` | Security | Enforce TLS, Argon2id hashing, hashed guest secrets, CSRF protection, strict Zod validation, backend RBAC + regional isolation, and region/user-scoped SSE with polling fallback + event-ID reconnect recovery. | [BLUEPRINT FACT] + [RECOMMENDATION] |
| `NFR-SEC-02` | Security | Adaptive rate limiting must tolerate shared mobile CGNAT IPs and relief-camp networks without blocking legitimate SOS intake. | [RECOMMENDATION] |
| `NFR-AUD-01` | Auditability | Transactional audit reliability (transactional outbox or equivalent atomic mechanism) ensuring committed sensitive actions cannot silently lose audit events, with tamper-resistant controls preserved across PII anonymization. | [RECOMMENDATION] |
| `NFR-COMP-01` | Accessibility | WCAG 2.1 AA contrast, semantic markup, large touch targets, and clean Indic Unicode rendering across all 6 initial languages. | [BLUEPRINT FACT] |
| `NFR-COMP-02` | Privacy | Define PII retention/deletion/anonymization rules in Phase 1; require legal review of Indian DPDP Act (2023) obligations before live deployment (`DEC-12`). | [OWNER DECISION `DEC-12`] |
| `NFR-REL-01` | Reliability | Define measurable RTO and RPO targets in Phase 1; maintain encrypted backups with documented restore drills in Phase 10. | [BLUEPRINT FACT] + [RECOMMENDATION] |

---

## 6. Resolved Phase 0 Decisions & Phase 1 Carry-Forward Items

- **Resolved by Project Owner (`DEC-01`–`DEC-14`):** Performance planning baseline (`DEC-01`), attachment deferral (`DEC-02`), mandatory `is_simulated` isolation (`DEC-03`), guest-only MVP (`DEC-04`), deferred cross-region UI (`DEC-05`), two-person alert review/authorization (`DEC-06`), bounded prerecorded reviewed audio clips in MVP with online TTS and full downloadable audio packs deferred (`DEC-07`), device-only family card (`DEC-08`), non-destructive relative append (`DEC-09`), 5-role preservation (`DEC-10`), DLT-gated SMS deferral (`DEC-11`), Phase 1 retention spec + legal review gate (`DEC-12`), `AI_ENABLED=false` default (`DEC-13`), and Phase 0–10 roadmap corrections with Phase 4 backend ownership (`DEC-14`).
- **Remaining Phase 1 Engineering Specification Tasks (Not Blockers to Phase 0 Closure):** Finalize exact RTO/RPO numbers, concurrency/surge thresholds, clustering radius tuning, exact prioritization weights, OpenAPI 3.1 contracts, physical ERD, and external API/GIS licensing checks.
