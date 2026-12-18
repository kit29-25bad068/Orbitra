# ORBITRA — Production Deployment Guide (Vercel Portals + Render Backend + Hosted PostgreSQL/PostGIS)

**Target Topology:**  
- **5 Independent Frontend PWAs (Vercel):** `orbitra-citizen`, `orbitra-volunteer`, `orbitra-coordinator`, `orbitra-responder`, `orbitra-administrator`  
- **Shared API & Background Worker (Render):** `@orbitra/backend` (Node.js 22+, always-on single instance)  
- **Managed Database:** PostgreSQL 16 or 17 with PostGIS 3.4+ (e.g., Neon, Supabase, or Render Managed Postgres with PostGIS)

> ⚠️ **Important:** Do **not** use public live citizen data until legal/DPDP compliance approval is granted and licensed operational GIS boundaries are loaded (see §14).

---

## 1. Hosted PostgreSQL + PostGIS Setup

1. Create a PostgreSQL 16 or PostgreSQL 17 database instance (minimum 15+ pooled connections; `pool.ts` uses `max: 15`).
2. Connect with an owner/admin SQL console and enable required extensions (`0001` also executes `CREATE EXTENSION IF NOT EXISTS`):
   ```sql
   CREATE EXTENSION IF NOT EXISTS pgcrypto;
   CREATE EXTENSION IF NOT EXISTS postgis;
   ```
3. Verify PostGIS is active:
   ```sql
   SELECT PostGIS_Full_Version();
   ```
4. Obtain **two** connection strings if your provider uses PgBouncer (e.g., Neon / Supabase):
   - **Direct Connection (`port 5432`, `?sslmode=require`):** Used for schema migrations (`0001`–`0008`), seeding, and admin bootstrapping.
   - **Pooled Connection (or Direct if <15 connections suffice):** Used by the Render `@orbitra/backend` runtime (`DATABASE_URL`). Ensure valid TLS certificates (`?sslmode=require` or `?sslmode=verify-full`).

---

## 2. Migration Execution Order (`0001`–`0008`)

ORBITRA uses forward-only checksum-verified migrations in `backend/src/db/migrations/`:
- `0001_batch01_core_geography_and_infrastructure.up.sql`
- `0002_batch02_identity_rbac_and_config.up.sql`
- `0003_batch03_preparedness_and_shelters.up.sql`
- `0004_batch04_alerts_and_localization.up.sql`
- `0005_batch05_distress_and_incidents.up.sql`
- `0006_batch06_prioritization_resources_assignments.up.sql`
- `0007_batch07_sync_notifications_and_analytics.up.sql`
- `0008_batch08_citizen_profiles_and_quick_emergency.up.sql`

Run migrations from repo root against the **Direct** database URL (`tsx` is in `devDependencies`, so run from an environment with dependencies installed via `npm ci --include=dev`):

```powershell
$env:NODE_ENV="production"
$env:DATABASE_URL="postgresql://<direct-user>:<password>@<host>:5432/<db>?sslmode=require"
$env:SESSION_SECRET="<temp-or-prod-32+-char-secret>"
$env:GUEST_TOKEN_HMAC_KEY="<temp-or-prod-32+-char-hmac-key>"

npm.cmd run build -w @orbitra/shared
npm.cmd run db:migrate -w @orbitra/backend
```

*(Never edit or reorder completed `0001`–`0008` migration files; future schema changes must be `0009+`.)*

---

## 3. Baseline Seeding & Safety

Run the idempotent reference catalog seed immediately after `db:migrate`:

```powershell
npm.cmd run db:seed -w @orbitra/backend
```

