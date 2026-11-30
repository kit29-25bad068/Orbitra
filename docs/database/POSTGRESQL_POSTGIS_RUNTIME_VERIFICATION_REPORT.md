# ORBITRA — POSTGRESQL 16 + POSTGIS 3.4 RUNTIME VERIFICATION REPORT

**Project:** ORBITRA — Networked Emergency Response & Action Mobilization  
**Workspace:** `C:\Users\Lenovo\Documents\Antigravity\Orbitra`  
**Verification Date:** 2026-11-28  
**Database Gate Verdict:** **`PASS`** *(PostgreSQL 16.4 + PostGIS 3.4.3 runtime provisioned in isolation on `127.0.0.1:5433`; Batches `0001`–`0004`, seeds, constraints, triggers, PostGIS spatial queries, least-privilege runtime role, and disposable `0004 -> 0001` rollback all verified live)*

---

## 1. Provisioning Details & Version Verification

| Property | Verified Runtime Value |
|---|---|
| **Container Engine** | Docker Desktop `4.100.1`, Docker Engine `29.9.3` (CLI `29.9.3`, context `desktop-linux`) |
| **Container Name & Image** | `orbitra-postgis` — `postgis/postgis:16-3.4` (`sha256:44126d872ac91993766c341e369c539e8196614321765d36a6f1bab0419a5fa5`) |
| **Container Status & Policy** | `Up (healthy)`, `RestartPolicy=unless-stopped`, persistent volume `orbitra_pg16_data -> /var/lib/postgresql/data` |
| **Port Binding (Loopback Only)** | `127.0.0.1:5433->5432/tcp` *(never bound to `0.0.0.0`)* |
| **Actual PostgreSQL Version** | **`PostgreSQL 16.4 (Debian 16.4-1.pgdg110+2) on x86_64-pc-linux-gnu, compiled by gcc (Debian 10.2.1-6) 10.2.1 20210110, 64-bit`** |
| **Actual PostGIS & Extensions** | **`POSTGIS="3.4.3 e365945"`** (`PGSQL="160"`, `GEOS="3.9.0"`, `PROJ="7.2.1"`), `postgis` `3.4.3`, `pgcrypto` `1.3` |
| **Host PostgreSQL 17 Preservation** | Windows service `postgresql-x64-17` confirmed **`Running`** (`Automatic`) listening on `0.0.0.0:5432` & `::5432` — **completely untouched** |

---

## 2. Databases, Roles & Security Posture *(Credentials Redacted)*

Generated random local credentials were stored strictly outside tracked project files (`%LOCALAPPDATA%\orbitra\pg16-local-secrets.json` with restrictive NTFS ACLs); `.env` does not exist in the repository (`dot_env_exists=False`) and zero credentials were printed.

| Object Type | Name | Ownership / Privilege Summary |
|---|---|---|
| **Bootstrap Admin** | `orbitra_bootstrap` | Used solely for initial container setup, DB/role creation, and `pgcrypto`/`postgis` extension installation |
| **Migration / DB Owner Role** | `orbitra_migrator` | `NOSUPERUSER NOCREATEDB NOCREATEROLE LOGIN`; owns `orbitra_dev`, `orbitra_rollback_test`, and schema `public` |
| **Runtime Application Role** | `orbitra_app` | `NOSUPERUSER NOCREATEDB NOCREATEROLE LOGIN`; granted `USAGE` on `public`, `SELECT/INSERT/UPDATE/DELETE` on operational tables, `USAGE/SELECT` on sequences, **revoked `UPDATE/DELETE/TRUNCATE` on `audit_logs`** (`DB-11`) and **revoked `INSERT/UPDATE/DELETE/TRUNCATE` on `schema_migrations`** |
| **Primary Dev/Test Database** | `orbitra_dev` | Owner `orbitra_migrator`; `pgcrypto` `1.3` + `postgis` `3.4.3` enabled |
| **Disposable Rollback Database** | `orbitra_rollback_test` | Owner `orbitra_migrator`; `pgcrypto` `1.3` + `postgis` `3.4.3` enabled (disposable target for down-migration verification) |

