# 01 — ORBITRA Phase 6 Batch 05 Database Specification

**Project:** ORBITRA — Networked Emergency Response & Action Mobilization  
**Phase:** Phase 6 — Distress Reporting, Guest Tokens, Anonymization & Relative Append  
**Database Target:** PostgreSQL 16 + PostGIS 3.4 (`EPSG:4326`), Batch 05 (`11` Entities)  
**Document Nature:** Design & Planning Specification Only *(Zero executable `.sql` files generated; zero migrations executed)*  
**Aligned Baseline:** `03_DATABASE_DESIGN.md` (§1, §3.4–3.5, §4.1–4.6), `DEC-01`–`DEC-14`, `DB-01`–`DB-14`

---

## 1. Batch 05 Scope, Boundary & Upstream Anchors

Batch 05 introduces the **11 core operational tables** for Citizen/Guest Distress Reporting, Guest Token Credentialing, Non-Destructive Relative Append, and Incident Management & Verification:

1. `request_categories`
2. `distress_requests`
3. `request_access_tokens`
4. `distress_request_updates`
5. `request_status_history`
6. `request_location_history`
7. `incidents`
8. `incident_requests`
9. `incident_relationships`
10. `incident_verifications`
11. `incident_status_history`

### Strict Exclusions & Forward-Dependency Compliance (`DB-F01`, `DB-R03`)
- **Deferred Post-MVP Tables Excluded:** `citizen_profiles` (`DEC-04`) and `request_attachments` (`DEC-02`) are strictly excluded.
- **Phase 7–9 (Batch 06–07) Tables Excluded:** `incident_priority_history`, `resources`, `assignments`, `assignment_household_outcomes`, `field_updates`, `synchronization_records`, and `notifications` belong to Batches 06–07 and are **not** included in Batch 05.
- **Resolved Cross-Batch Anchors (Batches 01–04):** Batch 05 depends solely on:
  - Batch 01: `regions(id)`, `districts(id, region_id)`, `localities(id, district_id, region_id)`, `audit_outbox` (for transactional audit triggers/application writes), `idempotency_records`.
  - Batch 02: `users(id)`, `system_configurations` (`PII_RETENTION_DAYS`, `UNLINKED_ABANDONED_DAYS`, `IDEMPOTENCY_TTL_HOURS`). *(Note: DB `(id, is_simulated)` and `(id, region_id, is_simulated)` foreign-key parity operates strictly at the PostgreSQL layer independently of the `36`-permission RBAC model — neither `simulation:read` nor `simulation:create` ever allows cross-mode real/simulated linking or mutation.)*
- **Composite Parent Uniqueness Prepared for Batch 06:** `incidents` declares `UNIQUE (id, is_simulated)` and `UNIQUE (id, region_id, is_simulated)`; `incident_requests` declares `UNIQUE (incident_id, distress_request_id, region_id, is_simulated)` (`DB-R09`) so Batch 06 (`assignments`, `assignment_household_outcomes`, `incident_priority_history`) binds cleanly without retroactively altering Batch 05 PK/UKs.

---

## 2. Batch 05 Enum Types

| Enum Name | Values | Usage |
|---|---|---|
| `distress_request_status` | `'RECEIVED'`, `'UNDER_REVIEW'`, `'ASSIGNED'`, `'IN_PROGRESS'`, `'COMPLETED'`, `'CLOSED'`, `'DUPLICATE_CLOSED'` | `distress_requests.status` |
| `distress_urgency_level` | `'LOW'`, `'MODERATE'`, `'HIGH'`, `'CRITICAL'` | `distress_requests.urgency_level`, `effective_urgency_level`, `distress_request_updates.*` |
| `distress_update_actor_type` | `'GUEST_TOKEN'`, `'COORDINATOR'`, `'SYSTEM_WORKER'` | `distress_request_updates.actor_type` |
| `distress_history_actor_type` | `'CITIZEN_PUBLIC'`, `'GUEST_TOKEN'`, `'STAFF_USER'`, `'SYSTEM_WORKER'` | `request_status_history.actor_type`, `request_location_history.actor_type` |
| `incident_status` | `'OPEN'`, `'VERIFIED'`, `'IN_PROGRESS'`, `'RESOLVED'`, `'CLOSED'`, `'INVALID'`, `'DUPLICATE_CLOSED'` | `incidents.status` |
| `priority_band` | `'P1_CRITICAL'`, `'P2_HIGH'`, `'P3_MEDIUM'`, `'P4_LOW'` | `incidents.priority_band` |
| `incident_request_link_status` | `'ACTIVE'`, `'UNLINKED'` | `incident_requests.link_status` |
| `incident_relationship_type` | `'POTENTIAL_DUPLICATE'`, `'RELATED_CLUSTER'` | `incident_relationships.relationship_type` |
| `suggestion_review_status` | `'PENDING'`, `'CONFIRMED'`, `'DISMISSED'` | `incident_relationships.suggestion_status` |
| `incident_history_actor_type` | `'STAFF_USER'`, `'SYSTEM_WORKER'` | `incident_status_history.actor_type` |

