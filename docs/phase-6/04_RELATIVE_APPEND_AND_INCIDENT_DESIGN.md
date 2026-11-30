# 04 — ORBITRA Phase 6 Relative Append & Incident Management Design

**Project:** ORBITRA  
**Phase:** Phase 6 Specification (`DEC-03`, `DEC-05`, `DEC-09`, `DB-08`, `DB-10`, `DB-12`, `DB-R09`, `DB-R10`, `DB-R12`, `Correction D`, `OA-01`)  
**Status:** Design Specification Only (Zero code implemented)

---

## 1. Non-Destructive Relative Append Architecture (`DEC-09`, `DB-12`, `OA-01`)

### 1.1 Immutability & Dual-State Separation
- **Original Submission Columns Never Mutated:** Upon initial intake (`POST /distress-requests` or `/coordinator/distress-requests/simulated`), `affected_count`, `water_depth_cm`, `urgency_level`, `address_text`, `landmark_text`, `location_point`, and `notes` are captured verbatim, and `effective_*` columns initialize to those exact values (`append_count = 0`).
- Subsequent `POST /api/v1/distress-requests/{requestId}/append` operations **never overwrite** `affected_count`, `water_depth_cm`, `urgency_level`, or `notes`. Every update writes a new row in `distress_request_updates` and recalculates `effective_affected_count`, `effective_water_depth_cm`, `effective_urgency_level`, and `append_count`.

### 1.2 Authorization Dual-Path Enforcement (`OA-01`)
`POST /api/v1/distress-requests/{requestId}/append` prohibits empty `{}` unauthenticated access and requires one of:
1. **`GUEST` Path (`GuestDistressAppendBody`):** `Authorization: Bearer <trackingSecret>` + `X-Reference-Code: <referenceCode>`, verified via constant-time `HMAC-SHA256`, matching `distress_requests.id === requestId`, `reference_code === X-Reference-Code === body.referenceCode`, `revoked_at IS NULL`, `expires_at > now()`, and `locked_until IS NULL OR locked_until <= now()`. Failed auth triggers identical lockout accounting (`failed_attempts`) and audit event.
2. **`COORDINATOR` Path (`CoordinatorDistressAppendBody`):** Valid `SessionCookie` + `X-CSRF-Token`, `role === 'COORDINATOR'`, domain mutation permission `distress:append_token`, active `user_region_assignments` containing target `distress_requests.region_id` (`DEC-05`), and strict `(distress_request_id, is_simulated)` DB parity. Analytics permissions (`analytics:read_*`) never authorize append, and `simulation:read` is NOT treated as a universal prerequisite for simulated append (`DistressAppendResponse` returns only minimal non-PII update confirmation fields `{ updateId, distressRequestId, sequenceNo, effectiveAffectedCount, effectiveWaterDepthCm, effectiveUrgencyLevel, createdAt }`, never exposing full household PII or acting as an unauthorized read channel).

### 1.3 Atomic Concurrency & Effective-State Reconstruction Protocol
All append writes run inside a single ACID transaction (`READ COMMITTED` with exclusive row lock):

1. **Pre-Lock Header/Idempotency Claim (`executeWithIdempotency` compatibility):**
   - Validate `Idempotency-Key` (required UUIDv4, matching `body.clientUpdateId`, else `400 IDEMPOTENCY_KEY_MISMATCH`).
   - `/append` is unsealed (`sealed_response_ciphertext = NULL`, zero tracking secrets returned); do **not** accept `X-Idempotency-Seal-Key` sealing on `/append` (canonical 5-field `aadBindingHash` in `05_API_SPECIFICATION.md` §1.6 applies exclusively to `POST /distress-requests` and `POST /coordinator/distress-requests/simulated`).
   - Claim `idempotency_records` on `(idempotency_key, 'POST:/api/v1/distress-requests/{requestId}/append', actor_scope)` where `actor_scope` is `'GUEST_TOKEN:' || tokenId` or `'STAFF_USER:' || userId`.
   - Active `IN_PROGRESS` -> `409 IDEMPOTENCY_IN_PROGRESS`; completed + matching `request_hash` -> replay stored `201` `DistressAppendResponse` (`sealed_response_ciphertext = NULL`); mismatched `request_hash` -> `422 IDEMPOTENCY_CONFLICT`.
   - On expired/purged `idempotency_records` after `48h`, `distress_request_updates.UNIQUE (client_update_id)` (SQLSTATE `23505`) MUST be mapped to `AppError.conflict(..., 'DUPLICATE_SUBMISSION_EXPIRED')` so `executeWithIdempotency` runs `abortInProgress` and returns `409 DUPLICATE_SUBMISSION_EXPIRED`.
