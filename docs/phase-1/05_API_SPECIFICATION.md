# 05 — ORBITRA API & External Integration Specifications (Phase 1 Consolidated Correction)

**Project:** ORBITRA  
**Phase:** Phase 1 — Architecture & Engineering Specifications  
**Scope:** Area C — REST API Inventory, Security, Idempotency, Offline Conflicts, SSE & Adapter Contracts  
**Corrections Applied:** `API-01`–`API-12`, `OA-01`–`OA-10`, `API-F01`–`API-F05`, and 18 Additional API/OpenAPI Requirements  
**Machine-Readable Contract:** [openapi.yaml](./openapi.yaml) (OpenAPI 3.1.0 — 77 Paths, 92 Operations)  
**Document Status:** Phase 1 Corrected Specification (Specification Only — No API Code Implemented)

---

## 1. Cross-Cutting API Contracts

### 1.1 Base Path, Versioning, Payload Limit & Health Redaction
- **Base Path:** `/api/v1` (URI major versioning; additive optional fields non-breaking; breaking changes require `/api/v2` with `Deprecation`/`Sunset` headers).
- **Content Types & 64 KB Request Cap (`Add #9`, `API-F04`):** `application/json; charset=utf-8` capped strictly at **64 KB (`65,536` bytes)** across **all 50 JSON request-body operations** (`413 PAYLOAD_TOO_LARGE` referencing `#/components/responses/PayloadTooLargeResponse` if exceeded; attachments deferred per `DEC-02`). `text/event-stream; charset=utf-8` for SSE `/api/v1/events`.
- **Public Health Endpoint Hardening (`Add #18`):** `GET /health/live` and `GET /health/ready` return only `{ status: "OK"|"DEGRADED"|"DOWN", timestamp, checks: { database, postgis, worker } }` — zero database hostnames, version strings, IP addresses, or stack traces.

### 1.2 Standard Error, Status Codes & `409 Conflict` Envelope (`Add #11`, `#12`, `#13`)
- **Standardized Status Codes (`Add #11`):** `400` (malformed JSON / header mismatch), `401` (missing/expired/invalid credentials), `403` (role, permission, `VERIFIED` volunteer gate, region, or self-approval violation), `404` (resource missing OR hidden simulated object without `simulation:read` permission), `409` (optimistic `version` mismatch, assignment cancellation conflict, inventory limit, invalid state transition, or idempotency in-flight), `422` (Zod semantic validation or idempotency payload mismatch), `429` (rate limit with `Retry-After`).
- **Unauthorized vs. Not-Found Policy (`Add #13`):**
  - Public endpoints & unprivileged callers: missing or out-of-scope simulated records return `404 NOT_FOUND` (no existence oracle).
  - Authenticated staff calling a non-simulated operational record outside their assigned `region_id`s receive `403 FORBIDDEN_REGION` (audited); if the record is `is_simulated = TRUE` and caller lacks `simulation:read` or `includeSimulated=true`, return **`404 NOT_FOUND`** (`OA-08`).
- **Error Envelope:** `{ error: { code, message, correlationId, retryable, fieldErrors?, conflictDetails? } }`.
- **Offline `409` Conflict Contract (`API-07`, `RDM-03`):** When a Field Responder syncs offline `field-updates` or `complete` on a `CANCELLED`/`REASSIGNED`/`COMPLETED` assignment, server preserves the note in `field_updates` (`sync_conflict_status = 'PRESERVED_FOR_REVIEW'`), returns `409 OFFLINE_ASSIGNMENT_STALE_CONFLICT` with `conflictDetails: { serverCurrentStatus, preservedFieldUpdateId, syncConflictStatus: "PRESERVED_FOR_REVIEW", localCacheAction: "PURGE_TASK_CACHE" }`, notifies the Coordinator, and triggers client cache purge.

