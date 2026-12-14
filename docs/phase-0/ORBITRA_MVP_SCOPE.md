# ORBITRA — MVP Scope Definition (Approved Baseline)

**Project:** ORBITRA  
**Phase:** Phase 0 — Product Discovery & Technical Feasibility Audit  
**Document Status:** Approved Phase 0 Baseline (Aligned with `DEC-01`–`DEC-14`)

---

## 1. Scoping Philosophy

ORBITRA's MVP delivers a **complete, reliable, secure, end-to-end emergency coordination workflow** across the 5 approved Blueprint roles (`DEC-10`) in **one Tamil Nadu demonstration region** while embedding multi-region data isolation, offline foundations, and transactional auditability from Day 1. Features relying on unverified external feeds, DLT SMS approvals, or risky complexity are cleanly isolated to Post-MVP or External-Partnership tiers.

---

## 2. Feature Classification Matrix

### Tier 1 — Essential MVP Features (Included in Initial Release)

| Area | Approved MVP Scope | Governing Decisions |
|---|---|---|
| **Regions & Geography** | Multi-region-ready DB & strict backend `region_id` isolation; 1 Tamil Nadu demonstration district/region (`District → Taluk/Locality` PostGIS boundaries). **No cross-region coordination UI.** | `DEC-05` |
| **Auth & 5 Roles** | Guest citizen flow (no registration); Staff/Volunteer session auth + CSRF; Volunteer lifecycle (`REGISTERED → PENDING_VERIFICATION → VERIFIED / REJECTED → SUSPENDED`); Coordinator, Field Responder, Administrator RBAC. | `DEC-04`, `DEC-10`, Correction F |
| **Alert Management** | Coordinator-authored & `[SIMULATED]` flood/cyclone alerts; 6-state lifecycle + **two-person review & authorization**; PostGIS polygon targeting; strict `is_simulated` separation. | `DEC-03`, `DEC-06` |
| **Multilingual & Guidance** | 6 demo languages (`ta`, `en`, `hi`, `te`, `ml`, `kn`) with human-reviewed UI/safety templates, translation provenance/reviewer/version tracking, content-tier badges, and fallback to reviewed source language. **Basic audio support** via a bounded collection of prerecorded, human-reviewed clips for essential emergency guidance with mandatory reviewed text fallback (non-blocking for core workflows). **`AI_ENABLED=false` by default.** | `DEC-07`, `DEC-13`, Correction H |
| **Preparedness & Shelters** | **Full Phase 4 backend + DB + APIs + UI** for offline-cacheable checklists, contacts, and Shelter Directory (with operational status, last-verified timestamp, capacity, stale indicators); **device-only** IndexedDB family emergency card. | `DEC-08`, `RDM-06`, Correction G |
| **Distress Reporting** | Guest **structured text** submission (GPS + manual address/landmark, 8 categories, water depth, affected count, urgency, notes, min contact); idempotent `client_submission_id` (including lost-HTTP-response recovery); `POST /track` with hashed secrets; non-destructive **Relative Append** with auth/ownership/history. | `DEC-02`, `DEC-09`, Correction A, C |
| **Incidents & Clustering** | Distinct `incidents` & `distress_requests`; advisory PostGIS duplicate/spatial suggestions (no destructive auto-merge); explicit Incident lifecycle; controlled link/unlink preserving household identity & outcomes. | Correction D |
| **Prioritization** | Deterministic, explainable rule-based priority engine (zero AI dependency) + coordinator override with mandatory reason and immutable history. | `DEC-13` |
| **Resources & Assignments** | Separate **reusable assets/teams** and **consumable inventory** (negative-inventory prevention, idempotent movements); `is_simulated` isolation; assignment lifecycle with optimistic locking. | `DEC-03`, Correction E |
| **Field Operations** | Responder task list (minimum household PII), offline progress updates, per-household + assignment completion outcomes; stale-update conflict handling preserving rejected responder notes for review. | `RDM-03`, Correction E |
| **Offline-First PWA** | Single-origin code-split PWA; Workbox precaching; IndexedDB persistent queues; lifecycle sync + Chromium `BackgroundSync`; honest `Saved Locally` vs. `Server Confirmed` indicators; non-map GPS/landmark fallback. | Correction A |
| **Notifications & Real-Time** | Authoritative DB-backed **in-app notifications** (MVP default); region/user-scoped SSE with event-ID recovery + authenticated polling fallback. | `DEC-11`, Correction I |
| **Audit & Admin** | Transactional audit reliability (outbox/atomic commit) preserving integrity during PII anonymization; Admin user/role/region/language/simulation/health management; `is_simulated`-separated analytics. | `DEC-03`, `DEC-12`, Correction B |