2. **Row-Level Serialization:** Execute `SELECT * FROM distress_requests WHERE id = $1 FOR UPDATE`. Two concurrent appends against the same household strictly serialize on the database row lock (`sequence_no` races eliminated).
3. **Terminal & Privacy Guards:**
   - If `status IN ('CLOSED', 'DUPLICATE_CLOSED')` -> rollback and return `409 DISTRESS_REQUEST_CLOSED` (terminal requests cannot be appended).
   - If `anonymized_at IS NOT NULL` -> rollback and return `409 DISTRESS_REQUEST_ANONYMIZED`.
4. **Deterministic Reconstruction Arithmetic (`DB-12`):**
   - `delta = body.affectedCountDelta ?? 0` (bounded `-50..+50`).
   - `nextCount = row.effective_affected_count + delta`. If `nextCount < 1` or `nextCount > 5000` -> `422 VALIDATION_ERROR`.
   - `nextWaterDepth = body.updatedWaterDepthCm !== undefined ? body.updatedWaterDepthCm : row.effective_water_depth_cm`.
   - `nextUrgency = body.updatedUrgency !== undefined ? body.updatedUrgency : row.effective_urgency_level`.
   - `nextSeq = row.append_count + 1`.
5. **Atomic Persist & Audit (`RDM-02`):**
   - `INSERT INTO distress_request_updates` storing `(sequence_no = nextSeq, actor_type, actor_user_id / actor_token_id, previous_*, resulting_effective_count = nextCount, updated_water_depth_cm, updated_urgency, update_note)`.
   - `UPDATE distress_requests SET effective_affected_count = nextCount, effective_water_depth_cm = nextWaterDepth, effective_urgency_level = nextUrgency, append_count = nextSeq, updated_at = now()`.
   - Deterministic replay invariant: folding ordered `distress_request_updates` (`ORDER BY sequence_no ASC`) over initial `distress_requests` columns yields bit-identical `(effective_affected_count, effective_water_depth_cm, effective_urgency_level, append_count)`.
   - `INSERT INTO audit_outbox` (`actionCode = 'DISTRESS_REQUEST_APPENDED'`, zero PII in metadata).
   - Mark `idempotency_records` `COMPLETED` (`response_status = 201`, `response_body_json = DistressAppendResponse`).

---

## 2. Incident Creation, Request Linking, Verification & Relationships (`Correction D`, `DB-08`, `DB-R09`, `DB-R10`)

