# 02 — ORBITRA Phase 6 Batch 05 Migration & Rollback Plan

**Project:** ORBITRA — Networked Emergency Response & Action Mobilization  
**Phase:** Phase 6 — Specification & Migration Planning Only  
**Migration Slot Reserved:** `0005_batch05_distress_and_incidents` *(NOT created as executable `.sql`; NOT executed)*  
**Depends On:** `0001_batch01_core_geography_and_infrastructure`, `0002_batch02_identity_rbac_and_config`, `0003_batch03_preparedness_and_shelters`, `0004_batch04_alerts_and_localization`

---

## 1. Pre-Flight Preconditions Before Batch 05 Implementation Authorization

1. **Upstream Schema Gate:** `0001` through `0004` must be applied and verified in live **PostgreSQL 16 + PostGIS 3.4** (`pgcrypto` and `postgis` extensions active). **Current Status: `PASS`** — isolated `PostgreSQL 16.4` + `PostGIS 3.4.3` provisioned on `127.0.0.1:5433` with `0001`–`0004`, seeds, triggers, spatial queries, and `0004 -> 0001` rollback verified (`docs/database/POSTGRESQL_POSTGIS_RUNTIME_VERIFICATION_REPORT.md`); `0005` SQL remains NOT created and NOT executed pending Phase 6 implementation authorization.
2. **Idempotency & Audit Prerequisite (`RDM-02`, `DB-10`, `Blocker 3`):** `audit_outbox`, `audit_logs`, and `idempotency_records` (with `UNIQUE (idempotency_key, endpoint_key, actor_scope)` and mutually exclusive `response_body_json` / `sealed_response_ciphertext` `CHECK`) from Batch 01 must already exist.
3. **Config & RBAC Catalogue Prerequisite:** `system_configurations` rows `PII_RETENTION_DAYS`, `UNLINKED_ABANDONED_DAYS`, and `IDEMPOTENCY_TTL_HOURS` from Batch 02 must be seeded; and before enabling Phase 6 runtime routes under authorized implementation, `@orbitra/shared` `PERMISSION_CODES` / `DEFAULT_ROLE_PERMISSIONS` and Batch 02 `seedRbacAndPlatformConfig` (`0002` permissions/role_permissions seeder) must be updated from `34` to `36` permissions (`simulation:read`, `simulation:create`) matching `04_RBAC_PERMISSION_MATRIX.md` §4–§5.
4. **Zero Batch 06+ Spillover:** Batch 05 must NOT create `incident_priority_history`, `resources`, `assignments`, `synchronization_records`, `notifications`, `citizen_profiles`, or `request_attachments`.

---

## 2. Deterministic Forward Migration Dependency Order (`0` Forward FKs)

Within `0005_batch05_distress_and_incidents.up.sql` (when authorized in implementation), DDL statements MUST execute in exact topological order:

| Step | Object Class | Objects Created | Upstream Dependencies Satisfied |
|---:|---|---|---|
| 1 | Enums (`10` types) | `distress_request_status`, `distress_urgency_level`, `distress_update_actor_type`, `distress_history_actor_type`, `incident_status`, `priority_band`, `incident_request_link_status`, `incident_relationship_type`, `suggestion_review_status`, `incident_history_actor_type` | None |
| 2 | Catalog Table | `request_categories` + `(is_active, sort_order)` index | None |
| 3 | Core Household Table | `distress_requests` + `UNIQUE(reference_code)`, `UNIQUE(client_submission_id)`, `UNIQUE(id, is_simulated)`, `UNIQUE(id, region_id, is_simulated)`, `GIST(location_point)`, B-tree & partial retention indexes | `users`, `regions`, `districts(id, region_id)`, `localities(id, district_id, region_id)`, `request_categories(code)` |
| 4 | Guest Auth Table | `request_access_tokens` + `UNIQUE(token_hash)`, `UNIQUE(id, distress_request_id, is_simulated)`, self-FK `(replaces_token_id, distress_request_id, is_simulated)` `MATCH SIMPLE`, partial unique active token index | `distress_requests(id, is_simulated)` |
| 5 | Distress Children (`3` tables) | `distress_request_updates`, `request_status_history`, `request_location_history` + append-only indexes (`REVOKE UPDATE, DELETE` on `request_status_history` for app runtime role where applicable) | `distress_requests(id, is_simulated)`, `request_access_tokens(id, distress_request_id, is_simulated)`, `users(id)` |
| 6 | Core Incident Table | `incidents` + `UNIQUE(incident_code)`, `UNIQUE(id, is_simulated)`, `UNIQUE(id, region_id, is_simulated)`, `GIST(centroid_point)`, regional priority index | `regions(id)`, `districts(id, region_id)`, `users(id)` |
| 7 | Incident Children (`4` tables) | `incident_requests` (+ `uq_incident_requests_active_distress`), `incident_relationships` (+ canonical `LEAST`/`GREATEST` unique index), `incident_verifications`, `incident_status_history` | `incidents(id, region_id, is_simulated)`, `distress_requests(id, region_id, is_simulated)`, `users(id)` |