---

### Tier 2 — Deferred Post-MVP Features (Not Built in MVP)

1. **Distress Photo & Audio Attachments (`DEC-02`):** Excludes `request_attachments` upload UI/APIs/object storage from MVP.
2. **Optional Citizen Registration & Guest-Account Linking (`DEC-04`):** Excludes citizen signup/profile sync from MVP.
3. **Cross-Region Coordination & Mutual-Aid Workflows (`DEC-05`):** Excludes inter-district transfer/loan UIs from MVP.
4. **Full Downloadable Offline Audio Packs, Expanded Audio Libraries & Online TTS (`DEC-07`):** MVP includes only a bounded set of prerecorded, human-reviewed clips for essential guidance as the approved implementation of basic audio support; full downloadable offline audio packs, expanded libraries, advanced audio features, and online TTS / dynamic audio synthesis are deferred to Post-MVP / Future until quality, reliability, and safety are validated.
5. **Interactive Offline Vector Maps (PMTiles):** Self-hosted regional vector tile packs cached in browser for offline map browsing.
6. **Web Push & Email Notifications:** Optional best-effort push/SMTP delivery beyond authoritative in-app baseline.

---

### Tier 3 — Advanced Future Capabilities (Long-Term Roadmap)

1. **Native Mobile Companion App for BLE Mesh Relay:** Excluded completely from browser PWA Phases 0–10.
2. **All 22 Scheduled Indian Languages:** Full translation review pipeline across India.
3. **Automated Multi-Hazard Predictive Analytics & Multi-Region Active-Active Cloud Failover.**

---

### Tier 4 — Features Dependent on External Verification / Legal Approvals

1. **Live SACHET / IMD / CWC / INCOIS Alert Ingestion (`DEC-06`):** Behind `AlertSourceAdapter`; **never treated as verified or auto-published** until authenticity, permissions, and publication policy are verified.
2. **Live Bhashini Translation / Online TTS & Dynamic Audio Synthesis (`DEC-07`, Correction H):** Async only; never auto-published as reviewed emergency instructions; online TTS/dynamic audio synthesis deferred to Post-MVP / Future.
3. **Production SMS Notifications (`DEC-11`):** **Deferred** until TRAI DLT entity registration, sender ID, and multilingual templates are verified.
4. **Optional Gemini AI Processing (`DEC-13`):** **`AI_ENABLED=false` by default**; requires zero-PII boundary, provider assessment, and mandatory human review.

---

## 3. MVP Guardrails

- **No Partial/Fake Controls:** No attachment upload controls (`DEC-02`), citizen signup walls (`DEC-04`), cross-region transfer buttons (`DEC-05`), SMS toggles (`DEC-11`), or AI toggles (`DEC-13`) presented as active operational features in MVP.
- **Simulation Labelling:** Every simulated entity displays `[SIMULATED]` and is excluded from real operational workflows and default operational analytics (`DEC-03`).

---

## 4. Authorized Scope Addendum (2026-12-14): Citizen Emergency Profile & Quick Emergency

- **Original Scope Preserved:** Tier 1 mandatory unauthenticated guest distress intake (`DEC-02`, `DEC-04`), two-person alerts (`DEC-06`), 5 roles (`DEC-10`), `AI_ENABLED=false` (`DEC-13`), `SMS_ENABLED=false` (`DEC-11`), and device-only Family Emergency Card (`DEC-08`) remain intact.
- **Authorized Additive Enhancement (`DEC-04-ADD`):** Optional Citizen account registration (`CITIZEN` role only), administrator-assisted recovery verification (no fake OTP/SMS/email), minimal household profile (`household_member_count`, `residence_type`) + explicit consent records, PostGIS `HOME`/`WORK`/`OTHER` saved locations (strictly distinct from `LIVE_GPS`), ownership-scoped citizen report history, Quick Emergency UI (`/quick-emergency`), and optional browser SpeechRecognition voice-to-text (no AI, no audio file uploads).
- **Still Deferred:** Raw distress photo/audio uploads (`DEC-02`), automated household exposure alerts (district/locality matching deferred until reliable spatial hazard polygons exist), live SMS (`DEC-11`), and Gemini/AI processing (`DEC-13`). Real citizen production use remains blocked behind `DEC-12` DPDP legal sign-off.