What `db:seed` creates (required for RBAC, categories, and districts):
- All 5 roles (`PRIMARY_ROLES`), 36 permissions (`PERMISSION_DEFINITIONS`), `role_permissions`, and default `system_configurations` (`AI_ENABLED=false`, `SMS_ENABLED=false`).
- Tamil Nadu region (`TN`), all districts and localities (`TAMIL_NADU_ALL_DISTRICTS_SEED`), request categories, resource categories, alert sources, preparedness guides, and sample shelters.
- **Security Guarantee:** `seed.ts` creates **zero active user accounts** (`seed-curator@orbitra.invalid` is inserted with `account_status = 'DEACTIVATED'`).
- **GIS Safeguard:** Under `NODE_ENV=production` or `NODE_ENV=staging`, `seedTamilNaduDemoGeography` automatically **skips** inserting `ORBITRA_SYNTHETIC_BBOX_DEV_ONLY` (`PENDING_LICENSING_DO_NOT_USE_PROD`), and `RegionsRepository.findContainingJurisdiction` excludes unlicensed synthetic polygons at query time by default.

---

## 4. First Administrator Provisioning

Because `db:seed` creates no active users, provision the initial `ADMINISTRATOR` account securely via the one-time CLI **before** logging into `orbitra-administrator`:

1. Ensure `db:migrate` and `db:seed` have completed.
2. Run interactively (recommended so password is not stored in shell history):
   ```powershell
   $env:NODE_ENV="production"
   $env:DATABASE_URL="postgresql://<direct-user>:<password>@<host>:5432/<db>?sslmode=require"
   $env:SESSION_SECRET="<prod-session-secret>"
   $env:GUEST_TOKEN_HMAC_KEY="<prod-guest-hmac-key>"

   npm.cmd run admin:bootstrap -w @orbitra/backend
   ```
   *(Or for automated provisioning pipelines, pass `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_FULL_NAME`, and `BOOTSTRAP_ADMIN_PASSWORD` temporarily and clear them immediately afterwards.)*
3. Security enforcement inside `backend/src/db/bootstrapAdmin.ts`:
   - Rejects weak passwords (`< 12` chars or missing mixed case + digit/symbol).
   - Hashes password with **Argon2id** (`64 MiB`, `t=3`, `p=1`).
   - Inserts `users`, `user_roles`, `staff_profiles`, and writes `ADMIN_BOOTSTRAP_PROVISIONED` to `audit_outbox` (zero secrets logged).
   - Automatically **refuses** if any `ACTIVE` `ADMINISTRATOR` already exists (`ADMIN_BOOTSTRAP_ALREADY_EXISTS`). Subsequent admins/coordinators/responders must be created through the Administrator Portal (`POST /api/v1/admin/users`).

---

## 5. Render Web Service Configuration & Environment Variables

Deploy `@orbitra/backend` as **1 Always-On Node Web Service** (Starter+ plan; avoid Free tier auto-sleep so the 10s `workerEngine` loop stays active, and keep instance count = `1` while rate-limit buckets and `SseEventBus` are process-local):

| Render Setting | Value |
|---|---|
| **Repository & Branch** | `kit29-25bad068/Orbitra` (`main`) |
| **Root Directory** | *(blank / `.`)* |
| **Node Version** | `22.x` or `24.x` (`>=22.0.0`) |
| **Build Command** | `npm ci --include=dev && npm run build -w @orbitra/shared && npm run build -w @orbitra/backend` |
| **Start Command** | `npm run start -w @orbitra/backend` |
| **Health Check Path** | `/api/v1/health/ready` |

