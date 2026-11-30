# 03 — ORBITRA Phase 6 Guest-Token Security, Sealed Replay & PII Anonymization Design

**Project:** ORBITRA  
**Phase:** Phase 6 Specification (`DEC-02`, `DEC-03`, `DEC-04`, `DEC-12`, `DB-01`, `DB-13`, `DB-R02`, `DB-R06`, `OA-10`, `Blockers 1–5`)  
**Status:** Design Specification Only (Zero code implemented)

---

## 1. Guest Access Token Security Architecture (`DEC-04`, `DB-13`, `DB-R06`)

### 1.1 Secret Generation, Reference Code & Hash-Only Persistence
- **Reference Code (`distress_requests.reference_code`):** Non-sequential, non-guessable human-readable identifier `<= 24` chars (e.g., `ORB-<YYMM>-<8 Crockford Base32 chars>` giving 40 bits of identifier uniqueness paired with 192-bit secret authentication; zero sequential serial integers that permit enumeration).
- **Tracking Secret (`trackingSecret`):** Server generates **192-bit (24 bytes)** CSPRNG entropy (`crypto.randomBytes(24).toString('base64url')`, 32 chars) per issuance.
- **Hash-Only Storage:** Server computes `token_hash = HMAC-SHA256(GUEST_TOKEN_HMAC_KEY, trackingSecret)` (`64-char` lowercase hex) and writes **only `token_hash`** into `request_access_tokens`. Plaintext `trackingSecret` is NEVER stored in `request_access_tokens`, `audit_logs`, `audit_outbox`, or application logs.
- **Comparison Discipline (`POST /distress-requests/track` & Guest `/append`):**
  1. Validate structural syntax of `referenceCode` & `trackingSecret` (`401` safe envelope on `/track`; `400`/`401` on `/append` headers).
  2. Query `distress_requests LEFT JOIN request_access_tokens` (`WHERE reference_code = $1 AND revoked_at IS NULL`). Because `uq_request_access_tokens_active` guarantees at most one active unrevoked token per `distress_request_id`, this yields `0` or `1` active token row. Always execute an `HMAC-SHA256` computation even when `0` rows match (dummy parity), then compare raw 32-byte digests via `crypto.timingSafeEqual`. If mismatched on an existing active token row, increment `failed_attempts` & apply `locked_until` (`429`); if mismatched on `0` rows, expired (`expires_at <= now()`), or invalid `referenceCode`, return identical `401 INVALID_TRACKING_CREDENTIALS`.

### 1.2 Token Expiry, Lockouts, Revocation & Reissuance (`DB-R06`, `Blocker 1`, `Blocker 2`)
- **Initial & Post-Closure Token Expiry Resolution:** Because `04_RBAC_PERMISSION_MATRIX.md` §2.1 & `08_SECURITY_AND_PRIVACY.md` §3 state *"default expiry 30 days after incident closure"* while `request_access_tokens.expires_at` is `NOT NULL` at initial intake (`03_DATABASE_DESIGN.md` §3.4), Phase 6 establishes one deterministic expiry rule (no conflict with the 30-day post-closure limit):
  - **At Intake (`POST /distress-requests` / `/simulated`):** Set `expires_at = created_at + 90 days` (`GUEST_TOKEN_INITIAL_TTL_DAYS = 90`).
  - **Extended Active Window (Unclosed):** If an unclosed request receives an authorized append or link update within 15 days of `expires_at` while `closed_at IS NULL`, refresh `expires_at = GREATEST(expires_at, now() + 30 days)` (capped below `UNLINKED_ABANDONED_DAYS = 180` until linked) so active emergencies never lock out affected households.
  - **Upon Incident/Request Closure (`closed_at` stamped):** Deterministically set `expires_at = closed_at + 30 days` (`04_RBAC_PERMISSION_MATRIX.md` §2.1 / `08_SECURITY_AND_PRIVACY.md` §3), shortening fast closures (e.g., closed on Day 5 -> Day 35) and guaranteeing the exact 30-day post-closure tracking window on long incidents.
