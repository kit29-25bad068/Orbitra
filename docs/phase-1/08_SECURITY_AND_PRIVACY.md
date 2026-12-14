# 08 — ORBITRA Security, Privacy & Safety Specification

**Project:** ORBITRA  
**Phase:** Phase 1 — Architecture & Engineering Specifications  
**Scope:** Area G — Threat Model, Cryptographic Controls, CGNAT Protection, Audit Outbox, DPDP & AI Safety  
**Document Status:** Phase 1 Specification

---

## 1. Threat Model & Trust Boundary Controls

| Threat Category (STRIDE) | Specific ORBITRA Threat | Enforced Technical Control |
|---|---|---|
| **Spoofing** | Guessable guest reference IDs; stolen staff cookies; unverified volunteer impersonation. | Non-sequential Reference IDs + 128-bit hashed secrets (`POST /track` body only); `HttpOnly; Secure; SameSite=Lax` cookies + CSRF; Volunteer `VERIFIED` DB gate. |
| **Tampering** | Single coordinator publishing false alerts; stale offline responder overwriting coordinator cancellation; altered audit logs; XSS/SQLi. | Two-person alert constraint (`author_user_id != reviewer/publisher` `DEC-06`); optimistic `version` locking + `409` conflict preservation (`RDM-03`); append-only `audit_logs` DB privileges; Zod strict validation + parameterized Kysely SQL + strict CSP. |
| **Repudiation** | Priority overrides, alert publications, or admin PII reads lacking audit trails due to async log failure. | **Transactional Audit Outbox (`RDM-02`):** Domain mutation + `audit_outbox` insert commit in one ACID transaction; outbox worker writes immutable `audit_logs`. |
| **Information Disclosure** | Query-string token leaks; cross-region leakage; plaintext IndexedDB PII on lost responder phones; PII sent to external AI. | Zero URL secrets; backend `region_id` enforcement on REST & SSE; auto-purge responder IndexedDB on logout/completion/revocation; `AI_ENABLED=false` + zero-PII boundary (`DEC-13`). |
| **Denial of Service** | Bot spam flooding distress intake; naive IP bans blocking CGNAT mobile users/relief camps. | Adaptive multi-tier throttling (`clientDeviceToken` + high CGNAT `/24` ceiling); `64 KB` payload cap; worker concurrency isolation (`SKIP LOCKED`) protecting distress intake. |
| **Elevation of Privilege** | Pending volunteer executing responder/shelter actions; client-forged `is_simulated` or `region_id`. | Server ignores client privilege claims; evaluates 7-dimension AuthZ guard against DB state on every request. |

---

## 2. Cryptographic & Session Standards

- **Transport Security:** TLS 1.3 (minimum TLS 1.2) enforced at reverse proxy; HSTS (`max-age=31536000; includeSubDomains`).
- **Password Hashing:** `Argon2id` (memory `>= 64 MiB`, iterations `>= 3`, parallelism `1`).
- **Session & Guest Tokens:** Cryptographically random (`crypto.randomBytes`), stored hashed (`SHA-256` / `HMAC-SHA256` with server pepper `GUEST_TOKEN_HMAC_KEY`). Never logged in Pino or URL paths.
- **Database Encryption at Rest:** Managed disk/volume encryption + encrypted off-site backups (`AES-256`).

---

## 3. Data Minimization, Retention, Anonymization & DPDP Act (2023) Gate (`DEC-12`)

- **Minimization:** No Aadhaar/government ID collection; optional citizen contact fields; distress attachments deferred (`DEC-02`); Family Emergency Card strictly device-only in IndexedDB (`DEC-08`).
- **Multilingual Privacy Notice:** Concise notice in all 6 languages at distress intake explaining emergency coordination purpose, guest tracking mechanism, and retention rules.
- **Draft Retention & Anonymization Schedule (Subject to Mandatory Legal Review Before Live Launch):**
  - *Closed Distress Household PII (`address_text` made nullable via `DB-01` post-anonymization `CHECK`, `landmark_text`, `contact_phone`, `contact_name`, `notes`, exact `location_point`, `distress_request_updates.update_note`, `request_location_history` points):* Scrubbed to `NULL` **90 days** after parent incident `CLOSED` status (`anonymized_at` stamped), preserving non-PII `region_id`, `district_id`, `locality_id`, category, counts, and household outcomes.
  - *Expired Guest Tokens (`DB-13`):* 192-bit `crypto.randomBytes(24)` secret issued once, stored exclusively as `HMAC-SHA256`, never logged; revoked/expired **30 days** post-closure.
  - *Anti-Enumeration & Destructive Purge (`API-09`, `API-10`):* Generic `202` on `/auth/password/forgot`, constant-time `401` on `/distress-requests/track`, and `ADMINISTRATOR`-only dry-run + confirmation-phrase guarded `/admin/simulated-data/purge`.
  - *Operational Audit Logs (`audit_logs`):* Retained **3–7 years** (zero-PII IDs, `actor_token_id` for guest tokens, action codes, timestamps, reason codes); scrubbing `distress_requests` never deletes `audit_logs`.
  - *Sessions & Idempotency Records:* Purged after `7 days` (`sessions`) / `48 hours` (`idempotency_records`, while domain `UNIQUE` keys permanently block duplicate replays).
- **Legal Gate (`DEC-12`):** **ORBITRA must NOT claim DPDP Act (2023) legal compliance or process real citizen PII in production until qualified legal review validates this schedule and signs off in Phase 10.**

---

## 4. AI & Human Safety Guardrails (`DEC-13`)

- **Default State:** `AI_ENABLED=false` across Dev, Test, Staging, and MVP Production.
- **Zero-PII Rule:** Any future adapter activation (`Gemini`) is strictly prohibited from receiving names, phone numbers, exact GPS coordinates, addresses, or household notes.
- **Human Oversight:** AI outputs can never auto-publish alerts (`DEC-06`), auto-dispatch teams, or alter deterministic prioritization scores (`FR-PRI-01`). All core emergency workflows operate identically with `AI_ENABLED=false`.

---

## 5. Citizen Profile & Quick Emergency Privacy Addendum (2026-12-14, `DEC-04-ADD`)

- **Voluntary Registration & Data Minimization:** Citizens never need an account for Quick Emergency or guest tracking. Optional profiles store only user name, phone, optional email, `household_member_count` (`1–50`), `residence_type`, and consented PostGIS locations (`HOME`, `WORK`, `OTHER`). Individual family member names, ages, medical files, or Aadhaar numbers are prohibited here; `family_emergency_card` remains strictly device-only (`DEC-08`).
- **Location Integrity:** Saved locations cannot silently substitute for `LIVE_GPS`. Continuous background GPS tracking is disabled; GPS permission is requested on demand per action.
- **Voice Input Safeguards:** Browser-only Web Speech API is optional, never uses Gemini/AI (`AI_ENABLED=false`), and never uploads or persists raw audio files.
- **Retention, Anonymization & Pending DPDP Legal Gate (`DEC-12`):** `POST /api/v1/citizens/me/deletion-request` records user erasure intent transparently while stating statutory disaster-record retention obligations (`RECORDED_PENDING_RETENTION_REVIEW`). `workerEngine.ts` anonymization sweeps additionally scrub `gps_captured_at` and `profile_snapshot_json`. **Owner authorization to implement does NOT waive the mandatory DPDP Act (2023) legal sign-off gate prior to production collection of real citizen data.**