---

## 3. Complete Entity Specifications (`1`–`11`)

### 3.1 `request_categories`
- **Purpose:** Canonical taxonomy classifying distress needs (`DEC-02` structured intake) with multilingual labels and baseline urgency weights.
- **Columns & Types:**
  - `code VARCHAR(40) PRIMARY KEY`
  - `name_translations JSONB NOT NULL`
  - `default_urgency_weight INT NOT NULL CHECK (default_urgency_weight >= 0)`
  - `is_active BOOLEAN NOT NULL DEFAULT TRUE`
  - `sort_order INT NOT NULL CHECK (sort_order >= 0)`
- **Constraints & Indexes:** Primary key index on `code`; partial/active sort index `(is_active, sort_order)`.
- **Relationships:** Referenced by `distress_requests.category_code` (`ON DELETE RESTRICT`).
- **Simulation & Anonymization:** Reference catalog (`is_simulated` not applicable). Never deleted or anonymized by PII retention.
- **Seed Specification (`8` Blueprint Categories, Zero PII):** `EVACUATION`, `MEDICAL`, `DRINKING_WATER`, `FOOD_SUPPLIES`, `INFANT_CARE`, `ELDERLY_ASSISTANCE`, `MOBILITY_ASSISTANCE`, `OTHER` — each seeded idempotently with all 6 language labels (`ta`, `en`, `hi`, `te`, `ml`, `kn`) matching `OpenAPI` enum (`openapi.yaml` line 578).
- **Audit:** Administrative modifications (post-Phase 9) emit `REQUEST_CATEGORY_UPDATED` to `audit_outbox`.

---