- **Brute-Force Lockout (`POST /distress-requests/track` & guest `/append`):**
  - Increment `failed_attempts` transactionally when `referenceCode` resolves but `trackingSecret` mismatches.
  - On `failed_attempts >= 5`, set `locked_until = now() + (2 ^ (failed_attempts - 5)) minutes` (capped at `60 minutes`, returning `429 RATE_LIMITED` with `retryAfterSeconds` / generic message while never confirming whether a secret almost matched). Reset `failed_attempts = 0, locked_until = NULL, last_used_at = now()` on valid credential presentation.
- **Revocation & Reissuance (`POST /coordinator/distress-requests/{requestId}/revoke-token`):**
  - Requires `SessionCookie + CsrfHeader`, `COORDINATOR` role, domain mutation permission `distress:verify_region`, active `user_region_assignments` matching `distress_requests.region_id`, and strict `is_simulated` DB parity (`request_access_tokens(distress_request_id, is_simulated)` FK). Analytics permissions (`analytics:read_*`) never authorize token revocation, and `simulation:read` is NOT treated as a universal prerequisite for simulated token mutation (`RevokeTokenResponse` returns only non-PII `{ revoked, reissued, newTrackingSecret, expiresAt }` over `Cache-Control: no-store`, never acting as a household-PII read channel).
  - Inside one ACID transaction (`SELECT ... FOR UPDATE` on active token):
    1. Set `revoked_at = now()` on the active `request_access_tokens` row (`revoked = true`).
    2. If `reissue === true`: generate a new 192-bit `trackingSecret`, hash via `HMAC-SHA256`, insert a new `request_access_tokens` row with `replaces_token_id = oldToken.id`, matching `(distress_request_id, is_simulated)`, and valid `expires_at`; return `{ revoked: true, reissued: true, newTrackingSecret, expiresAt }` once over TLS (`Cache-Control: no-store`).
    3. Emit `GUEST_TOKEN_REVOKED_REISSUED` to `audit_outbox` (`metadata_json` records `oldTokenId`, `newTokenId`, `reissue`, `reason` — zero secret hashes or plaintext).
- **Zero-Disclosure Guarantees:**
  - Zero URL query secrets (`GET /distress-requests/track?...` does not exist; `POST` JSON body only on `/track`; `Authorization: Bearer` + `X-Reference-Code` headers only on `/append` & guest `/events*`).
  - **Pino Redactor Precondition & Mandatory Implementation Acceptance Criterion (`backend/src/lib/logger.ts`):** Existing Phase 2 `PINO_REDACTION_PATHS` already scrubs `trackingSecret`, `sealKey`, `replaySealKey`, `ivB64u`, `tagB64u`, `ciphertextB64u`, `req.headers['x-idempotency-seal-key']`, `req.headers.authorization`, and `req.headers['x-reference-code']`, **but currently omits `newTrackingSecret` and `*.newTrackingSecret`**.
    - **Mandatory Phase 6 Implementation Acceptance Criterion:** Before `/coordinator/distress-requests/{requestId}/revoke-token` is enabled or Phase 6 implementation passes acceptance, `PINO_REDACTION_PATHS` in `backend/src/lib/logger.ts` MUST explicitly include both `'newTrackingSecret'` and `'*.newTrackingSecret'` (censoring both top-level and nested objects to `'[REDACTED]'`), verified by automated Vitest Pino redaction tests alongside `trackingSecret` and `*.trackingSecret` with zero plaintext secret emission in logs or error telemetry.
  - `/track`, `/revoke-token`, `/append` MUST set `Cache-Control: no-store`.
  - Rate limits: adaptive dual-key limiter (`X-Client-Device-Token` + `/24` IPv4 / `/48` IPv6 subnet ceiling) prevents CGNAT relief-camp false lockouts while blocking automated flooding.

---

## 2. Client-Sealed Idempotent Intake Replay (`OA-10`, `Blockers 3 & 5`)