---

## 3. Live Migration & Seed Execution Evidence (`orbitra_dev`)

Executed natively via `npm run db:migrate -w @orbitra/backend` (`tsx src/db/cli.ts up`) and `npm run db:seed -w @orbitra/backend` (`tsx src/db/cli.ts seed`) using `orbitra_migrator` with `AI_ENABLED=false`, `SMS_ENABLED=false`, `EXTERNAL_ALERT_AUTO_PUBLISH=false`:

### `schema_migrations` Ledger (Verified Post-Run)
1. `0001_batch01_core_geography_and_infrastructure` (`2a6ca04957b705cf6cdb0152f4252043d8245fd614054dfc8bd35b20e51cc19f`)
2. `0002_batch02_identity_rbac_and_config` (`be9a7b991ab40aa32a40cad5a38b6b934dca1d251ae2548d1e4692a343c83b5a`)
3. `0003_batch03_preparedness_and_shelters` (`9940b55d471fa9aa1074d9fcd556eeef028f0ac5c7cbf8de9896296d8b586684`)
4. `0004_batch04_alerts_and_localization` (`8cfb04fb01238526b3feb0620ca645acf2278660bed7fdb07ea07669be5df0fc`)

- **Re-run Idempotency:** Second `db:migrate` skipped all 4 migrations cleanly (`applied: [], skipped: [0001..0004]`); second `db:seed` executed idempotently (`ON CONFLICT`) without error.
- **Schema Inventory (`orbitra_dev`):** `30` tables (`29` ORBITRA Batch 01–04 domain tables + `schema_migrations`, excluding PostGIS `spatial_ref_sys`), `20` custom enum types.
- **Verified Live Seed Counts:**
  - Geography: `1` region (`TN`), `1` district (`TN-CHN-DEMO`), `3` localities, `1` boundary (`boundaryLicenseVerified: false` tracked honestly).
  - RBAC/Config: `5` roles, `34` permissions, `62` role-permission grants, `8` configs (`AI_ENABLED=false`, `SMS_ENABLED=false`).
  - Phase 4 Preparedness/Shelters: `2` reviewed guides, `5` checklists, `3` contacts, `2` shelters (`non_unverified_shelters: 0` — strictly `UNVERIFIED`).
  - Phase 5 Alert Sources: `3` sources (`bad_ext_sources: 0` — `EXTERNAL_CAP_MOCK` keeps `auto_publish_allowed = FALSE`), `0` seeded live alerts (`alerts: 0`).

---

## 4. Constraints, Triggers, Spatial Operations & Least-Privilege Verification

All mutation probes executed inside rolled-back test transactions (`SAVEPOINT` / `ROLLBACK`), leaving `orbitra_dev` pristine:

- **Audit Trigger & Outbox (`trg_audit_logs_immutable`, `DB-11`):**
  - `UPDATE` and `DELETE` on `audit_logs` as owner `orbitra_migrator` both rejected by `trg_audit_logs_immutable` (`SQLSTATE P0001`: `audit_logs is append-only (UPDATE and DELETE are prohibited per DB-11)`).
  - Invalid `GUEST_TOKEN` actor attribution on `audit_outbox` rejected by `chk_audit_outbox_actor_attribution` (`SQLSTATE 23514`).
- **Idempotency & Batch 04 Safety Constraints (`Blocker 3`, `DEC-03`, `DEC-06`, `OA-05`):**
  - `chk_idempotency_exclusive_payload` rejected dual JSON + ciphertext storage (`23514`).
  - `chk_alert_sources_external_no_autopublish` rejected `EXTERNAL_FEED` with `auto_publish_allowed = TRUE` (`23514`).
  - `chk_alerts_source_simulation_match` rejected `SIMULATED` source with `is_simulated = FALSE` (`23514`).
  - `fk_audio_clips_alert_sim` rejected cross-mode linking (`is_simulated = FALSE` clip -> `TRUE` alert) (`23503`).
  - `chk_alerts_reviewer_not_author` rejected self-review (`DEC-06`) (`23514`).
  - `chk_audio_clips_exclusive_arc` rejected null dual targets (`23514`).