### 1.3 Auth, Session, CSRF & Admin Safety (`OA-02`, `OA-03`, `Add #17`)
- **Cookie & CSRF Contract (`Add #17`):** `POST /auth/login` verifies Argon2id hash, creates hashed session + CSRF secret in `sessions`, sets `orb_sid` (`HttpOnly; Secure; SameSite=Lax; Path=/api/v1`, `8h` idle / `24h` absolute expiry), and returns `SessionInfoResponse` (`csrfToken` included **only** on `/auth/login` and `/auth/session`). `POST /auth/logout` and password reset revoke active sessions (`sessions.revoked_at`).
- **Machine-Readable RBAC & Caller Metadata Contract (`OA-03`, `API-F03`, Blocker 4):** Every operation in `openapi.yaml` declares explicit caller/auth semantics:
  - `x-auth-required`: `true` if the operation mandates credentials (`SessionCookie` or `GuestTrackingHeader + ReferenceCodeHeader`), `false` if callable unauthenticated (public read, login/recovery/register, public distress intake, or guest distress track body).
  - `x-caller-type`: Strictly one of `PUBLIC`, `GUEST_TRACKING_CREDENTIAL`, `AUTHENTICATED_SESSION`, or `AUTHENTICATED_OR_GUEST_CREDENTIAL`.
  - `x-required-roles`: Strictly the authenticated caller role(s) required (from `[VOLUNTEER, COORDINATOR, FIELD_RESPONDER, ADMINISTRATOR]`) — **`[]` on unauthenticated public endpoints** (`/health/*`, `/auth/login`, `/auth/password/*`, `/volunteers/register`, `/regions*`, `/preparedness/*`, `/audio-clips`, `/shelters` GET, `/alerts*` GET, `POST /distress-requests`, `POST /distress-requests/track`). Login/recovery endpoints instead document `x-eligible-target-roles: [VOLUNTEER, COORDINATOR, FIELD_RESPONDER, ADMINISTRATOR]`; `/volunteers/register` declares `x-target-account-role: VOLUNTEER`. Simulated distress creation uses a separate dedicated authenticated endpoint (`POST /coordinator/distress-requests/simulated`) requiring `SessionCookie + CsrfHeader`, `x-required-roles: [COORDINATOR]`, `x-required-permissions: [simulation:create]`, and `x-authorization-scope: REGION_SCOPED`. Dual-auth routes (`/distress-requests/{requestId}/append`, `/events`, `/events/poll`) declare `x-guest-auth: true` alongside authenticated `x-required-roles`.
  - `x-required-permissions`, `x-authorization-scope`, and `x-volunteer-verified-required` (enforcing `VOLUNTEER` `verification_status === 'VERIFIED'`). A valid session cookie alone never grants access without role, permission, region, and assignment checks.
- **Admin User Response Isolation (`OA-02`):** `GET /admin/users`, `POST /admin/users`, and `PATCH /admin/users/{userId}` use `AdminUserSummary` / `AdminUserCreateResponse` — **never `SessionInfoResponse`**. They never expose `csrfToken`, `passwordHash`, session secrets, or tracking credentials, and provisioning a user never creates an authenticated session.

### 1.4 Simulation Authorization Across Lists, Single-Record GETs, Mutations & SSE (`OA-01`, `OA-08`, `DEC-03`, Blocker 4, Option B `36`-Permission Model)
- **Four-Way Orthogonal Separation:**
  1. `analytics:read_region` / `analytics:read_platform`: Aggregated analytics only (`GET /analytics/*`). Never substitute for `simulation:read` or `simulation:create` and never grant individual simulated record access.
  2. `simulation:read` (`COORDINATOR` [region-scoped], `ADMINISTRATOR` [domain-gated]; denied to `CITIZEN`, `VOLUNTEER`, `FIELD_RESPONDER`): Opt-in visibility (`?includeSimulated=true`) on staff reads/SSE streams, always combined with domain read permission and regional scope. Never implies analytics, cross-region, creation, or mutation rights.
  3. `simulation:create` (`COORDINATOR` [region-scoped] ONLY): Creating explicitly flagged simulated drills/records (`isSimulated: true`) via authenticated Coordinator session + CSRF + regional assignment. Never implies public simulation, real creation, read, or mutation rights.
  4. Domain Permissions (`distress:*`, `incidents:*`, `alerts:*`, etc.): Govern real (`is_simulated = FALSE`) operational records and domain mutations.