### 3.2 `distress_requests`
- **Purpose:** Immutable-submission anchor for Citizen/Guest and Coordinator-simulated distress calls, preserving original intake values separately from `effective_*` Relative Append projections (`DEC-02`, `DEC-04`, `DEC-09`, `DB-01`, `DB-12`).
- **Columns & Types:**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `reference_code VARCHAR(24) NOT NULL` *(non-sequential CSPRNG Crockford-Base32 external tracking ID)*
  - `client_submission_id UUID NOT NULL` *(client-generated UUIDv4)*
  - `submitted_by_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT`
  - `region_id UUID NOT NULL REFERENCES regions(id) ON DELETE RESTRICT`
  - `district_id UUID NOT NULL`
  - `locality_id UUID NULL`
  - `is_simulated BOOLEAN NOT NULL DEFAULT FALSE`
  - `category_code VARCHAR(40) NOT NULL REFERENCES request_categories(code) ON DELETE RESTRICT`
  - `status distress_request_status NOT NULL DEFAULT 'RECEIVED'`
  - `affected_count INT NOT NULL CHECK (affected_count >= 1 AND affected_count <= 500)` *(immutable initial submission)*
  - `effective_affected_count INT NOT NULL CHECK (effective_affected_count >= 1 AND effective_affected_count <= 5000)` *(upper bound accommodates cumulative appends while guarding integer abuse; single append capped at +50)*
  - `water_depth_cm INT NULL CHECK (water_depth_cm >= 0 AND water_depth_cm <= 2000)`
  - `effective_water_depth_cm INT NULL CHECK (effective_water_depth_cm >= 0 AND effective_water_depth_cm <= 2000)`
  - `has_medical_need BOOLEAN NOT NULL DEFAULT FALSE`
  - `has_infant BOOLEAN NOT NULL DEFAULT FALSE`
  - `has_elderly BOOLEAN NOT NULL DEFAULT FALSE`
  - `has_mobility_need BOOLEAN NOT NULL DEFAULT FALSE`
  - `urgency_level distress_urgency_level NOT NULL` *(immutable initial submission)*
  - `effective_urgency_level distress_urgency_level NOT NULL`
  - `append_count INT NOT NULL DEFAULT 0 CHECK (append_count >= 0)`
  - `address_text TEXT NULL` *(nullable per `DB-01` for retention scrub)*
  - `landmark_text VARCHAR(255) NULL`
  - `location_point GEOMETRY(Point, 4326) NULL`
  - `gps_accuracy_m REAL NULL CHECK (gps_accuracy_m >= 0)`
  - `contact_phone VARCHAR(20) NULL`
  - `contact_name VARCHAR(120) NULL`
  - `notes TEXT NULL`
  - `suggested_priority_score INT NOT NULL CHECK (suggested_priority_score >= 0 AND suggested_priority_score <= 100)`
  - `closed_at TIMESTAMPTZ NULL` *(NO `now()` default)*
  - `retention_anchor_at TIMESTAMPTZ NULL` *(NO `now()` default)*
  - `anonymized_at TIMESTAMPTZ NULL` *(NO `now()` default)*
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
  - `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- **Foreign Keys & Uniqueness:**
  - `UNIQUE (reference_code)`
  - `UNIQUE (client_submission_id)` *(blocks duplicate intake even after `48h` `idempotency_records` TTL expiry)*
  - `UNIQUE (id, is_simulated)` and `UNIQUE (id, region_id, is_simulated)` (`DB-02`, `DB-06`)
  - Composite Geography FKs (`DB-06`):
    - `FOREIGN KEY (district_id, region_id) REFERENCES districts(id, region_id) ON DELETE RESTRICT`
    - `FOREIGN KEY (locality_id, district_id, region_id) REFERENCES localities(id, district_id, region_id) MATCH SIMPLE ON DELETE RESTRICT`
- **Check Constraints:**
  - **`chk_distress_usable_location_and_anonymization` (`DB-01`, `DB-F02`, `API-F05`):**
    ```sql
    CHECK (
      (anonymized_at IS NULL AND num_nonnulls(address_text, landmark_text, location_point) >= 1)
      OR (
        anonymized_at IS NOT NULL
        AND address_text IS NULL
        AND landmark_text IS NULL
        AND contact_phone IS NULL
        AND contact_name IS NULL
        AND notes IS NULL
        AND location_point IS NULL
        AND gps_accuracy_m IS NULL
      )
    )
    ```
  - **`chk_distress_closed_timestamp`:** `CHECK ((status IN ('CLOSED','DUPLICATE_CLOSED') AND closed_at IS NOT NULL) OR (status IN ('RECEIVED','UNDER_REVIEW','ASSIGNED','IN_PROGRESS') AND closed_at IS NULL) OR (status = 'COMPLETED'))` *(aligns with `03_DATABASE_DESIGN.md` §3.4 & §4.1: active-incident-linked requests marked `'COMPLETED'` during field execution hold `closed_at = NULL` until incident closure, whereas unlinked terminal `'COMPLETED'` / `'CLOSED'` / `'DUPLICATE_CLOSED'` requests stamp `closed_at = now()`)*.
- **Indexes:**
  - `GIST (location_point)` (`idx_distress_requests_location_gist`)
  - B-tree `(region_id, status, is_simulated, created_at DESC)` (`idx_distress_region_status_sim_created`)
  - Partial B-tree `(retention_anchor_at) WHERE anonymized_at IS NULL AND retention_anchor_at IS NOT NULL` (`idx_distress_retention_pending`)
- **Audit & Deletion:** Intake emits `DISTRESS_REQUEST_SUBMITTED` (or `DISTRESS_SIMULATED_CREATED`) to `audit_outbox`. Never hard-deleted in normal operations; anonymized in place (`anonymized_at` stamped). Hard delete occurs solely inside `POST /admin/simulated-data/purge` `WHERE is_simulated = TRUE` in reverse child-to-parent order.

---

### 3.3 `request_access_tokens`
- **Purpose:** Stores solely `HMAC-SHA256` digests of single-issue 192-bit guest tracking secrets, tracking rotation chains (`replaces_token_id`), lockout counters, and revocations (`DB-R06`, `DB-R13`, `DEC-04`).
- **Columns & Types:**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `distress_request_id UUID NOT NULL`
  - `is_simulated BOOLEAN NOT NULL`
  - `token_hash CHAR(64) NOT NULL` *(lowercase hex `HMAC-SHA256`)*
  - `replaces_token_id UUID NULL`
  - `expires_at TIMESTAMPTZ NOT NULL` *(must be computed explicitly; NO `now()` default)*
  - `revoked_at TIMESTAMPTZ NULL` *(NO `now()` default)*
  - `failed_attempts INT NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0)`
  - `locked_until TIMESTAMPTZ NULL` *(NO `now()` default)*
  - `last_used_at TIMESTAMPTZ NULL` *(NO `now()` default)*
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- **Foreign Keys & Uniqueness:**
  - `UNIQUE (token_hash)`
  - `UNIQUE (id, distress_request_id, is_simulated)` (`DB-R06`)
  - `FOREIGN KEY (distress_request_id, is_simulated) REFERENCES distress_requests(id, is_simulated) ON DELETE RESTRICT`
  - **Blocker 1 (`MATCH SIMPLE`):** `FOREIGN KEY (replaces_token_id, distress_request_id, is_simulated) REFERENCES request_access_tokens(id, distress_request_id, is_simulated) MATCH SIMPLE ON DELETE RESTRICT`
- **Check Constraints:**
  - `CHECK (replaces_token_id IS NULL OR replaces_token_id <> id)`
  - `CHECK (expires_at > created_at)`
  - Partial unique active token invariant (recommended): `CREATE UNIQUE INDEX uq_request_access_tokens_active ON request_access_tokens (distress_request_id) WHERE revoked_at IS NULL;` *(ensures at most one active unrevoked token per distress request during reissue!)*.
- **Indexes:** `(token_hash)` via `UNIQUE`, `(distress_request_id, created_at DESC)`.
- **Retention & Non-Deletion Rule (`Blocker 2`):** Token rows hold zero PII (`token_hash` only) and are **never hard-deleted** upon expiry, revocation, or 90-day PII anonymization, preserving `ON DELETE RESTRICT` integrity for `distress_request_updates`, `request_status_history`, `request_location_history`, and future Batch 07 `synchronization_records`. Hard deletion applies strictly to `is_simulated = TRUE` purge.
- **Audit:** Token issuance, verification failure lockouts, and coordinator revocations/reissuances emit `GUEST_TOKEN_ISSUED`, `GUEST_TOKEN_LOCKED`, and `GUEST_TOKEN_REVOKED_REISSUED` with `actor_token_id` / `tokenId` (never raw secrets).

---

### 3.4 `distress_request_updates`
- **Purpose:** Append-only ledger of Relative Append updates preserving original `distress_requests` columns while recording delta snapshots (`DEC-09`, `DB-12`, `DB-R06`, `DB-R12`).
- **Columns & Types:**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `distress_request_id UUID NOT NULL`
  - `is_simulated BOOLEAN NOT NULL`
  - `client_update_id UUID NOT NULL`
  - `sequence_no INT NOT NULL CHECK (sequence_no >= 1)`
  - `actor_type distress_update_actor_type NOT NULL`
  - `actor_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT`
  - `actor_token_id UUID NULL`
  - `update_note TEXT NULL`
  - `previous_effective_count INT NOT NULL CHECK (previous_effective_count >= 1)`
  - `affected_count_delta INT NOT NULL DEFAULT 0 CHECK (affected_count_delta >= -50 AND affected_count_delta <= 50)`
  - `resulting_effective_count INT NOT NULL CHECK (resulting_effective_count >= 1)`
  - `previous_water_depth_cm INT NULL CHECK (previous_water_depth_cm >= 0 AND previous_water_depth_cm <= 2000)`
  - `updated_water_depth_cm INT NULL CHECK (updated_water_depth_cm >= 0 AND updated_water_depth_cm <= 2000)`
  - `previous_urgency distress_urgency_level NULL`
  - `updated_urgency distress_urgency_level NULL`
  - `anonymized_at TIMESTAMPTZ NULL` *(NO `now()` default)*
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- **Foreign Keys & Uniqueness:**
  - `UNIQUE (client_update_id)`
  - `UNIQUE (distress_request_id, sequence_no)`
  - `FOREIGN KEY (distress_request_id, is_simulated) REFERENCES distress_requests(id, is_simulated) ON DELETE RESTRICT`
  - `FOREIGN KEY (actor_token_id, distress_request_id, is_simulated) REFERENCES request_access_tokens(id, distress_request_id, is_simulated) MATCH SIMPLE ON DELETE RESTRICT`
- **Check Constraints:**
  - `CHECK (resulting_effective_count = previous_effective_count + affected_count_delta)` (`DB-12`)
  - Actor Attribution (`DB-R12` + `Blocker 1`):
    ```sql
    CHECK (
      (actor_type = 'GUEST_TOKEN' AND actor_token_id IS NOT NULL AND actor_user_id IS NULL)
      OR (actor_type = 'COORDINATOR' AND actor_user_id IS NOT NULL AND actor_token_id IS NULL)
      OR (actor_type = 'SYSTEM_WORKER' AND actor_user_id IS NULL AND actor_token_id IS NULL)
    )
    ```
  - Anonymization Check: `CHECK (anonymized_at IS NULL OR update_note IS NULL)`
- **Indexes:** `(distress_request_id, sequence_no ASC)` (via `UNIQUE`), partial index `(distress_request_id) WHERE anonymized_at IS NULL`.
- **Audit & Anonymization:** Emits `DISTRESS_REQUEST_APPENDED` (`actor_type = 'GUEST_TOKEN'` for guest, `actor_type = 'STAFF_USER'` for coordinator). Retention scrub sets `update_note = NULL, anonymized_at = now()` while keeping counts, deltas, timestamps, and actor attribution intact.

---

### 3.5 `request_status_history`
- **Purpose:** Append-only status transition timeline for each `distress_requests` row using strict non-PII `reason_code` identifiers.
- **Columns & Types:**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `distress_request_id UUID NOT NULL`
  - `is_simulated BOOLEAN NOT NULL`
  - `from_status VARCHAR(30) NULL`
  - `to_status VARCHAR(30) NOT NULL`
  - `actor_type distress_history_actor_type NOT NULL`
  - `actor_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT`
  - `actor_token_id UUID NULL`
  - `reason_code VARCHAR(60) NULL` *(strict code only — zero free-text PII)*
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- **Foreign Keys & Constraints:**
  - `FOREIGN KEY (distress_request_id, is_simulated) REFERENCES distress_requests(id, is_simulated) ON DELETE RESTRICT`
  - `FOREIGN KEY (actor_token_id, distress_request_id, is_simulated) REFERENCES request_access_tokens(id, distress_request_id, is_simulated) MATCH SIMPLE ON DELETE RESTRICT`
  - Actor Attribution (`DB-F04`/`DB-F07`):
    ```sql
    CHECK (
      (actor_type IN ('CITIZEN_PUBLIC', 'SYSTEM_WORKER') AND actor_user_id IS NULL AND actor_token_id IS NULL)
      OR (actor_type = 'GUEST_TOKEN' AND actor_token_id IS NOT NULL AND actor_user_id IS NULL)
      OR (actor_type = 'STAFF_USER' AND actor_user_id IS NOT NULL AND actor_token_id IS NULL)
    )
    ```
- **Indexes:** `(distress_request_id, created_at ASC)`.
- **Audit & Anonymization:** Append-only (`REVOKE UPDATE, DELETE` at DB runtime role). Contains zero raw PII and is never scrubbed during 90-day anonymization.

---

### 3.6 `request_location_history`
- **Purpose:** Tracks changes to distress GPS coordinates (`location_point`) with actor attribution, supporting exact coordinate anonymization (`DEC-12`, `DB-01`).
- **Columns & Types:**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `distress_request_id UUID NOT NULL`
  - `is_simulated BOOLEAN NOT NULL`
  - `previous_point GEOMETRY(Point, 4326) NULL`
  - `new_point GEOMETRY(Point, 4326) NULL`
  - `actor_type distress_history_actor_type NOT NULL`
  - `actor_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT`
  - `actor_token_id UUID NULL`
  - `anonymized_at TIMESTAMPTZ NULL` *(NO `now()` default)*
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- **Foreign Keys & Constraints:**
  - `FOREIGN KEY (distress_request_id, is_simulated) REFERENCES distress_requests(id, is_simulated) ON DELETE RESTRICT`
  - `FOREIGN KEY (actor_token_id, distress_request_id, is_simulated) REFERENCES request_access_tokens(id, distress_request_id, is_simulated) MATCH SIMPLE ON DELETE RESTRICT`
  - Same `actor_type` / `actor_user_id` / `actor_token_id` `CHECK` as `request_status_history`.
  - `CHECK (anonymized_at IS NULL OR (previous_point IS NULL AND new_point IS NULL))`
  - `CHECK (anonymized_at IS NOT NULL OR num_nonnulls(previous_point, new_point) >= 1)` *(ensures non-empty spatial record pre-anonymization)*.
- **Indexes:** `(distress_request_id, created_at ASC)`, partial index `(distress_request_id) WHERE anonymized_at IS NULL`.
- **Anonymization:** Retention scrub sets `previous_point = NULL`, `new_point = NULL`, `anonymized_at = now()`.

---

### 3.7 `incidents`
- **Purpose:** Operational grouping entity aggregating one or more regional `distress_requests` for verification, triage, prioritization (Phase 7), and dispatch (Phase 7) without erasing household records (`Correction D`, `DB-R02`, `DB-R09`).
- **Columns & Types:**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `incident_code VARCHAR(24) NOT NULL`
  - `region_id UUID NOT NULL REFERENCES regions(id) ON DELETE RESTRICT`
  - `district_id UUID NOT NULL`
  - `is_simulated BOOLEAN NOT NULL DEFAULT FALSE`
  - `title VARCHAR(200) NOT NULL`
  - `hazard_category VARCHAR(40) NOT NULL` *(constrained by `chk_incidents_hazard_category` to the canonical approved vocabulary in §4)*
  - `status incident_status NOT NULL DEFAULT 'OPEN'`
  - `centroid_point GEOMETRY(Point, 4326) NULL`
  - `suggested_priority_score INT NOT NULL CHECK (suggested_priority_score >= 0 AND suggested_priority_score <= 100)`
  - `effective_priority_score INT NOT NULL CHECK (effective_priority_score >= 0 AND effective_priority_score <= 100)`
  - `priority_band priority_band NOT NULL`
  - `priority_factors_json JSONB NOT NULL DEFAULT '{}'::jsonb`
  - `version INT NOT NULL DEFAULT 1 CHECK (version >= 1)`
  - `created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT`
  - `resolved_at TIMESTAMPTZ NULL` *(NO `now()` default)*
  - `closed_at TIMESTAMPTZ NULL` *(NO `now()` default)*
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
  - `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- **Foreign Keys & Uniqueness:**
  - `UNIQUE (incident_code)`
  - `UNIQUE (id, is_simulated)` and `UNIQUE (id, region_id, is_simulated)` (`DB-R09`, `DB-R10`)
  - `FOREIGN KEY (district_id, region_id) REFERENCES districts(id, region_id) ON DELETE RESTRICT`