- **PostGIS 3.4 Geometry & Spatial Queries (Executed as `orbitra_app`):**
  - `geometry_columns` (`SRID 4326`): `geographic_boundaries.boundary_geom` (`MULTIPOLYGON`), `shelters.location_point` (`POINT`), `alert_geographies.target_polygon` (`MULTIPOLYGON`), each backed by a `GIST` index (`idx_geographic_boundaries_geom`, `idx_shelters_location_gist`, `idx_alert_geographies_polygon_gist`).
  - `ST_Contains(gb.boundary_geom, s.location_point)`: returned `true` for both Adyar (`80.2565, 13.0067`) and Mylapore (`80.2707, 13.0339`) demo shelters.
  - `ST_DWithin` (`4000m` around `80.2600, 13.0100`) + `ST_Distance`: returned Adyar (`526.73 m`) and Mylapore (`2887.61 m`).
- **Least-Privilege Runtime Role (`orbitra_app`):**
  - Read query (`SELECT count(*) FROM preparedness_guides` = `2`) succeeded; `CREATE TABLE` (`42501: permission denied for schema public`), `UPDATE/DELETE` on `audit_logs` (`42501`), and `DELETE` on `schema_migrations` (`42501`) all denied.

---

## 5. Independent Disposable Rollback Verification (`orbitra_rollback_test`)

Executed strictly against **`orbitra_rollback_test`** (`orbitra_dev` untouched):

1. Applied `0001`–`0004` (`db:migrate`) and populated all Batch 01–04 seeds (`db:seed`): verified `30` tables, `20` enums (`pre_rollback`).
2. Executed 4 sequential `npm run db:rollback -w @orbitra/backend` (`db:rollback`) calls:
   - Rolled back `0004_batch04_alerts_and_localization`
   - Rolled back `0003_batch03_preparedness_and_shelters`
   - Rolled back `0002_batch02_identity_rbac_and_config`
   - Rolled back `0001_batch01_core_geography_and_infrastructure`
   - Extra 5th call cleanly reported `rolledBack: null`.
3. **Post-Rollback Verification:** `postTables: ["schema_migrations"]` (`0` domain tables left), `postEnums: []` (`0` leftover enums), `postTriggers: []`, `postFuncs: []`, `schemaMigrationsRows: 0`, and `orbitraDevTableCountPreserved: 30`.

---

## 6. Verification Layer Distinction & Scope Boundaries

| Category | Status | Scope & Distinction |
|---|---|---|
| **Live Database Execution (`orbitra_dev` & `orbitra_rollback_test`)** | **`PASS`** | Executed against live PostgreSQL `16.4` + PostGIS `3.4.3` container (`127.0.0.1:5433`) via `cli.ts` & `pg` client (`0001`–`0004`, seeds, triggers, constraints, `GIST`/`ST_DWithin`/`ST_Contains`, `orbitra_app` RBAC, `0004 -> 0001` rollback). |
| **Static / Mocked Checks (Prior Phase Audits)** | **`PASS`** *(Distinct from Live DB)* | ESLint, `tsc --noEmit`, `migrationsStatic.test.ts` (`DummyDriver`/mock client), and Phase 2–5 unit/Supertest/RTL tests (`48/48`) remain separately recorded as static/mocked application checks. |
| **Real-Browser Playwright E2E** | **Not Executed (Out of Scope)** | Browser E2E was not part of this infrastructure & DB gate task. |

**Mandatory Boundaries Confirmed:** `postgresql-x64-17` remains `Running` untouched on `5432`; `.env` was not committed (`dot_env_exists=False`); `migration_files=8`, `has_0005=False`; zero Phase 6 application code or Phase 7+ work was started.

**Final Database Gate Status:** **`PASS`**
