# ORBITRA Deployment, Backup/Restore & DPDP Operations Runbook
**Scope:** Phases 0–10 Production Readiness Baseline (`AI_ENABLED=false`, `SMS_ENABLED=false`, `EXTERNAL_ALERT_AUTO_PUBLISH=false`)

---

## 1. Environment & Secret Requirements
Store runtime secrets outside Git (e.g. secret manager or OS vault; never `.env` in source control):
- `DATABASE_URL` — Least-privilege `orbitra_app` connection string (`PostgreSQL 16.4+` with `PostGIS 3.4+` and `pgcrypto`).
- `MIGRATOR_DATABASE_URL` — Separate `orbitra_migrator` connection string used strictly during deployment migrations/seeds.
- `SESSION_SECRET` — `>= 32` characters random hex/base64 (rotating revokes existing active `orbitra_sid` sessions).
- `GUEST_TOKEN_HMAC_KEY` — `>= 32` characters HMAC-SHA256 secret for guest tracking token verification.
- `APP_ORIGIN` — Exact HTTPS origin for CORS (`credentials: true`).
- `AI_ENABLED=false`, `SMS_ENABLED=false`, `EXTERNAL_ALERT_AUTO_PUBLISH=false` (enforced unbypassable by runtime config & Zod schema guardrails).

---

## 2. Deployment & Migration Rollout
```bash
# 1. Build monorepo artifacts
npm run build

# 2. Apply pending forward migrations (0001..0007) via orbitra_migrator
npm run db:migrate -w @orbitra/backend

# 3. Verify initial reference seeds (idempotent)
npm run db:seed -w @orbitra/backend

# 4. Start backend API + background worker engine
node backend/dist/server.js

# 5. Verify readiness probe
curl -fsS http://127.0.0.1:4000/api/v1/health/ready
```
Verify `/api/v1/health/ready` returns `200` with `{ database: "OK", postgis: "OK", worker: "OK" }`.

---

## 3. PostgreSQL Backup, Restore & RTO/RPO Procedure
**Verified Drill Result (2026-11-29 on live PostgreSQL 16.4 + PostGIS 3.4.3):**
- **Backup (`pg_dump` custom compressed format):**
```bash
pg_dump -U "$BOOTSTRAP_USER" -Fc -d orbitra_prod -f /secure-backups/orbitra_$(date +%Y%m%d_%H%M%S).dump
```
  *(Observed duration on seeded ORBITRA database: `1,391 ms`)*
- **Restore (`pg_restore` into target database owned by `orbitra_migrator`):**
  > **Important Operational Rule:** Run `pg_restore` as the cluster bootstrap/superuser into a freshly created database (`CREATE DATABASE orbitra_restore OWNER orbitra_migrator;`) **without** `--role orbitra_migrator` or pre-creating extensions manually, so `pgcrypto`/`postgis` extension ownership and `spatial_ref_sys` restore with `--exit-on-error` cleanly (`0` warnings/errors).
```bash
createdb -U "$BOOTSTRAP_USER" -O orbitra_migrator orbitra_restore
pg_restore -U "$BOOTSTRAP_USER" -d orbitra_restore --exit-on-error /secure-backups/orbitra_latest.dump
```
  *(Observed clean restore duration: `15,588 ms` (`15.6 s` RTO); verified `59` base tables (`57` domain tables + `schema_migrations` + `spatial_ref_sys`), `3` views, PostGIS 3.4 spatial queries, and least-privilege `orbitra_app` connectivity).*

---

## 4. DPDP & Privacy Pre-Launch Gate (`DEC-12`)
Before enabling any public traffic on production:
1. Verify `PII_RETENTION_DAYS` (`default: 90`) and `GUEST_TOKEN_TTL_DAYS` (`default: 90`) via `GET /api/v1/admin/config`.
2. Confirm background worker is running (`checks.worker === "OK"`) so 90-day closed-request anonymization and `DB-F05`-safe idempotency cleanup execute automatically while retaining immutable `audit_logs` & `request_access_tokens`.
3. Confirm `SMS_ENABLED=false`, `AI_ENABLED=false`, and `EXTERNAL_ALERT_AUTO_PUBLISH=false` remain locked in both environment variables and `system_configurations`.
4. Confirm citizen distress tracking returns redacted views (`GuestTrackerPanel`) and Responder offline task PII purges on logout, `401`/`403`, completion, and `409 OFFLINE_ASSIGNMENT_STALE_CONFLICT`.
5. Run simulated-only drill verification (`[SIMULATED]`) and purge via `POST /api/v1/admin/simulated-data/purge` (`dryRun: false`, `confirmationPhrase: "PURGE SIMULATED DATA"`) verifying `realOperationalRowsAffected === 0` prior to public launch.

---

## 5. Incident Response & Rollback Commands
- **Simulated Data Contamination Cleanup:** `POST /api/v1/admin/simulated-data/purge` (dry-run first, then `"PURGE SIMULATED DATA"`).
- **Schema Rollback (isolated/maintenance window):** `migrateDownLast` cleanly rolls back `0007 -> 0001` in reverse order (verified live on `orbitra_rollback_test` down to `2` base objects (`schema_migrations`, `spatial_ref_sys`) and full `0001..0007` reapply).
- **Alert Dead-Letter Investigation:** `GET /api/v1/admin/jobs/dlq` displays failure attempts and redacted errors without exposing database credentials, phone numbers, or emails.