- **Check Constraints:**
  - `chk_incidents_hazard_category`: `CHECK (hazard_category IN ('FLOOD', 'CYCLONE', 'STORM_SURGE', 'HEAVY_RAIN', 'OTHER'))` *(strictly enforces the canonical approved project vocabulary from `03_DATABASE_DESIGN.md` §3.3 / `alert_hazard_category`; undefined values fail at DB constraint layer with SQLSTATE `23514`)*
  - `CHECK ((status IN ('CLOSED', 'INVALID', 'DUPLICATE_CLOSED') AND closed_at IS NOT NULL) OR (status NOT IN ('CLOSED', 'INVALID', 'DUPLICATE_CLOSED') AND closed_at IS NULL))` (`DB-R02`)
  - `CHECK (resolved_at IS NULL OR status IN ('RESOLVED', 'CLOSED'))` *(lifecycle alignment)*
- **Indexes:**
  - `GIST (centroid_point)` (`idx_incidents_centroid_gist`)
  - `(region_id, status, priority_band, is_simulated)` (`idx_incidents_region_status_priority_sim`)
- **Audit & Retention:** Create/status mutations emit `INCIDENT_CREATED`, `INCIDENT_STATUS_CHANGED` to `audit_outbox`. When `closed_at` is stamped (`CLOSED` / `INVALID` / `DUPLICATE_CLOSED`), linked active `distress_requests.retention_anchor_at` is populated (`03_DATABASE_DESIGN.md` §4.1). Incidents themselves contain zero direct citizen PII (`title` is coordinator operational title).