- **Public Endpoints (`GET /alerts`, `GET /alerts/{alertId}`, `GET /preparedness/*`, `GET /shelters`, `GET /audio-clips`):** Unconditionally force `is_simulated = FALSE` and reject/omit `includeSimulated`.
- **Individual-Resource Staff GETs (`OA-08`):** `/coordinator/alerts/{alertId}`, `/coordinator/distress-requests/{requestId}`, `/incidents/{incidentId}`, `/incidents/{incidentId}/duplicate-suggestions`, `/resources/{resourceId}`, `/teams/{teamId}`, `/inventory/items/{itemId}`, and `/assignments/{assignmentId}` accept optional `?includeSimulated=true|false` (`default: false`). Querying a simulated record's UUID without both `includeSimulated=true` AND `simulation:read` permission (combined with domain read permission) returns **`404 NOT_FOUND`** prior to region checks (`403` on list endpoints if `?includeSimulated=true` is passed without `simulation:read`).
- **Simulated Mutations (`is_simulated = TRUE`):** `simulation:read` is NOT a universal prerequisite for modifying simulated records. Simulated mutations require the endpoint's domain mutation permission, role, regional scope, and strict `is_simulated` DB parity (`simulation:create` applies only when creating a new simulated record, e.g., `POST /coordinator/distress-requests/simulated`, `POST /incidents` with `isSimulated=true`, `POST /alerts` with `isSimulated=true`). Read rights are never inferred from mutation permissions, and mutation responses must not expose unauthorized simulated read projections (returning minimal ack/receipt fields or gating full read views on `simulation:read`).
- **Public vs. Simulated Distress Creation (`API-01`, Blocker 4):** Public `POST /distress-requests` accepts `PublicDistressCreateRequest` (`isSimulated` omitted or `false`) and rejects any attempt with `isSimulated: true` (`403 SIMULATION_CREATION_DENIED` / `422`). Simulated distress requests may ONLY be created via `POST /coordinator/distress-requests/simulated` (`SimulatedDistressCreateRequest`, `isSimulated: true`, `SessionCookie + CsrfHeader`, `COORDINATOR` + `simulation:create` + active region assignment).

### 1.5 Public Preparedness, Audio & Alert Translations (`OA-05`, `OA-06`, `DEC-06`, `DEC-07`, `DEC-13`)
- **Public Preparedness & Audio (`OA-05`):** `GET /preparedness/guides`, `GET /preparedness/contacts`, and `GET /audio-clips` filter `is_reviewed = TRUE AND is_simulated = FALSE`. `GET /audio-clips` excludes clips attached to `DRAFT`/`VALIDATION`/`REVIEW`/`AUTHORIZED`/`EXPIRED`/`WITHDRAWN` or `is_simulated = TRUE` alerts.
- **Public Alert Translations (`OA-06`):** `GET /alerts` and `GET /alerts/{alertId}` (`PublicAlertSummary`) expose **only** `status = 'PUBLISHED'`, `isSimulated = false`, and translations with `contentTier IN ('REVIEWED_SIMPLIFIED', 'TRANSLATED')`, `provenance IN ('HUMAN_AUTHORED', 'HUMAN_TRANSLATED')`, and `isReviewed === true`. Unreviewed `BHASHINI_MT` or `GEMINI_AI` content (`AI_ENABLED=false` default per `DEC-13`) is never exposed publicly.
- **Alert Concurrency, Supersession & `DEC-06` Lifecycle (`API-03`, `Add #1`, `#2`):**
  - `PATCH /alerts/{alertId}` and all alert transition endpoints require `version` (`409` on stale version).
  - `POST /alerts/{alertId}/supersede` creates a new `DRAFT` inheriting `regionId` and `isSimulated` directly from the parent alert (cannot cross regions or flip simulation mode).
  - Coordinator alert transitions enforce: `author != reviewer`, `author != authorizer`, `reviewer != authorizer`, and `author != publisher` (`403 ALERT_SELF_APPROVAL_DENIED`); out-of-order calls return `409 INVALID_ALERT_TRANSITION`.

### 1.6 Secure Guest Distress, Sealed Replay & Relative Append (`OA-01`, `OA-10`, `API-04`, `API-05`, `API-F02`, `API-F05`, Blockers 3–5)
- **Usable Location Contract & Nullable `addressText` (`API-F05`, `DB-F02`):**
  - `PublicDistressCreateRequest` and `SimulatedDistressCreateRequest` make `addressText`, `landmarkText`, and `location` each individually optional and nullable (`addressText: string | null`), allowing valid GPS coordinates (`location`) or a `landmarkText` without a formal street address.
  - Both request schemas enforce an OpenAPI `anyOf` invariant requiring **at least one non-null usable location** among `addressText` (`>= 3` chars), `landmarkText` (`>= 2` chars), or `location` (`GeoPoint`), matching PostgreSQL `distress_requests` `CHECK (num_nonnulls(address_text, landmark_text, location_point) >= 1)` (`422 VALIDATION_ERROR` if all three are omitted or `null`).