Per `03_DATABASE_DESIGN.md` §4.2 and `05_API_SPECIFICATION.md` §1.6:
1. **Routes Covered:** `POST /api/v1/distress-requests` (`isSimulated: false`, `actor_scope = 'PUBLIC'`) and `POST /api/v1/coordinator/distress-requests/simulated` (`isSimulated: true`, `actor_scope = 'STAFF_USER:' || userId`).
2. **Idempotency Claim & Input Match:** Require `Idempotency-Key` UUIDv4 matching body `clientSubmissionId` (`400 IDEMPOTENCY_KEY_MISMATCH` otherwise). Compute canonical `SHA-256` `request_hash` over normalized request JSON. Concurrent `IN_PROGRESS` row returns `409 IDEMPOTENCY_IN_PROGRESS`; differing body hash returns `422 IDEMPOTENCY_CONFLICT`.
3. **Optional 256-Bit Client Seal Key (`X-Idempotency-Seal-Key`):**
   - Strictly 43-char unpadded base64url (`^[A-Za-z0-9_-]{43}$`, 32 bytes decoded; else `400 INVALID_SEAL_KEY`).
   - **Canonical AAD Byte String (exact ASCII/UTF-8, no trailing delimiter):**
     `ORBITRA:v1|<idempotency_key>|<endpoint_key>|<actor_scope>|<is_simulated>`
   - **Encryption & Storage Exclusivity (`Blocker 3`):**
     - If `X-Idempotency-Seal-Key` supplied: encrypt `DistressCreateResponse` in RAM via AES-256-GCM (`12-byte` random IV, `16-byte` auth tag, `cipher.setAAD(aadBytes)`), compute `aadBindingHash = sha256Hex(aadBytes)`, store compact JSON envelope in `idempotency_records.sealed_response_ciphertext` with `response_status = 201`, `response_body_json = NULL`, and zeroize key buffer in `finally`.
     - If omitted at intake: persist `response_status = 200`, `sealed_response_ciphertext = NULL`, `response_body_json = { requestId, referenceCode, status, secretReplayUnavailable: true }` while returning `DistressCreateResponse` once (`201`) from RAM.
4. **Replay Matrix (`<= 48h` TTL vs Post-TTL):**
   - Valid matching seal key -> decrypt with `decipher.setAAD(expectedAadBytes)`, verify `aadBindingHash` timing-safe pre-check, return `201` + `X-Idempotency-Replay: true`.
   - Omitted seal key on replay (or unsealed initial) -> `200` `DistressCreateReplayUnsealedResponse`.
   - Wrong seal key / auth tag fail -> `422 SEAL_KEY_DECRYPTION_FAILED` (zero secret leak, ciphertext preserved).
   - `aadBindingHash` mismatch / malformed envelope -> `422 SEAL_ENVELOPE_INTEGRITY_FAILED`.
   - Post-48h purge duplicate `clientSubmissionId` -> `executeWithIdempotency` checks expired `idempotency_records` (`409 DUPLICATE_SUBMISSION_EXPIRED`), and if the expired `idempotency_records` row was already purged, domain insert hits `distress_requests.UNIQUE (client_submission_id)` (SQLSTATE `23505`), which the repository MUST map to `409 DUPLICATE_SUBMISSION_EXPIRED` so `executeWithIdempotency` cleans up the transient `IN_PROGRESS` record via `abortInProgress` cleanly.

---

## 3. PII Anonymization & Retention Architecture (`DB-01`, `DB-R02`, `DEC-12`)

### 3.1 Exact PII Classification & Scrub Matrix