---

### 3.8 `incident_requests`
- **Purpose:** Household-preserving associative link between `incidents` and `distress_requests` enforcing identical `region_id` and `is_simulated` modes (`Correction D`, `DB-R09`).
- **Columns & Types:**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `incident_id UUID NOT NULL`
  - `distress_request_id UUID NOT NULL`
  - `region_id UUID NOT NULL`
  - `is_simulated BOOLEAN NOT NULL`
  - `link_status incident_request_link_status NOT NULL DEFAULT 'ACTIVE'`
  - `linked_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT`
  - `linked_at TIMESTAMPTZ NOT NULL DEFAULT now()`
  - `unlinked_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT`
  - `unlinked_at TIMESTAMPTZ NULL` *(NO `now()` default)*
  - `unlink_reason TEXT NULL`
- **Foreign Keys & Uniqueness:**
  - `UNIQUE (incident_id, distress_request_id, region_id, is_simulated)` (`DB-R09`)
  - `FOREIGN KEY (incident_id, region_id, is_simulated) REFERENCES incidents(id, region_id, is_simulated) ON DELETE RESTRICT`
  - `FOREIGN KEY (distress_request_id, region_id, is_simulated) REFERENCES distress_requests(id, region_id, is_simulated) ON DELETE RESTRICT`
  - **Active Single-Incident Constraint:** `CREATE UNIQUE INDEX uq_incident_requests_active_distress ON incident_requests (distress_request_id) WHERE link_status = 'ACTIVE';`