- **12-Point `X-Idempotency-Seal-Key` Cryptographic Replay & Exact AAD Binding Contract (`OA-10`, `API-F02`, Blocker 3, Blocker 5):**
  1. **Header Encoding & Pattern:** `X-Idempotency-Seal-Key` is an **unpadded base64url** string (`^[A-Za-z0-9_-]{43}$`, strictly 43 characters).
  2. **Exact Decoded Length:** Decodes to strictly **32 bytes (256 bits)**. Malformed strings, invalid alphabet, padding `=`, or wrong decoded byte length triggers `400 INVALID_SEAL_KEY` before distress creation or replay lookup.
  3. **Cipher Algorithm & Tag:** **AES-256-GCM** (`aes-256-gcm`).
  4. **IV / Nonce:** Fresh **12-byte (96-bit)** CSPRNG nonce (`crypto.randomBytes(12)`) generated server-side per seal operation (`ivB64u`: 16-char unpadded base64url; never reused).
  5. **Authentication Tag:** **16-byte (128-bit)** GCM authentication tag (`tagB64u`: 22-char unpadded base64url), always supplied alongside AAD during decryption.
  6. **Exact Canonical AAD Byte Sequence & Serialization (Blocker 5):** Both client and server deterministically construct the exact UTF-8 byte sequence `aadBytes = Buffer.from(aadString, 'utf8')` (pure ASCII `0x00`–`0x7F`, no BOM, no whitespace, no trailing delimiter) from the 5-field pipe-separated (`|`, `0x7C`) string:
     `ORBITRA:v1|<idempotency_key>|<endpoint_key>|<actor_scope>|<is_simulated>`
     where:
     - `<idempotency_key>`: lowercase RFC 4122 hyphenated UUIDv4 (`Idempotency-Key` == `clientSubmissionId`),
     - `<endpoint_key>`: exact literal `'POST:/api/v1/distress-requests'` or `'POST:/api/v1/coordinator/distress-requests/simulated'`,
     - `<actor_scope>`: exact literal `'PUBLIC'` or `'STAFF_USER:' + userId.toLowerCase()`,
     - `<is_simulated>`: exact literal `'false'` (public) or `'true'` (coordinator simulated).
     *(Server computes `aadBytes` and supplies `aadBytes` directly to GCM `cipher.setAAD(aadBytes)` / `decipher.setAAD(aadBytes)`.)*
  7. **Envelope Structure, Mutually Exclusive Storage & Exact `aadBindingHash` (Blocker 3 & Blocker 5):**
     - `idempotency_records.sealed_response_ciphertext` stores compact UTF-8 JSON `{ "v": 1, "alg": "AES-256-GCM", "ivB64u": "<16-char>", "tagB64u": "<22-char>", "ciphertextB64u": "<b64u>", "aadBindingHash": "<64-hex>" }` (over encrypted compact UTF-8 JSON `DistressCreateResponse`).
     - **`aadBindingHash` Algorithm, Input & Encoding:** `SHA-256(aadBytes)` computed **directly over the exact canonical AAD byte sequence** above, formatted as a **64-character lowercase hexadecimal string** (`^[0-9a-f]{64}$`, 32-byte digest).
     - **DB Storage Exclusivity (Blocker 3):** Enforced by DB `CHECK ((status = 'IN_PROGRESS' AND response_status IS NULL AND response_body_json IS NULL AND sealed_response_ciphertext IS NULL) OR (status = 'COMPLETED' AND response_status IS NOT NULL AND num_nonnulls(response_body_json, sealed_response_ciphertext) = 1))`. Sealed intake sets `response_status = 201`, `response_body_json = NULL`, and populates `sealed_response_ciphertext`; unsealed intake sets `response_status = 200`, `sealed_response_ciphertext = NULL`, and populates `response_body_json` with non-secret summary `{ requestId, referenceCode, status, secretReplayUnavailable: true }` (never storing `trackingSecret` on disk).
  8. **Server Key Lifecycle:** Decoded 32-byte key exists strictly in request-scoped RAM for encrypt/decrypt, is explicitly zeroized (`keyBuf.fill(0)`) inside a `finally` block immediately afterward, and is never persisted, cached, or serialized.
  9. **Client IndexedDB Lifecycle:** Browser/PWA generates `replaySealKey` alongside `clientSubmissionId` (UUIDv4), stores it in IndexedDB `distress_outbox` **strictly while `SAVED_LOCALLY` / `QUEUED` / `SYNCHRONIZING`**, and **deletes it immediately** once `SERVER_CONFIRMED` persists the `trackingSecret` receipt (or if cancelled/purged).
  10. **Replay Verification Procedure (6 Steps) & Response/Failure Matrix (Blocker 5):**
      - *Replay Verification Steps:* (i) Validate `X-Idempotency-Seal-Key` syntax (`400 INVALID_SEAL_KEY`); (ii) Parse `SealedIdempotencyEnvelope` JSON and verify fields `v=1`, `alg="AES-256-GCM"`, IV/tag/hex lengths; (iii) Reconstruct canonical `expectedAadBytes` from request context (`idempotency_key`, `endpoint_key`, `actor_scope`, `is_simulated`); (iv) Compare `sha256Hex(expectedAadBytes)` via `crypto.timingSafeEqual` against `envelope.aadBindingHash` (**pre-check only — never substitutes for GCM authentication**); (v) Execute AES-256-GCM decryption passing `expectedAadBytes` to `decipher.setAAD(expectedAadBytes)` and 16-byte `tagB64u` to `decipher.setAuthTag` in RAM, zeroizing key immediately; (vi) Parse decrypted JSON and verify `clientSubmissionId` / `requestId` match `idempotency_records`.
      - *Response & Failure Matrix (`POST /distress-requests` & `POST /coordinator/distress-requests/simulated`):*
        - Initial valid request (sealed or unsealed): **`201 Created`** (`DistressCreateResponse` once from RAM).
        - Replay (`<= 48h`, matching `request_hash`) WITH matching `X-Idempotency-Seal-Key`: **`201 Created`** (`DistressCreateResponse` + `X-Idempotency-Replay: true`).
        - Replay (`<= 48h`, matching `request_hash`) WITHOUT `X-Idempotency-Seal-Key` (or initial omitted key): **`200 OK`** (`DistressCreateReplayUnsealedResponse`, `secretReplayUnavailable: true` derived without exposing secrets).
        - Malformed `X-Idempotency-Seal-Key`: **`400 INVALID_SEAL_KEY`**.
        - Wrong/mismatched `X-Idempotency-Seal-Key` OR GCM authentication tag failure: **`422 SEAL_KEY_DECRYPTION_FAILED`** (zero secret leakage; ciphertext never overwritten).
        - `aadBindingHash` mismatch (context/row swap) OR malformed/corrupted stored envelope: **`422 SEAL_ENVELOPE_INTEGRITY_FAILED`** (audited with IDs only; never falls back to unauthenticated plaintext).
        - Replay AFTER `48h` TTL purge: **`409 DUPLICATE_SUBMISSION_EXPIRED`**.
  11. **Logging & Telemetry Redaction:** `X-Idempotency-Seal-Key` header, key bytes, `trackingSecret`, decrypted `DistressCreateResponse`, `ivB64u`, `tagB64u`, and `ciphertextB64u` are scrubbed/excluded from Pino structured logs, HTTP access logs, Prometheus metrics, and Sentry/error traces.
  12. **Retry Consistency Rule:** Client offline retries MUST reuse exact original `Idempotency-Key` (`== clientSubmissionId`), `endpoint_key`, `isSimulated`, and `X-Idempotency-Seal-Key`; mismatched `Idempotency-Key` vs `clientSubmissionId` returns `400 IDEMPOTENCY_KEY_MISMATCH`, and mismatched body returns `422 IDEMPOTENCY_CONFLICT`.
