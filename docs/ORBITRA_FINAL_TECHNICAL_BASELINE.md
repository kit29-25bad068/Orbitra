# ORBITRA — Final Technical & Security Baseline (Phases 0–10)

**Workspace:** `C:\Users\Lenovo\Documents\Antigravity\Orbitra`  
**Audit Date:** 2026-11-30  
**Target Runtime Verified:** Node.js v24.13.0, TypeScript 5.8.3, PostgreSQL 16.4 + PostGIS 3.4.3 (`127.0.0.1:5433`, container `orbitra-postgis`)

---

## 1. Live Database & Migration Baseline (`orbitra_dev`)

- **Engine & Spatial Extension:** `PostgreSQL 16.4 (Debian 16.4-1.pgdg110+2)` with `PostGIS 3.4 USE_GEOS=1 USE_PROJ=1 USE_STATS=1`.
- **Host Isolation:** Windows service `postgresql-x64-17` on port `5432` verified `Running` and untouched.
- **Applied Migrations (`schema_migrations`, 7/7):**
  1. `0001_batch01_core_geography_and_infrastructure`
  2. `0002_batch02_identity_rbac_and_config`
  3. `0003_batch03_preparedness_and_shelters`
  4. `0004_batch04_alerts_and_localization`
  5. `0005_batch05_distress_and_incidents`
  6. `0006_batch06_prioritization_resources_assignments`
  7. `0007_batch07_sync_notifications_and_analytics`
- **Live Object Counts (`public` schema):**
  - Base tables: **`59`** (`57` ORBITRA domain tables + `spatial_ref_sys` + `schema_migrations`)
  - Views: **`3`** (`geometry_columns`, `geography_columns`, `v_regional_operational_analytics`)
  - Enum types: **`43`**
  - Indexes: **`175`**
  - Table constraints: **`804`**
- **Seeded Reference Integrity:** `5` roles, `36` permissions, `65` `role_permissions` rows, `8` `request_categories`, `8` `resource_categories`, `1` Tamil Nadu region.
- **Least-Privilege Roles (`pg_roles`):**
  - `orbitra_app`: `rolsuper=false`, `rolcreaterole=false`, `rolcreatedb=false`, `rolcanlogin=true`, `rolbypassrls=false`.
  - `orbitra_migrator`: non-superuser migration role (`rolsuper=false`, `rolcanlogin=true`).
  - `orbitra_bootstrap`: container bootstrap superuser.
- **Backup, Restore & Rollback Drills:**
  - `pg_dump -Fc` (`1,391 ms`) → `pg_restore --exit-on-error` (`15,588 ms`) on `orbitra_restore_test`: `59` base tables and `8548` m PostGIS spatial check verified.
  - Full isolated rollback `0007 → 0001` and reapply `0001 → 0007` + seeds verified on `orbitra_rollback_test`.

---

## 2. Five-Role, 36-Permission Security Baseline

- **Primary Roles (`DEC-10`, `5` total):** `CITIZEN`, `VOLUNTEER`, `FIELD_RESPONDER`, `COORDINATOR`, `ADMINISTRATOR`.
- **Permissions (`Option B`, `36` total):** Defined in `packages/shared/src/constants/permissions.ts`:
  - `CITIZEN` (`6`): `preparedness:read`, `shelters:read`, `alerts:read_public`, `distress:submit_guest`, `distress:track_token`, `distress:append_token`.
  - `VOLUNTEER` (`8`): Citizen read/alert scopes + `shelters:update_status`, `volunteers:read_opportunities`, `volunteers:execute_task`, `assignments:execute_assigned`, `notifications:read_own` (operational permissions gated behind `VERIFIED` status).
  - `FIELD_RESPONDER` (`5`): `preparedness:read`, `shelters:read`, `alerts:read_public`, `assignments:execute_assigned`, `notifications:read_own` (active task PII strictly `is_simulated=false` & assigned-only, immediately purged on completion/cancellation/`409`/`401`/`403`/logout).
  - `COORDINATOR` (`27`): Regional operational permissions including `simulation:read`, `simulation:create`, `analytics:read_region`, `admin:audit_read`, two-person alert workflow (`author != reviewer != authorizer`, `publisher != author`), incident/priority/resource/inventory/assignment dispatch, strictly scoped by `regionIds`.
  - `ADMINISTRATOR` (`19`): Platform governance (`admin:users_manage`, `admin:roles_manage`, `admin:regions_manage`, `admin:audit_read`, `admin:system_manage`, `analytics:read_platform`, `simulation:read`), **without** `simulation:create` or operational distress/incident/assignment mutation scopes.
  - **Total Mapped Rows (`role_permissions`):** `6 + 8 + 5 + 27 + 19 = 65` (verified 1:1 against live PG16 `role_permissions` and `DEFAULT_ROLE_PERMISSIONS` in `packages/shared/src/constants/permissions.ts`).
- **Locked Configuration Guardrails (`backend/src/config/env.ts` & Admin Config):**
  - `AI_ENABLED=false`
  - `SMS_ENABLED=false` (hard Zod boot rejection if `true`)
  - `EXTERNAL_ALERT_AUTO_PUBLISH=false` (hard Zod boot rejection if `true`)

---

## 3. Final Verification & Workspace Hygiene Baseline

- **`npm run lint`:** PASS (`eslint .`, `0` errors, `0` warnings)
- **`npm run typecheck`:** PASS (`3/3` workspaces)
- **`npm run test`:** **21 files, 70/70 tests PASS**:
  - `@orbitra/shared`: `1` file, `7/7` (`2.79s`)
  - `@orbitra/backend`: `12` files, `45/45` (`45.96s`)
  - `@orbitra/frontend`: `8` files, `18/18` (`30.96s`)
- **`npm run build`:** PASS (`vite build`, Citizen initial assets `142.46 kB` gz, PWA `v1.3.0`, `12` entries / `568.02 KiB`)
- **`npm audit --omit=dev`:** PASS (`found 0 vulnerabilities`)
- **`npx playwright test`:** PASS (`1 passed`, `24.3s`, real Chrome)
- **Hygiene:** `.git` absent (`False`), zero `.env` files (`False` across root, `backend`, `frontend`, `packages/shared`), host PostgreSQL 17 (`5432`) `Running` and untouched.