- **Check Constraints (`DB-Add` Req #4):**
  - ```sql
    CHECK (
      (link_status = 'ACTIVE' AND unlinked_by IS NULL AND unlinked_at IS NULL AND unlink_reason IS NULL)
      OR (link_status = 'UNLINKED' AND unlinked_by IS NOT NULL AND unlinked_at IS NOT NULL AND unlink_reason IS NOT NULL AND length(trim(unlink_reason)) >= 5)
    )
    ```
- **Indexes:** `(incident_id, link_status)`, partial unique `(distress_request_id) WHERE link_status = 'ACTIVE'`.
- **Audit & Deletion:** `ON DELETE RESTRICT` prevents household or incident destruction. Linking/unlinking emits `INCIDENT_REQUEST_LINKED` / `INCIDENT_REQUEST_UNLINKED` (preserving household record in `distress_requests`). *(See Doc 04 §2.2 for re-link conflict resolution semantics on `UNIQUE (incident_id, distress_request_id, region_id, is_simulated)`.)*

---

### 3.9 `incident_relationships`
- **Purpose:** Advisory spatial/semantic duplicate & related-cluster suggestions within the same region & simulation mode (`DB-08`, `DB-R10`, `Correction D`).
- **Columns & Types:**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `incident_id UUID NOT NULL`
  - `related_incident_id UUID NOT NULL`
  - `region_id UUID NOT NULL`
  - `is_simulated BOOLEAN NOT NULL`
  - `relationship_type incident_relationship_type NOT NULL`
  - `similarity_score NUMERIC(5, 4) NOT NULL CHECK (similarity_score >= 0.0000 AND similarity_score <= 1.0000)`
  - `suggestion_status suggestion_review_status NOT NULL DEFAULT 'PENDING'`
  - `reviewed_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT`
  - `reviewed_at TIMESTAMPTZ NULL` *(NO `now()` default)*
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- **Foreign Keys & Constraints (`DB-08`, `DB-R10`):**
  - `FOREIGN KEY (incident_id, region_id, is_simulated) REFERENCES incidents(id, region_id, is_simulated) ON DELETE RESTRICT`
  - `FOREIGN KEY (related_incident_id, region_id, is_simulated) REFERENCES incidents(id, region_id, is_simulated) ON DELETE RESTRICT`
  - `CHECK (incident_id <> related_incident_id)`
  - `CHECK ((suggestion_status = 'PENDING' AND reviewed_by IS NULL AND reviewed_at IS NULL) OR (suggestion_status IN ('CONFIRMED', 'DISMISSED') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))`
  - **Symmetry Deduplication:** `CREATE UNIQUE INDEX uq_incident_relationships_canonical_pair ON incident_relationships (LEAST(incident_id, related_incident_id), GREATEST(incident_id, related_incident_id), relationship_type);`
- **Indexes:** `(incident_id, suggestion_status)`, `(related_incident_id, suggestion_status)`.

---

### 3.10 `incident_verifications`
- **Purpose:** Append-only record of coordinator verification methods & verification evidence for an incident.
- **Columns & Types:**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `incident_id UUID NOT NULL`
  - `is_simulated BOOLEAN NOT NULL`
  - `verified_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT`
  - `verification_method VARCHAR(60) NOT NULL`
  - `notes TEXT NULL`
  - `verified_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- **Foreign Keys & Indexes:**
  - `FOREIGN KEY (incident_id, is_simulated) REFERENCES incidents(id, is_simulated) ON DELETE RESTRICT`
  - Index `(incident_id, verified_at DESC)`.
- **Audit:** Verification insert runs in the same TX as `incidents.status` transition (when transitioning `OPEN -> VERIFIED` or recording supplemental verification) and emits `INCIDENT_VERIFIED` to `audit_outbox`. Zero direct citizen PII permitted in operational verification notes.

---

### 3.11 `incident_status_history`
- **Purpose:** Append-only lifecycle audit log for `incidents.status` transitions (`DB-R12`, `DB-F07`).
- **Columns & Types:**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `incident_id UUID NOT NULL`
  - `is_simulated BOOLEAN NOT NULL`
  - `from_status VARCHAR(30) NULL`
  - `to_status VARCHAR(30) NOT NULL`
  - `actor_type incident_history_actor_type NOT NULL`
  - `actor_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT`
  - `reason_code VARCHAR(60) NULL` *(strict non-PII reason code)*
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- **Foreign Keys & Constraints:**
  - `FOREIGN KEY (incident_id, is_simulated) REFERENCES incidents(id, is_simulated) ON DELETE RESTRICT`
  - `CHECK ((actor_type = 'STAFF_USER' AND actor_user_id IS NOT NULL) OR (actor_type = 'SYSTEM_WORKER' AND actor_user_id IS NULL))`
- **Indexes:** `(incident_id, created_at ASC)`.
- **Retention & Security:** Append-only (`REVOKE UPDATE, DELETE` at DB runtime role). Retained alongside `audit_logs` unless purged via explicit `is_simulated = TRUE` cleanup.

---

## 4. Canonical Hazard Category Vocabulary & Governance (`incidents.hazard_category`)

- **Authoritative Approved Vocabulary:** ORBITRA defines the canonical hazard-category enumeration in `docs/phase-1/03_DATABASE_DESIGN.md` §3.3 (`alerts.hazard_category`), `docs/phase-1/openapi.yaml` (`AlertCreateRequest.hazardCategory`), `backend/src/db/migrations/0004_batch04_alerts_and_localization.up.sql` (`alert_hazard_category`), and `packages/shared/src/contracts/phase5.ts` (`ALERT_HAZARD_CATEGORIES`) as strictly these **5 values**:
  - `'FLOOD'`
  - `'CYCLONE'`
  - `'STORM_SURGE'`
  - `'HEAVY_RAIN'`
  - `'OTHER'`
- **Batch 05 & API Rejection Enforcement:** Preserving `03_DATABASE_DESIGN.md` §3.5 physical column type `incidents.hazard_category VARCHAR(40) NOT NULL`, Batch 05 enforces `chk_incidents_hazard_category` (`CHECK (hazard_category IN ('FLOOD', 'CYCLONE', 'STORM_SURGE', 'HEAVY_RAIN', 'OTHER'))`), while `openapi.yaml` (`IncidentCreateRequest` & `IncidentSummary`) and Phase 6 Zod validation enforce the identical 5-value enum so any undefined value is rejected (`422 VALIDATION_ERROR` at API boundary, `23514` at PostgreSQL boundary).
- **Non-Confusion & Expansion Rule:** `request_categories.code` (`EVACUATION`, `MEDICAL`, `DRINKING_WATER`, `FOOD_SUPPLIES`, `INFANT_CARE`, `ELDERLY_ASSISTANCE`, `MOBILITY_ASSISTANCE`, `OTHER`) classifies household distress needs (`distress_requests.category_code`) and MUST NOT be conflated with `incidents.hazard_category`. No unapproved/invented hazard categories are permitted in MVP schemas or seeds; adding any new hazard category requires an explicit Project Owner architectural change approval plus synchronized updates across `@orbitra/shared`, `openapi.yaml`, and a dedicated SQL migration.
