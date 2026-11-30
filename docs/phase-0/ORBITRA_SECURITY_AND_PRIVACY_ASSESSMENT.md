# ORBITRA — Security and Privacy Assessment

**Project:** ORBITRA  
**Phase:** Phase 0 — Product Discovery & Technical Feasibility Audit  
**Document Status:** Approved Phase 0 Security Baseline (Incorporating `DEC-01`–`DEC-14`)

---

## 1. Threat Model Context & Critical Assets

ORBITRA handles high-sensitivity human-safety data during emergencies:
- **Citizen PII & Vulnerability Data:** Exact household coordinates/addresses, phone numbers, medical dependencies, infants/elderly counts, water depths.
- **Guest Access Credentials:** Tokens granting view/append access to household distress status.
- **Operational Integrity Data:** Published emergency alerts, priority overrides, resource inventories, and rescue assignments.
- **System & External Credentials:** Staff sessions, database secrets, Bhashini/Gemini/notification API keys.

---

## 2. Domain-by-Domain Threat & Control Assessment

### 2.1 Authentication & Session Security
- **Risks:** Credential stuffing against staff portals; session hijacking on public/shared Wi-Fi; stale offline responder sessions executing unauthorized updates after account deactivation.
- **Controls:**
  - Hash staff/volunteer/registered citizen passwords using **Argon2id** (or strong bcrypt fallback).
  - Issue opaque server-stored session IDs inside `HttpOnly`, `Secure`, `SameSite=Lax` cookies; enforce idle + absolute session timeouts and instant server-side revocation (`sessions` table).
  - Apply rate limiting and account-lockout backoff on `/auth/staff/login` and `/auth/password/forgot`.
  - Validate user `active` status and current assignments on every offline-sync replay.

### 2.2 Authorization Boundaries, Multi-Region & Real-Time Event Isolation
- **Risks:** Broken Object Level Authorization (IDOR) exposing another household's distress request; cross-region leakage between Tamil Nadu districts or SSE streams; unverified volunteers accessing citizen PII; single-person alert abuse; responders viewing completed household locations.
- **Controls:**
  - Central backend policy enforcement verifying `(identity, role, lifecycle_status, permission, region_scope, assignment_ownership, operational_status)`.
  - Enforce `region_id` predicates inside service/repository layers and **SSE event subscriptions** (scoping SSE streams to authorized regions/users, issuing event IDs for reconnect recovery, and enforcing auth on polling fallbacks; `Correction I`).
  - Enforce **two-person alert authorization** (`DEC-06`) so authors cannot self-review/publish operational alerts.
  - Revoke Field Responder API, SSE, and cached task visibility immediately when an assignment transitions to `COMPLETED`, `CANCELLED`, `REASSIGNED`, or `DECLINED`.
  - Enforce Volunteer lifecycle `REGISTERED → PENDING_VERIFICATION → VERIFIED / REJECTED → SUSPENDED` (`Correction F`); zero operational permissions until `VERIFIED`.

### 2.3 Citizen Privacy & Guest Access Protection
- **Risks:** Guessable distress reference IDs allowing enumeration of trapped households; leakage of tracking tokens in URLs (`?token=`), browser history, or HTTP referrer logs; replay or brute-force attacks; lost HTTP responses leaving users unaware of server receipt; public exposure of exact household coordinates.
- **Controls:**
  - Separate non-sequential Reference ID (`ORB-...`) from a high-entropy random tracking secret; store only **cryptographic hashes (SHA-256 / HMAC)** in `request_access_tokens` with explicit **expiry, revocation, and replay-resistance** controls (`Correction C`).
  - Transmit guest credentials exclusively in `POST /api/v1/distress-requests/track` JSON bodies or `Authorization` headers—**never in URL query strings**.
  - Recover safely from lost HTTP responses after server commit via idempotent retry using `client_submission_id` returning the stored acknowledgement cleanly (`Correction C`).
  - Apply non-destructive **Relative Append** (`DEC-09`) gated by verified tracking credentials or authorized regional coordinator scope, maintaining an attributable change history without overwriting original household data.
  - Apply data minimization: avoid collecting Aadhaar/government ID numbers, keep distress submissions structured text (`DEC-02`), and mask exact GPS coordinates (`geometry(Point, 4326)`) from public/unassigned views.

### 2.4 Offline Client Storage, Family Card & Shared-Device Risks
- **Risks:** Plaintext sensitive medical/address data sitting in browser IndexedDB on lost/stolen responder phones or shared shelter devices; local storage eviction losing the device-only Family Emergency Card (`DEC-08`).
- **Controls:**
  - Keep Family Emergency Card strictly **device-only in IndexedDB** (`DEC-08`); never synchronize it to the server; provide prominent **user-controlled one-tap deletion**, shared-device privacy warnings, and explicit storage-loss/eviction disclaimers.
  - Never cache region-wide citizen records offline on responder or volunteer devices—cache **only active assigned tasks**.
  - Provide an explicit **"Lock / Clear Offline Data"** action and purge IndexedDB task caches automatically upon logout, session revocation, or assignment completion.
  - Evaluate Web Crypto encryption of offline responder task payloads keyed to an unlocked session secret (acknowledging browser threat-model boundaries).