### Required Render Environment Variables
Generate two independent 64-char hex secrets (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`):

```env
NODE_ENV=production
HOST=0.0.0.0
DATABASE_URL=postgresql://<pooled-or-direct-user>:<password>@<host>/<db>?sslmode=require
SESSION_SECRET=<generated-64-char-hex-secret-1>
GUEST_TOKEN_HMAC_KEY=<generated-64-char-hex-secret-2>
COOKIE_SECURE=true
TRUST_PROXY_HOPS=2
APP_ORIGIN=https://orbitra-citizen.vercel.app
ALLOWED_ORIGINS=https://orbitra-citizen.vercel.app,https://orbitra-volunteer.vercel.app,https://orbitra-coordinator.vercel.app,https://orbitra-responder.vercel.app,https://orbitra-administrator.vercel.app
AI_ENABLED=false
SMS_ENABLED=false
EXTERNAL_ALERT_AUTO_PUBLISH=false
LOG_LEVEL=info
DEFAULT_LOCALE=ta
```

**Notes on `TRUST_PROXY_HOPS`:**
- Set `TRUST_PROXY_HOPS=2` when all portal `/api/v1/*` requests traverse **Vercel Edge Rewrite → Render TLS Proxy → Express**.
- Set `TRUST_PROXY_HOPS=1` if custom domains point directly to Render without Vercel proxying `/api/*`.
- Never set `trust proxy` to `true`; bounded hop counting prevents arbitrary client `X-Forwarded-For` spoofing in `AdaptiveDualKeyRateLimiter`.
- *(Do not hardcode `PORT` if Render provides `PORT` dynamically.)*

---

## 6. Vercel Portal Environment Variables & Same-Origin `/api` Proxy

All 5 Vercel projects share root [vercel.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/vercel.ts):
- Rewrites `/api/(.*)` → `${ORBITRA_BACKEND_URL}/api/$1` (when `ORBITRA_BACKEND_URL` is set)
- Rewrites non-file routes `/(.*)` → `/index.html`
- Sets `x-vercel-enable-rewrite-caching: 0` and `Cache-Control: no-store` on `/api/(.*)`
- Sets `Cache-Control: no-cache, must-revalidate` on `/sw.js`

Configure these **Vercel Environment Variables** (`Production` + `Preview`) on all 5 Vercel projects:

```env
VITE_API_BASE_URL=/api/v1
ORBITRA_BACKEND_URL=https://<your-render-service>.onrender.com
VITE_CITIZEN_URL=https://orbitra-citizen.vercel.app
VITE_VOLUNTEER_URL=https://orbitra-volunteer.vercel.app
VITE_COORDINATOR_URL=https://orbitra-coordinator.vercel.app
VITE_RESPONDER_URL=https://orbitra-responder.vercel.app
VITE_ADMIN_URL=https://orbitra-administrator.vercel.app
```

After adding `ORBITRA_BACKEND_URL`, trigger a **Production Redeploy** on all 5 Vercel projects so `vercel.ts` compiles the `/api/(.*)` proxy rewrite into each deployment.

### Per-Portal Build Settings (Monorepo Root `.`)
- **Citizen (`orbitra-citizen`):** Build `npm run build -w @orbitra/shared && npm run build -w @orbitra/citizen` → Output `apps/citizen/dist`
- **Volunteer (`orbitra-volunteer`):** Build `npm run build -w @orbitra/shared && npm run build -w @orbitra/volunteer` → Output `apps/volunteer/dist`
- **Coordinator (`orbitra-coordinator`):** Build `npm run build -w @orbitra/shared && npm run build -w @orbitra/coordinator` → Output `apps/coordinator/dist`
- **Responder (`orbitra-responder`):** Build `npm run build -w @orbitra/shared && npm run build -w @orbitra/responder` → Output `apps/responder/dist`
- **Administrator (`orbitra-administrator`):** Build `npm run build -w @orbitra/shared && npm run build -w @orbitra/administrator` → Output `apps/administrator/dist`

---

## 7. Vercel Deployment Protection & Public Access Policy

Currently all 5 Vercel projects have `ssoProtection` (`all_except_custom_domains`) enabled:

| Portal | Production Deployment Protection | Preview Deployments | Application Security |
|---|---|---|---|
| **Citizen (`orbitra-citizen`)** | **Disable Vercel Authentication** (set to `None` / Standard Protection off for Production) so citizens can reach Emergency Help without a Vercel login | Keep **Standard Protection** (Vercel team login) on Previews | Guest emergency reporting public; Citizen account routes require Argon2id session + CSRF |
| **Volunteer / Coordinator / Responder** | Disable Vercel Auth when field staff test via `.vercel.app` (or keep **Vercel Auth** / custom domains restricted during closed beta) | Keep **Standard Protection** enabled on Previews | Enforces Express `orb_sid`, `X-CSRF-Token`, RBAC role, regional scope, & `VERIFIED` volunteer check |
| **Administrator (`orbitra-administrator`)** | **Keep Vercel Authentication (`Standard Protection`) enabled** (or restrict via Vercel Trusted IPs / custom admin domain) as defense-in-depth | Keep **Standard Protection** enabled on Previews | Enforces `ADMINISTRATOR` RBAC + `audit_logs` on all mutations |

---

## 8. Health-Check & Authentication Verification

1. **Render Health Check:**
   `GET https://<your-render-service>.onrender.com/api/v1/health/ready` → Expect `200 OK` with `"status": "OK"`, `"database": "OK"`, `"postgis": "OK"`, `"worker": "OK"`.
2. **Vercel Proxy Health Check:**
   `GET https://orbitra-citizen.vercel.app/api/v1/health/ready` → Expect identical `200 OK` JSON (proving `vercel.ts` rewrite works).
3. **Same-Origin Cookie & CSRF Check (`orbitra-administrator`):**
   - Sign in on `https://orbitra-administrator.vercel.app` with your bootstrapped administrator credentials.
   - Confirm browser Network response for `POST /api/v1/auth/login` sets `orb_sid` (`HttpOnly; Secure; SameSite=Lax; Path=/api/v1`) under `orbitra-administrator.vercel.app`.
   - Reload page → `GET /api/v1/auth/session` returns `200` (session persisted).
   - Sign out → `POST /api/v1/auth/logout` with `X-CSRF-Token` returns `204`.
4. **Citizen Portal Check (`orbitra-citizen`):**
   - Open `https://orbitra-citizen.vercel.app` → Confirm Quick Emergency intake loads without login, alerts load (SSE or `/api/v1/events/poll`), and guest submission returns tracking credentials (`ORB-TN-*`) cleanly.

---

## 9. Backup, Key Management & Rollback Procedures

- **Database Backups:** Enable automated daily snapshots + Point-in-Time Recovery (Neon/Supabase/Render) **before** applying any `0009+` migration.
- **Secret Rotation Warning:**
  - `GUEST_TOKEN_HMAC_KEY`: Single-key HMAC without fallback version support; rotating invalidates existing 90–180 day citizen guest tracking tokens. Generate once and store securely.
  - `SESSION_SECRET`: Rotating invalidates active CSRF tokens and forces active sessions to sign in again.
- **Rollback Procedure:**
  - **Vercel Frontends:** Instant zero-rebuild rollback via `vercel rollback <deployment-id>` or Vercel Dashboard → Deployments → **Promote to Production** on the previous healthy build.
  - **Render Backend:** Redeploy the prior commit/release from Render Dashboard → Events/Deploys → **Rollback to this deploy**.
  - **Database:** Prefer forward-fix migrations over `db:rollback` in production; only restore from PITR snapshot if a schema migration failed mid-rollout (never reset a live DB).

---

## 10. Production GIS & Privacy Prerequisites (Go-Live Gate)

- **GIS Boundaries (`Constraint E / RSK-INT-05`):** Do **not** load `PENDING_LICENSING_DO_NOT_USE_PROD` into spatial jurisdiction workflows. Before using point-in-polygon lookups in production, ingest verified open-licensed GIS datasets (`ODBL`, `CC-BY-4.0`, `GODL-INDIA`, or `PUBLIC_DOMAIN`).
- **Privacy / DPDP Approval Gate:** Real public citizen registration and emergency PII ingestion remain governed by ORBITRA's mandatory DPDP compliance and legal signoff gate prior to open public production rollout.
- **Locked Safety Guardrails (`DEC-06`, `DEC-11`, `DEC-13`):** Keep `AI_ENABLED=false`, `SMS_ENABLED=false`, and `EXTERNAL_ALERT_AUTO_PUBLISH=false` in all environments.