- **Secure Relative Append (`OA-01`):**
  - `POST /distress-requests/{requestId}/append` has **no** anonymous credential-free path. Security MUST satisfy **one of two** explicit options:
    1. `(SessionCookie + CsrfHeader)` for a `COORDINATOR` with `region_id` scope (`CoordinatorDistressAppendBody`), OR
    2. `(GuestTrackingHeader [Authorization: Bearer <trackingSecret>] + ReferenceCodeHeader [X-Reference-Code])` bound to that exact `requestId` (`GuestDistressAppendBody`), matching a `oneOf` discriminated request schema.
- **Guest Tracking Redaction (`API-04`):** `POST /distress-requests/track` requires `{ referenceCode, trackingSecret }` in JSON body, verifies constant-time `HMAC-SHA256`, and returns `DistressTrackRedactedResponse` (locality/district summary only; zero raw GPS coords, internal staff notes, or other households' data).

### 1.7 Inventory Movement Contract, Assignments, Teams & Pagination (`OA-07`, `Add #3`–`#5`, `#14`)
- **Inventory Movements (`OA-07`, `DB-R07`, `DB-R13`):** `POST /inventory/movements` uses a discriminated `oneOf` (`movementType`: `RESTOCK`, `RESERVE`, `RELEASE`, `DISPATCH`, `RETURN`, `ADJUSTMENT`) with explicit `onHandDelta` and `reservedDelta` fields matching `03_DATABASE_DESIGN.md` §4.3, plus `Idempotency-Key`.
- **Teams & Assignments (`Add #3`–`#5`):** `POST /teams` validates `teamLeadUserId` is in `memberUserIds`, all members are unique, region-assigned, and `VERIFIED` if volunteers. `POST /assignments/{assignmentId}/complete` requires `version` (`409` on mismatch) and verifies every `householdOutcomes[].distressRequestId` belongs to the assignment's `incident_id` (`422` otherwise).
- **Cursor Pagination (`Add #14`):** All growing collections (`/alerts`, `/coordinator/alerts`, `/shelters`, `/volunteers/opportunities`, `/coordinator/distress-requests`, `/incidents`, `/resources`, `/teams`, `/inventory`, `/assignments`, `/notifications`, `/admin/users`, `/admin/audit-logs`, `/admin/jobs/dlq`) accept `cursor` + `limit` (max 100) and return `PaginationMeta`.

### 1.8 Safe Simulated-Data Purge (`OA-09`, `API-09`)
`POST /admin/simulated-data/purge`:
- **AuthZ & Guards:** `ADMINISTRATOR` only (`x-required-roles: [ADMINISTRATOR]`), `SessionCookie` + `CsrfHeader` + `Idempotency-Key`.
- **Scope:** **Global** across all regions when `regionId` is omitted; **single-region** when `regionId` is provided.
- **Conditional Schema:** `oneOf` (`SimulationPurgeDryRunRequest` with `dryRun: true` vs. `SimulationPurgeExecuteRequest` with `dryRun: false` and `confirmationPhrase: "PURGE SIMULATED DATA"`).
- **Execution & Response:** Executes atomically in reverse FK order strictly `WHERE is_simulated = TRUE`, verifies `realOperationalRowsAffected === 0`, and returns a **non-null `auditEventId` (UUID)** on actual deletion (`dryRun: false`).

### 1.9 SSE & Authenticated Polling Contract (`OA-04`, `API-11`, `Add #6`, `#8`)
- **Auth & Browser Guest Client (`OA-04`):** `GET /events` and `GET /events/poll` require `(SessionCookie)` OR `(GuestTrackingHeader + ReferenceCodeHeader)`. Because browser native `EventSource` cannot attach custom `Authorization` / `X-Reference-Code` headers without leaking secrets in URLs, guest PWA clients **must use `fetch()`-based SSE streaming** (`ReadableStream` / `@microsoft/fetch-event-source`).
- **Simulation Filtering on Events (`Option B`):** Staff (`COORDINATOR`, `ADMINISTRATOR`) receive `is_simulated = TRUE` events ONLY when holding **`simulation:read`** alongside `notifications:read_own` (`VOLUNTEER` and `FIELD_RESPONDER` lack `simulation:read` and receive `is_simulated = FALSE` only). Guest tokens remain strictly scoped to their own verified `distressRequestId` and never grant general simulated-record access.
- **Unified Cursors, Replay & Redaction (`Add #6`, `#8`):** SSE `id: <eventSeq>` and `/events/poll?sinceEventId=<eventSeq>` both reference `notifications.event_seq`. Streams filter strictly to caller's `(regionIds)` / `(active assignmentIds)` / `(verified distressRequestId)`. Replay window is **24 hours / 1,000 events**; gaps emit `event: resync_required` (SSE) or `resyncRequired: true` (polling). Event payloads use redacted `NotificationEventPayload` (no raw household PII or secrets).

---

## 2. Complete MVP API Inventory (77 Paths, 92 Operations in [openapi.yaml](./openapi.yaml) — Reconciled 1:1)

| Domain | Ops | Endpoints (`77` Unique Paths) | Auth & Scope |
|---|---:|---|---|
| **Health** | `2` | `GET /health/live`, `GET /health/ready` | `x-auth-required: false`, `x-required-roles: []` (`PUBLIC`, redacted status) |
| **Auth** | `5` | `POST /auth/login`, `POST /auth/logout`, `GET /auth/session`, `POST /auth/password/forgot`, `POST /auth/password/reset` | `PUBLIC` (`x-required-roles: []`, `x-eligible-target-roles`) on login/forgot/reset; `AUTHENTICATED_SESSION` (`SELF`) on session/logout |
| **Volunteers** | `5` | `POST /volunteers/register`, `GET /volunteers/me`, `PATCH /volunteers/me`, `GET /volunteers/opportunities`, `POST /coordinator/volunteers/{userId}/verify` | `PUBLIC` (`x-required-roles: []`) on register; `VERIFIED` gate on opportunities; Region Coord/Admin verify |
| **Regions** | `5` | `GET /regions`, `POST /regions`, `GET /regions/{regionId}`, `PATCH /regions/{regionId}`, `GET /regions/{regionId}/districts` | `PUBLIC` (`x-required-roles: []`) active read; Admin write (`GLOBAL_ADMIN`) |
| **Preparedness (`RDM-06`)** | `4` | `GET /preparedness/guides`, `POST /preparedness/guides`, `GET /preparedness/contacts`, `GET /audio-clips` | `PUBLIC` (`is_reviewed=true, is_simulated=false`, `x-required-roles: []`); Coord/Admin write |
| **Shelters (`RDM-06`)** | `3` | `GET /shelters`, `POST /shelters`, `PATCH /shelters/{shelterId}/status` | `PUBLIC` (`x-required-roles: []`) read; Region Coord/Admin/Scoped `VERIFIED` Vol write |
| **Alerts** | `15` | `GET /alerts`, `POST /alerts`, `GET /alerts/{alertId}`, `PATCH /alerts/{alertId}`, `GET /coordinator/alerts`, `GET /coordinator/alerts/{alertId}`, `POST /alerts/{alertId}/{validate,submit-review,review,authorize,publish,withdraw,supersede}`, `POST /alerts/{alertId}/translations`, `POST /translations/{translationId}/approve` | `PUBLIC` non-sim published only (`x-required-roles: []`); Region staff + `DEC-06` separation + `version` |
| **Distress** | `7` | `POST /distress-requests`, `POST /distress-requests/track`, `POST /distress-requests/{requestId}/append`, `POST /coordinator/distress-requests/simulated`, `GET /coordinator/distress-requests`, `GET /coordinator/distress-requests/{requestId}`, `POST /coordinator/distress-requests/{requestId}/revoke-token` | Public intake (`isSimulated=false`, Sealed Idemp.); Simulated intake (`COORDINATOR` + `simulation:create` + CSRF); Redacted `/track`; Dual-auth `/append` (`OA-01`); Region Coord |
| **Incidents & Priority** | `9` | `GET /incidents`, `POST /incidents`, `GET /incidents/{incidentId}`, `PATCH /incidents/{incidentId}/status`, `POST /incidents/{incidentId}/verify`, `GET /incidents/{incidentId}/duplicate-suggestions`, `POST /incidents/{incidentId}/requests`, `DELETE /incidents/{incidentId}/requests/{requestId}`, `POST /incidents/{incidentId}/priority-review` | Region Coord (`incidents:manage_region`; `+ simulation:create` on `POST` if `isSimulated`; `+ simulation:read` on `includeSimulated` / `OA-08` `404`) |
| **Resources & Inventory** | `11` | `GET /resources`, `POST /resources`, `GET /resources/{resourceId}`, `PATCH /resources/{resourceId}`, `GET /teams`, `POST /teams`, `GET /teams/{teamId}`, `GET /inventory`, `POST /inventory/items`, `GET /inventory/items/{itemId}`, `POST /inventory/movements` | Region Coord + `includeSimulated` gated (`simulation:read` / `OA-08` `404`; `+ simulation:create` if creating simulated); Discriminated `oneOf` + scoped Idemp. on `/movements` |
| **Assignments & Field Ops** | `11` | `GET /assignments`, `POST /assignments`, `GET /assignments/{assignmentId}`, `POST /assignments/{assignmentId}/{accept,decline,reassign,cancel}`, `PATCH /assignments/{assignmentId}/status`, `POST /assignments/{assignmentId}/field-updates`, `POST /assignments/{assignmentId}/complete`, `POST /assignments/{assignmentId}/conflict-notes/{updateId}/resolve` | Region Coord dispatch (`+ simulation:create` if simulated) / cancel / resolve; Active Assigned Responder/VerVol execute (`is_simulated=false` only; `409` preserves notes) |
| **Notifications & SSE** | `4` | `GET /notifications`, `POST /notifications/{notificationId}/read`, `GET /events`, `GET /events/poll` | `AUTHENTICATED_SESSION` (`SELF`) on `/notifications*`; Dual-auth (`SessionCookie` [`+ simulation:read` for sim events] OR `GuestTrackingHeader + X-Reference-Code` [verified `distressRequestId` only]) on `/events*` |
| **Admin & Analytics** | `11` | `GET /analytics/overview`, `GET /admin/users`, `POST /admin/users`, `PATCH /admin/users/{userId}`, `GET /admin/regions/assignments`, `POST /admin/regions/assignments`, `GET /admin/audit-logs`, `GET /admin/jobs/dlq`, `POST /admin/simulated-data/purge`, `GET /admin/config`, `PATCH /admin/config` | Admin (`analytics:read_region`/`analytics:read_platform` aggregated only; `Coord` regional ops & audit logs; `AdminUserSummary` zero session/CSRF leak; `oneOf` purge `admin:system_manage`) |
| **Total** | **`92`** | **All 77 unique path templates across 13 tags** | **50 JSON request-body operations enforce `413 PAYLOAD_TOO_LARGE` (`64 KB` cap)** |

---

## 3. External Integration Adapter Resilience & Contracts (`API-08`)

All external dependencies remain **disabled or mock-only in MVP until verified**:
- **Resilience:** `5,000 ms` timeout, max `2` jittered retries on idempotent reads (`0` retries on mutations), circuit breaker opening for `60s` after `5` consecutive failures, strict Zod validation + XXE-disabled XML parsing quarantining malformed payloads.
- **Unverified / Deferred Status:** `AlertSourceAdapter` external feeds (`auto_publish_allowed = false` per `DEC-06`), `TranslationAdapter` (`Bhashini` flagged `is_reviewed = false`, never auto-published per `OA-06`), `AudioGuidanceContract` (bounded prerecorded reviewed clips only per `DEC-07`), `IntelligenceAdapter` (`AI_ENABLED=false`, zero PII per `DEC-13`), and `NotificationChannelAdapter` (`SMS_ENABLED=false` until TRAI DLT verified per `DEC-11`).

---

## 4. API Addendum (2026-12-14): Citizen Emergency Profile & Quick Emergency Endpoints (`DEC-04-ADD`)

- **New Authenticated & Public Citizen Endpoints (`/api/v1/citizens/*`):**
  - `POST /api/v1/citizens/register` (optional voluntary `CITIZEN` signup; rate-limited; `no-store`; never registers staff/volunteer roles)
  - `POST /api/v1/citizens/recovery-request` (anti-enumeration `202`, queues Admin-assisted verification; zero fake SMS/email OTP)
  - `GET/PATCH /api/v1/citizens/me/profile`, `POST /api/v1/citizens/me/consent`, `POST /api/v1/citizens/me/deletion-request`, `POST /api/v1/citizens/me/password`
  - `GET/POST /api/v1/citizens/me/locations`, `PATCH/DELETE /api/v1/citizens/me/locations/:locationId`
  - `GET /api/v1/citizens/me/distress-requests` (strict ownership-scoped report history; zero internal operational notes)
- **Admin Recovery Operations (`/api/v1/admin/citizens/*`):** `GET /admin/citizens/recovery-requests`, `POST /admin/citizens/:userId/recovery-token`.
- **Reused Distress Contract Extensions (`POST /api/v1/distress-requests`):** Additive defaulted fields `locationSource` (`LIVE_GPS | SAVED_HOME | SAVED_WORKPLACE | MANUAL`), `gpsCapturedAt`, `inputMode` (`GUIDED_FORM | QUICK_TEXT | VOICE_TRANSCRIPT`), `savedLocationId`, `includeProfileHouseholdContext`; guest submission and `/track` remain 100% intact.