### 2.5 API Security & Input Validation
- **Risks:** SQL injection in dynamic spatial/filter queries; XSS via multilingual citizen notes or alert HTML; CSRF on cookie-authenticated endpoints; XXE/XML bombs if parsing future external CAP feeds.
- **Controls:**
  - Strict schema validation (Zod) on all request bodies, query params, and path params; reject unknown properties.
  - Parameterized SQL queries exclusively—zero string concatenation in PostGIS filters.
  - Strict Content Security Policy (CSP), output encoding, and plain-text treatment for citizen notes.
  - Double-submit or synchronizer CSRF token on all state-changing cookie-authenticated endpoints.
  - Disable external DTD/entity resolution in any future CAP XML parser (`DEC-06`).
  - Photo/audio distress attachments (`request_attachments`) are **deferred to Post-MVP (`DEC-02`)**; no unvalidated upload endpoints or UI controls exist in MVP.

### 2.6 Rate Limiting & Emergency Abuse Prevention (CGNAT Reality)
- **Risks:** Spam/bot flooding of guest `POST /distress-requests` exhausting coordinator triage; conversely, naive IP rate limiting blocking legitimate flood victims sharing mobile CGNAT IPs or a relief-camp hotspot.
- **Controls:**
  - Use **adaptive multi-tier throttling**: generous burst allowance for distinct client/device tokens, strict per-reference throttling on `/track` brute-force attempts, and soft step-up verification only on anomalous floods rather than hard IP bans.
  - Flag anomalous duplicate bursts for coordinator review rather than silently dropping potentially real SOS payloads.
  - Support authorized coordinator/volunteer batch submission for community/camp requests.

### 2.7 AI & External Integration Privacy (`DEC-13`)
- **Risks:** Sending citizen PII (names, phone numbers, medical details, exact addresses) to external LLMs (Gemini) or third-party translation APIs violates data minimization and DPDP compliance; prompt injection corrupts alert summaries.
- **Controls:**
  - **`AI_ENABLED=false` Default (`DEC-13`):** Core workflows run with zero AI dependency.
  - **Strict Zero-PII Boundary:** Never transmit citizen names, phone numbers, exact coordinates, or raw household distress notes to external AI providers.
  - Any future Gemini usage is restricted to non-PII technical alert simplification against structured JSON schemas and requires mandatory human review before publication.
  - Store all external API keys in environment/secret managers, never in frontend bundles or Git history; rotate keys periodically.

### 2.8 Transactional Audit Reliability, Retention & DPDP Act (2023) Alignment (`DEC-12`, `Correction B`)
- **Risks:** Silently lost audit logs when sensitive DB transactions succeed but async log writes fail; tampered/deleted audit history; retaining sensitive disaster PII indefinitely; deleting distress records breaking audit integrity.
- **Controls:**
  - **Transactional Audit Reliability (`Correction B`, `RDM-02`):** Write `audit_logs` (or `audit_outbox` events) inside the **same database transaction** as every sensitive domain mutation so committed operations cannot silently lose audit events.
  - **Tamper-Resistant Controls:** Append-only database permissions (no `UPDATE`/`DELETE` on `audit_logs` by application runtime role), actor/correlation metadata, and access restriction to `Administrator` (plus limited regional view for `Coordinator`).
  - **Retention & Anonymization (`DEC-12`):** Separate operational PII from `audit_logs` so scheduled retention/anonymization can scrub citizen contact/medical fields after the approved retention window without destroying operational audit trails.
  - **Legal Review Gate (`DEC-12`):** Provide concise 6-language privacy notices at distress intake; **never claim legal/DPDP compliance without documented legal review prior to live citizen deployment**.

### 2.9 Backup & Disaster Recovery Security (`Correction J`)
- **Risks:** Database corruption, ransomware, or regional outage causing loss of active rescue records or exposing unencrypted backups containing citizen PII.
- **Controls:**
  - Define measurable **RTO and RPO targets** in Phase 1 engineering specifications.
  - Automated daily encrypted PostgreSQL + PostGIS backups plus WAL/point-in-time recovery stored off-site/cross-region.
  - Documented backup restoration testing verified in Phase 10 acceptance testing (`RDM-05`).
  - Strict separation of simulated records (`is_simulated = true`) from real operational recovery validation (`DEC-03`).