### 2.1 Household-Preserving Incident Creation & Linking
- **Zero Household Destruction (`Correction D`):** Creating an incident (`POST /api/v1/incidents`), linking a distress request (`POST /api/v1/incidents/{id}/requests`), or unlinking (`DELETE /api/v1/incidents/{id}/requests/{reqId}`) **never deletes, overwrites, or merges** rows in `distress_requests`.
- **Single Active Parent Guarantee:** `uq_incident_requests_active_distress` (`distress_request_id WHERE link_status = 'ACTIVE'`) ensures a household belongs to at most one `ACTIVE` incident at a time. Concurrent link requests attempting to steal an already-active distress request fail cleanly with `409 DISTRESS_ALREADY_LINKED`.
- **Same-Region, Same-Simulation & Creation/Mutation Authorization (`DB-R09`, `DEC-03`, `DEC-05`, Option B):**
  - Creating a simulated incident (`POST /api/v1/incidents` with `isSimulated === true`) enforces `COORDINATOR` role, `CsrfHeader`, domain permission `incidents:manage_region`, dedicated permission **`simulation:create`**, active `user_region_assignments`, and matching `is_simulated = TRUE` on all linked `distressRequestIds` (`isSimulated: true` without `simulation:create` returns `403`).
  - Mutating an existing simulated incident (`PATCH /status`, `POST /verify`, `POST/DELETE /requests`) requires `COORDINATOR` role, `CsrfHeader`, `incidents:manage_region`, regional scope, and strict DB `(incident_id, region_id, is_simulated)` parity; `simulation:read` is NOT universally required for mutations and analytics permissions never substitute. Per `openapi.yaml` (`AUD-FIN-01`), `POST /incidents`, `PATCH /incidents/{incidentId}/status`, and `POST /incidents/{incidentId}/verify` declare a mutually exclusive `oneOf` response (`IncidentSummary` | `IncidentMutationAck`): real (`is_simulated=false`) records and `simulation:read`-authorized simulated calls return full `IncidentSummary`, whereas simulated (`is_simulated=true`) calls lacking `simulation:read` MUST return strictly `IncidentMutationAck` (`{ id, status, version }`, `additionalProperties: false`), never exposing unauthorized `IncidentSummary` read projections.
  - Composite FK `(incident_id, region_id, is_simulated) -> incidents` AND `(distress_request_id, region_id, is_simulated) -> distress_requests` prevent cross-region linking and prevent mixing real (`FALSE`) requests into simulated (`TRUE`) incidents (or vice versa) at the PostgreSQL constraint layer.
- **Unlinking & Re-Linking Edge Case (`Conflict Analysis #7`):**
  - `DELETE /incidents/{incidentId}/requests/{requestId}` never deletes the row; it marks `link_status = 'UNLINKED'`, stamps `unlinked_by`, `unlinked_at = now()`, `unlink_reason` (`>= 5` chars required), resets unclosed `distress_requests.status -> 'UNDER_REVIEW'` if needed, and emits `INCIDENT_REQUEST_UNLINKED`.
  - **Conflict Resolved:** Because `incident_requests` declares `UNIQUE (incident_id, distress_request_id, region_id, is_simulated)`, if a coordinator unlinks request `R` from incident `I` and later re-links `R` back to the *same* incident `I`, a raw `INSERT` would throw SQLSTATE `23505`. Phase 6 specifies: on `POST /incidents/{id}/requests`, if an `'UNLINKED'` row exists for `(incident_id, distress_request_id, region_id, is_simulated)`, reactivate it (`UPDATE ... SET link_status = 'ACTIVE', linked_by = actor, linked_at = now(), unlinked_by = NULL, unlinked_at = NULL, unlink_reason = NULL`) while emitting `INCIDENT_REQUEST_RELINKED` (preserving the prior unlink event permanently in `audit_logs` + `request_status_history`!).
- **Incident `centroid_point` Computation:** Computed deterministically as PostGIS `ST_Centroid(ST_Collect(location_point))` over actively linked requests with non-null `location_point` (remains `NULL` when linked requests only supplied manual `address_text` / `landmark_text`).