### Append-Only Role Hardening Note
- Mirroring `audit_logs` in Batch 01, if the PostgreSQL runtime application role (`orbitra_app`) is separated from migration owner role, grant strictly `SELECT, INSERT` (without `UPDATE, DELETE`) on `request_status_history` and `incident_status_history`, and restrict `UPDATE` on `distress_request_updates` and `request_location_history` solely to retention-scrubbing procedures/columns (`update_note`, `previous_point`, `new_point`, `anonymized_at`). *(Simulated purge runs only via elevated admin-purge path in reverse FK order.)*

---

## 3. Idempotent Reference Seed Plan (`Zero Citizen PII`)

When migration implementation runs:
1. Seed **`request_categories`** (`8` Blueprint categories: `EVACUATION`, `MEDICAL`, `DRINKING_WATER`, `FOOD_SUPPLIES`, `INFANT_CARE`, `ELDERLY_ASSISTANCE`, `MOBILITY_ASSISTANCE`, `OTHER`) via `INSERT ... ON CONFLICT (code) DO UPDATE SET name_translations = EXCLUDED.name_translations, default_urgency_weight = EXCLUDED.default_urgency_weight, sort_order = EXCLUDED.sort_order`.
2. **Prohibit** seeding any real citizen `distress_requests` (`is_simulated = FALSE`) or real `contact_phone`/`contact_name` values. Any optional dev smoke fixture must carry `is_simulated = TRUE` and synthetic placeholder coordinates/labels clearly prefixed `[SIMULATED]`.

---

## 4. Exact Reverse Rollback Plan (`down` Sequence)

Rollback (`0005_batch05_distress_and_incidents.down.sql`) must drop every Batch 05 object cleanly without touching `0001`–`0004` or Batch 06+ (provided Batch 06 was already rolled back first via `migrateDownLast`):

1. Drop Incident Child Tables (`ON DELETE RESTRICT` dependents first):
   - `DROP TABLE IF EXISTS incident_status_history;`
   - `DROP TABLE IF EXISTS incident_verifications;`
   - `DROP TABLE IF EXISTS incident_relationships;`
   - `DROP TABLE IF EXISTS incident_requests;`
2. Drop Core Incident Table:
   - `DROP TABLE IF EXISTS incidents;`
3. Drop Distress Child Tables (referencing `request_access_tokens` & `distress_requests`):
   - `DROP TABLE IF EXISTS request_location_history;`
   - `DROP TABLE IF EXISTS request_status_history;`
   - `DROP TABLE IF EXISTS distress_request_updates;`
4. Drop Token & Core Distress Tables:
   - `DROP TABLE IF EXISTS request_access_tokens;`
   - `DROP TABLE IF EXISTS distress_requests;`
5. Drop Catalog Table:
   - `DROP TABLE IF EXISTS request_categories;`
6. Drop All `10` Batch 05 Enums in reverse order:
   - `DROP TYPE IF EXISTS incident_history_actor_type;`
   - `DROP TYPE IF EXISTS suggestion_review_status;`
   - `DROP TYPE IF EXISTS incident_relationship_type;`
   - `DROP TYPE IF EXISTS incident_request_link_status;`
   - `DROP TYPE IF EXISTS priority_band;`
   - `DROP TYPE IF EXISTS incident_status;`
   - `DROP TYPE IF EXISTS distress_history_actor_type;`
   - `DROP TYPE IF EXISTS distress_update_actor_type;`
   - `DROP TYPE IF EXISTS distress_urgency_level;`
   - `DROP TYPE IF EXISTS distress_request_status;`

---

## 5. Compatibility & Interface Guarantees With Adjacent Batches

| Boundary | Requirement | Batch 05 Satisfaction |
|---|---|---|
| **Batches 01–04 (`0001`–`0004`)** | Zero modification to existing migrations or columns | Batch 05 consumes existing `UNIQUE (id, region_id)`, `(id, district_id, region_id)`, and `idempotency_records` as-is. |
| **Batch 06 (`Phase 7`)** | `assignments` FKs `(incident_id, region_id, is_simulated)`; `assignment_household_outcomes` FKs `(incident_id, distress_request_id, region_id, is_simulated)`; `incident_priority_history` FK `(incident_id, is_simulated)` | Batch 05 exposes all three composite `UNIQUE` keys on `incidents` and `incident_requests`. |
| **Batch 07 (`Phase 8–9`)** | `synchronization_records` & `notifications` composite FKs to `distress_requests(id, is_simulated)` and `request_access_tokens(id, distress_request_id, is_simulated)` | Batch 05 exposes `UNIQUE (id, is_simulated)` on `distress_requests`, `UNIQUE (id, distress_request_id, is_simulated)` on `request_access_tokens`, and forbids hard deletion of expired/anonymized tokens (`Blocker 2`). |