| Table | Fields Scrubbed to `NULL` on Anonymization | Fields Permanently Preserved (Zero PII) | Post-Scrub Integrity Guarantee |
|---|---|---|---|
| **`distress_requests`** | `address_text`, `landmark_text`, `contact_phone`, `contact_name`, `notes`, `location_point`, `gps_accuracy_m`; sets `anonymized_at = now()` | `id`, `reference_code`, `client_submission_id`, `region_id`, `district_id`, `locality_id`, `is_simulated`, `category_code`, `status`, `affected_count`, `effective_affected_count`, `water_depth_cm`, `effective_water_depth_cm`, `has_*` vulnerability flags, `urgency_level`, `effective_urgency_level`, `append_count`, `suggested_priority_score`, `closed_at`, `retention_anchor_at`, `created_at`, `updated_at` | `chk_distress_usable_location_and_anonymization` (`DB-01`) permits all 7 PII/location fields `NULL` iff `anonymized_at IS NOT NULL`. |
| **`distress_request_updates`** | `update_note`; sets `anonymized_at = now()` | `id`, `distress_request_id`, `is_simulated`, `client_update_id`, `sequence_no`, `actor_type`, `actor_user_id`, `actor_token_id`, `previous_*`, `affected_count_delta`, `resulting_effective_count`, `updated_*`, `created_at` | `CHECK (anonymized_at IS NULL OR update_note IS NULL)` satisfied while full household metric delta timeline stays intact. |
| **`request_location_history`** | `previous_point`, `new_point`; sets `anonymized_at = now()` | `id`, `distress_request_id`, `is_simulated`, `actor_type`, `actor_user_id`, `actor_token_id`, `created_at` | `CHECK (anonymized_at IS NULL OR (previous_point IS NULL AND new_point IS NULL))`. |
| **`request_access_tokens`** | **NONE scrubbed, NONE deleted** (revoked if active at anonymization via `revoked_at = COALESCE(revoked_at, now())`) | All columns (`token_hash` only; zero PII) | Satisfies `ON DELETE RESTRICT` from updates/history/sync records (`Blocker 2`). |
| **`incident_requests` & `incidents`** | **NONE** (zero direct citizen PII; links stay intact) | All incident & link rows (`ACTIVE`/`UNLINKED`) | Household-incident historical counts remain intact for post-disaster reporting (`DEC-12`). |
| **`request_status_history` & `audit_logs`** | **NONE** (`reason_code` contains enum/code only, zero PII) | Full immutable audit & status logs | Audit trail integrity preserved across DPDP retention runs (`DEC-12`). |

### 3.2 Retention Anchor Precedence & Execution Safety
1. **Incident-Linked Request (`link_status = 'ACTIVE'`):** `retention_anchor_at` stays `NULL` while linked active incident is `OPEN`, `VERIFIED`, `IN_PROGRESS`, or merely `RESOLVED` (post-rescue check window). When that incident transitions to `CLOSED`, `INVALID`, or `DUPLICATE_CLOSED` (`closed_at = now()`), ONLY requests whose active link points to that closing incident (and whose own status is terminal or closed alongside the incident) receive `retention_anchor_at = incidents.closed_at`.
2. **Unlinked vs. Re-Linked Requests (`Conflict Guard #3`):**
   - If a request transitions directly to `COMPLETED` / `CLOSED` / `DUPLICATE_CLOSED` with no active incident link -> sets `closed_at = now()` and `retention_anchor_at = closed_at`.
   - If an abandoned unlinked request stays inactive for `UNLINKED_ABANDONED_DAYS` (`180` days), coordinator/system closes it (`CLOSED`, `closed_at = now()`, `retention_anchor_at = now()`).
   - If a request is **unlinked** (`link_status = 'UNLINKED'`) from Incident A and **actively linked** (`link_status = 'ACTIVE'`) to Incident B, closing Incident A MUST NOT stamp `retention_anchor_at` on the request; Incident B governs its anchor.
   - If a request is re-opened or linked to a new active incident prior to anonymization (`anonymized_at IS NULL`), `retention_anchor_at` resets to `NULL`.
3. **Retention Eligibility Query:** Background worker (Phase 9) or early coordinator/admin scrub executes:
   `WHERE anonymized_at IS NULL AND retention_anchor_at IS NOT NULL AND now() >= retention_anchor_at + make_interval(days => pii_retention_days)` inside an ACID transaction, updating `distress_requests`, `distress_request_updates`, and `request_location_history` (plus Batch 06 `outcome_notes` / `progress_note` when Batch 06 exists), revoking any lingering active token, and inserting `DISTRESS_PII_ANONYMIZED` into `audit_outbox`.
4. **DPDP Legal Gate (`DEC-12`):** Schedule (`90d` post-closure / `180d` unlinked) remains a draft engineering control pending legal DPDP Act (2023) review prior to production citizen launch.