### 2.2 Advisory Spatial Clustering (`ST_DWithin`, `OA-08` & `incident_relationships`)
- **Non-Destructive Duplicate Suggestions (`GET /incidents/{incidentId}/duplicate-suggestions`):**
  - Accepts optional query `IncludeSimulatedParam` (`?includeSimulated=true|false`, default `false`) matching `openapi.yaml`.
  - **Enforces `OA-08` before regional checks:** If the target `incident` has `is_simulated = TRUE` and the caller did NOT supply BOTH `includeSimulated=true` AND **`simulation:read`** permission (paired with `incidents:manage_region`), return **`404 NOT_FOUND`** (never `403`, preventing simulated UUID existence or cross-region oracles; analytics permissions never substitute for `simulation:read`). If visible and `incident.region_id` is outside caller's active `user_region_assignments`, return **`403 FORBIDDEN_REGION`**.
  - Queries candidate `incidents` sharing **exact same `region_id` AND `is_simulated`** in non-terminal statuses (`OPEN`, `VERIFIED`, `IN_PROGRESS`), within spatial threshold (`ST_DWithin(centroid_point::geography, target.centroid_point::geography, radiusMeters)`, e.g. `1000m`) and configurable time window, plus canonical `hazard_category` (`FLOOD`, `CYCLONE`, `STORM_SURGE`, `HEAVY_RAIN`, `OTHER`) similarity heuristics (`similarity_score` in `[0.0000, 1.0000]`).
  - Inserts/upserts advisory suggestions into `incident_relationships` under canonical ordered pair `LEAST(incident_id, related_incident_id), GREATEST(incident_id, related_incident_id)` (`CHECK (incident_id <> related_incident_id)` prevents self-pairing, canonical unique index prevents `(A,B)` + `(B,A)` duplication).
  - Coordinator review transitions `suggestion_status` (`PENDING -> CONFIRMED | DISMISSED` with non-null `reviewed_by, reviewed_at`). Confirming a duplicate moves linked requests via audited unlink + link rather than deleting households.

### 2.3 Incident Verification & Status State Machine (`incidents` & `incident_status_history`)
- **Verification (`POST /incidents/{incidentId}/verify`):** Appends an immutable `incident_verifications` row (`verified_by`, `verification_method`, `notes`, `verified_at = now()`). If parent incident is `OPEN`, atomically transitions `status` from `OPEN -> VERIFIED`, increments `version`, writes `incident_status_history`, and emits `INCIDENT_VERIFIED`.
- **Permitted Transitions (`PATCH /incidents/{incidentId}/status`, `version` Optimistic Lock):**
  - `OPEN -> VERIFIED | INVALID | DUPLICATE_CLOSED`
  - `VERIFIED -> IN_PROGRESS | RESOLVED | INVALID | DUPLICATE_CLOSED`
  - `IN_PROGRESS -> RESOLVED | CLOSED | DUPLICATE_CLOSED`
  - `RESOLVED -> CLOSED | IN_PROGRESS` *(reopen resets `resolved_at = NULL` to satisfy `CHECK (resolved_at IS NULL OR status IN ('RESOLVED', 'CLOSED'))`)*
  - Terminal states (`CLOSED`, `INVALID`, `DUPLICATE_CLOSED`) acquire row locks in deterministic deadlock-free order (`incidents` -> `incident_requests` -> `distress_requests ORDER BY id ASC FOR UPDATE`), set `closed_at = now()` (`DB-R02` `CHECK`), prohibit further status mutation (`409`), stamp `retention_anchor_at = incidents.closed_at` solely on actively linked (`link_status = 'ACTIVE'`) terminal requests, and lock active guest tokens to `expires_at = incidents.closed_at + 30 days`.
  - Duplicate-closed (`DUPLICATE_CLOSED`) MUST prohibit leaving orphan `ACTIVE` `incident_requests` if closed without migrating households (coordinator must unlink/move households to master incident or confirm closure).

### 2.4 Batch 05 -> Batch 06 Seam (Priority Engine & Overrides)
- Batch 05 `incidents` populates baseline `suggested_priority_score`, `effective_priority_score`, `priority_band`, and `priority_factors_json` using deterministic baseline factors from linked requests' urgency/vulnerability flags so `NOT NULL` invariants are satisfied cleanly.
- Full multi-factor dispatch scoring, `incident_priority_history`, and coordinator override workflow (`POST /incidents/{incidentId}/priority-review`) execute in **Phase 7 / Batch 06** per `03_DATABASE_DESIGN.md` §4.6 and `09_DEVELOPMENT_ROADMAP.md` §3.
