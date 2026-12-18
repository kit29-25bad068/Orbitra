# ORBITRA — Production Deployment Readiness Audit (Vercel Portals + Render Backend + Hosted PostgreSQL/PostGIS)

**Audit Type:** Strictly Read-Only Production Readiness & Security Audit  
**Target Architecture:**  
- **Frontend:** 5 independent Vite React PWAs hosted on Vercel (`@orbitra/citizen`, `@orbitra/volunteer`, `@orbitra/coordinator`, `@orbitra/responder`, `@orbitra/administrator`)  
- **Backend:** Shared Node.js/Express modular-monolith API (`@orbitra/backend`) hosted on Render  
- **Database:** Hosted PostgreSQL 16 or 17 with PostGIS 3.4+  

---

## Final Verdict: **`READY WITH BLOCKERS`**

The ORBITRA codebase builds cleanly across all workspaces, uses strict TypeScript/Node 22+ ESM conventions, binds `PORT`/`HOST` dynamically for Render, exposes redacted readiness probes (`/api/v1/health/live` and `/api/v1/health/ready`), enforces forward-only migrations (`0001`–`0008`), keeps `seed.ts` free of active privileged demo users, redacts sensitive HTTP headers and PII from Pino logs, and enforces hard startup guardrails (`AI_ENABLED=false`, `SMS_ENABLED=false`, `EXTERNAL_ALERT_AUTO_PUBLISH=false`).

However, **five deployment/runtime blockers** must be resolved or explicitly operationalized before real production traffic is enabled:

1. **Cross-Origin Cookie Rejection Without Same-Origin Proxy (`SameSite=Lax`):** Direct Vercel-to-Render calls (`*.vercel.app` → `*.onrender.com`) fail authenticated session cookies despite CORS `credentials: true`; `vercel.ts` solves this via `/api/(.*)` rewrites only once `ORBITRA_BACKEND_URL` is configured on all 5 Vercel projects (currently unset).
2. **Missing `app.set('trust proxy', 1)`:** Behind Render's TLS reverse proxy (and Vercel's rewrite edge), `req.ip` collapses to the proxy IP, causing `AdaptiveDualKeyRateLimiter` to bucket all users into one `/24` subnet rate-limit ceiling.
3. **No Active Initial Administrator After `seed.ts`:** `seed.ts` creates only a `DEACTIVATED` curator user (`seed-curator@orbitra.invalid`); an active `ADMINISTRATOR` account must be bootstrapped out-of-band before portal administration works.
4. **PostgreSQL SSL & Migration Execution Constraints:** `pool.ts` passes `DATABASE_URL` directly without fallback TLS options (requiring verified TLS / `sslmode`), and `migrate.ts` reads `.sql` files from `src/db/migrations` via `tsx` (`devDependencies`), requiring `--include=dev` during build/migration steps.
5. **Vercel SSO Protection Active + Operational Gates:** All 5 Vercel projects currently enforce `ssoProtection: all_except_custom_domains`, blocking public access to `orbitra-citizen.vercel.app` until disabled or switched to custom domains; additionally, synthetic GIS boundaries (`PENDING_LICENSING_DO_NOT_USE_PROD`) and DPDP/legal signoff remain prerequisites before real public PII deployment.

---

## 1. Detailed Verification Findings (Checklist 1–29)

### 1. Root `package.json` & `package-lock.json`
- **Evidence:** [package.json](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/package.json#L1-L34), `package-lock.json`
- Monorepo uses npm workspaces (`packages/*`, `apps/*`, `backend`, `frontend`).
- Root `devDependencies` contains `typescript` (`^5.8.3`), `@types/node` (`^22.15.3`), `eslint`, `vitest`, `@playwright/test`, and `@vercel/config` (`^0.16.3`).
- `npm ci` in a `NODE_ENV=production` container omits root `devDependencies` unless `--include=dev` is passed (required so `tsc` is available to compile `@orbitra/shared` and `@orbitra/backend`).

### 2. npm Workspace Configuration
- **Evidence:** [package.json](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/package.json#L6-L19), [packages/shared/package.json](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/packages/shared/package.json#L6-L14)
- `@orbitra/backend` and all 5 `apps/*` workspaces depend on `@orbitra/shared`.
- `@orbitra/shared` points `main`, `types`, and `exports["."]` to `./dist/index.js` and `./dist/index.d.ts`, so `@orbitra/shared` **must** be built before `@orbitra/backend` or any Vite portal builds.

### 3. `@orbitra/shared` Build Command
- **Evidence:** [packages/shared/package.json](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/packages/shared/package.json#L15-L18)
- Build command: `npm run build -w @orbitra/shared` (`tsc -p tsconfig.json`). Outputs compiled ESM `.js` + `.d.ts` into `packages/shared/dist/`.

### 4. `@orbitra/backend` Build Command
- **Evidence:** [backend/package.json](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/package.json#L8-L16), [backend/tsconfig.json](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/tsconfig.json#L1-L12)
- Build command: `npm run build -w @orbitra/backend` (`tsc -p tsconfig.json`), emitting ESM JS + sourcemaps + declarations from `backend/src/` to `backend/dist/`.
- **Important nuance:** `tsc` does **not** copy `.sql` files from `backend/src/db/migrations/` into `backend/dist/`. Runtime API execution only needs `backend/dist/server.js`, whereas CLI migrations (`db:migrate`) rely on `tsx` reading `backend/src/db/migrations/`.

### 5. Backend Production Start Command
- **Evidence:** [backend/package.json](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/package.json#L11), [backend/src/server.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/server.ts#L31-L169)
- `"start": "node dist/server.js"` exists in `backend/package.json`.
- Executing `npm run start -w @orbitra/backend` from repo root runs `node dist/server.js` with working directory `backend/`.

### 6. Node.js Engine Compatibility
- **Evidence:** [package.json](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/package.json#L30-L33)
- `"engines": { "node": ">=22.0.0", "npm": ">=10.0.0" }`.
- Uses native Node ESM (`"type": "module"`, `"module": "NodeNext"`), `node:crypto`, and `argon2` (`^0.43.1`). Render supports Node `22.x` / `24.x`; ensure Render runtime is pinned to Node 22+ (`>=22.0.0`).

### 7. Actual `PORT` & `HOST` Binding
- **Evidence:** [backend/src/config/env.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/config/env.ts#L12-L13), [backend/src/server.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/server.ts#L154-L156)
- `EnvSchema` validates `PORT` (`default 4000`, `1..65535`) and `HOST` (`default '127.0.0.1'`).
- `server.ts` calls `app.listen(config.PORT, config.HOST, ...)`.
- **Render requirement:** Render injects `PORT` dynamically (often `10000`) and requires external interface binding, so `HOST=0.0.0.0` **must** be explicitly set in Render env vars (leaving default `127.0.0.1` causes Render health check failure / 502), and `PORT` should be left to Render or matched cleanly.

### 8. Health-Check Endpoint & Response
- **Evidence:** [backend/src/app.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/app.ts#L190-L191), [backend/src/modules/health/healthRouter.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/modules/health/healthRouter.ts#L15-L76)
- Mounted at `/api/v1/health/live` and `/api/v1/health/ready`.
- Both return strictly redacted `HealthResponseSchema` JSON: `{ status: 'OK' | 'DEGRADED' | 'DOWN', timestamp, checks: { database, postgis, worker } }` with zero DB URLs, hostnames, PG versions, or stack traces.
- `/api/v1/health/ready` returns HTTP `200` for `'OK'` or `'DEGRADED'`, and HTTP `503` when `database === 'DOWN'` or `postgis === 'DOWN'`.

### 9. Health-Check Database, PostGIS & Worker Checks
- **Evidence:** [backend/src/server.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/server.ts#L84-L100), [backend/src/modules/audit/workerEngine.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/modules/audit/workerEngine.ts#L300-L305)
- `checkDatabase`: executes `SELECT 1`.
- `checkPostgis`: checks `SELECT extname FROM pg_extension WHERE extname = 'postgis'`. If PostGIS extension is missing on the hosted database, `/ready` fails with `503` (`postgis: 'DOWN'`).
- `checkWorker`: executes `SELECT 1 FROM background_jobs LIMIT 1` (verifies migrations applied) and returns `workerEngine.getHealthCheckState()` (`OK` when heartbeat <= 20s old, otherwise `DEGRADED`). Notice `/ready` returns `200` even if `worker` is `DEGRADED` during the first initial tick, so Render health checks won't falsely kill startup.

### 10. Database Connection Pooling (`pool.ts`)
- **Evidence:** [backend/src/db/pool.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/db/pool.ts#L10-L21)
- Creates `pg.Pool({ connectionString: databaseUrl, max: 15, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 })`.
- `max: 15` is safe for a single Render instance against Render Postgres, Supabase, or Neon (all support 15+ pooled connections).
- `connectionTimeoutMillis: 5_000` can occasionally timeout on Neon **scale-to-zero** cold wakes if a Neon compute takes >5s to wake from suspension; keeping Neon compute wake fast or accepting first-request retry is worth noting.

### 11. PostgreSQL & PostGIS Compatibility
- **Evidence:** [0001_...up.sql](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/db/migrations/0001_batch01_core_geography_and_infrastructure.up.sql#L1-L60), [0008_...up.sql](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/db/migrations/0008_batch08_citizen_profiles_and_quick_emergency.up.sql#L1-L77)
- Uses extensions `pgcrypto` and `postgis`, `MultiPolygon` / `Point` SRID `4326` geometry columns, GiST spatial indexes, and `ST_X` / `ST_Y` / `ST_GeomFromText`.
- Fully compatible with PostgreSQL 16 and PostgreSQL 17 + PostGIS 3.4+. Requires superuser/owner privilege on initial extension enablement (`CREATE EXTENSION IF NOT EXISTS pgcrypto; CREATE EXTENSION IF NOT EXISTS postgis;`).

### 12. Migration Files Actually Present (Including `0008`)
- **Evidence:** `backend/src/db/migrations/` directory listing:
  - `0001_batch01_core_geography_and_infrastructure.{up,down}.sql`
  - `0002_batch02_identity_rbac_and_config.{up,down}.sql`
  - `0003_batch03_preparedness_and_shelters.{up,down}.sql`
  - `0004_batch04_alerts_and_localization.{up,down}.sql`
  - `0005_batch05_distress_and_incidents.{up,down}.sql`
  - `0006_batch06_prioritization_resources_assignments.{up,down}.sql`
  - `0007_batch07_sync_notifications_and_analytics.{up,down}.sql`
  - `0008_batch08_citizen_profiles_and_quick_emergency.{up,down}.sql` (**Present and active**)

### 13. Migration Ordering & Execution Requirements
- **Evidence:** [backend/src/db/migrate.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/db/migrate.ts#L19-L55), [backend/src/db/cli.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/db/cli.ts#L14-L47)
- `loadMigrations()` sorts `*.up.sql` lexicographically (`0001` through `0008`).
- `cli.ts` validates full backend `EnvSchema` via `loadConfig()`, so running `npm run db:migrate -w @orbitra/backend` requires `DATABASE_URL`, `SESSION_SECRET` (>= 32 chars), and `GUEST_TOKEN_HMAC_KEY` (>= 32 chars) even for DB CLI execution (when `NODE_ENV !== 'test'`).
- `npm run db:migrate -w @orbitra/backend` invokes `tsx src/db/cli.ts up`, requiring `tsx` (a `devDependency` of `@orbitra/backend`) and `src/db/migrations/*.sql`.

### 14. Seed Script Behaviour & Production Safety
- **Evidence:** [backend/src/db/seed.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/db/seed.ts#L1-L200)
- `npm run db:seed -w @orbitra/backend` runs:
  - `seedTamilNaduDemoGeography`: Upserts `TN` region, all Tamil Nadu districts/localities, and a placeholder district boundary polygon marked `PENDING_LICENSING_DO_NOT_USE_PROD`.
  - `seedRbacAndPlatformConfig`: Idempotently seeds `PRIMARY_ROLES`, `PERMISSION_DEFINITIONS`, `role_permissions`, and `system_configurations` (`AI_ENABLED=false`, `SMS_ENABLED=false`, etc.). **Required for auth/RBAC to function.**
  - `seedPreparednessAndShelters`: Inserts only one `'seed-curator@orbitra.invalid'` row with `'DEACTIVATED_SEED_ACCOUNT'` and `account_status = 'DEACTIVATED'`, plus sample guides/shelters.
  - `seedAlertSources`, `seedRequestCategories`, `seedResourceCategories`: Reference catalogs **required** by distress submission FK/category checks and alert/resource workflows.
- **Safety finding:** `seed.ts` **does not create any active user accounts or usable passwords**, so running it in production will **not** introduce insecure backdoor accounts. **However**, because zero active staff/admin users exist after seeding, the first `ADMINISTRATOR` must be created out-of-band before signing in to `orbitra-administrator`. Also note the synthetic boundary polygon should be replaced with licensed GIS boundaries before any spatial exposure feature is enabled.

### 15. Required Production Environment Variables (`env.ts`)
- **Evidence:** [backend/src/config/env.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/config/env.ts#L9-L83)
- Outside `NODE_ENV=test`, `EnvSchema` requires:
  - `DATABASE_URL` (non-empty)
  - `SESSION_SECRET` (`min(32)`)
  - `GUEST_TOKEN_HMAC_KEY` (`min(32)`)
- Required for Render + 5 Vercel portals:
  - `NODE_ENV=production`
  - `HOST=0.0.0.0`
  - `APP_ORIGIN` (valid URL, e.g., `https://orbitra-citizen.vercel.app`)
  - `ALLOWED_ORIGINS` (comma-separated URLs of all 5 portals)
  - `COOKIE_SECURE=true` (also defaults to `NODE_ENV === 'production'` in `app.ts:195`)
  - `AI_ENABLED=false`, `SMS_ENABLED=false`, `EXTERNAL_ALERT_AUTO_PUBLISH=false`
  - `DEFAULT_LOCALE=ta`, `LOG_LEVEL=info`

### 16. Missing or Incorrectly Named Environment Variables
- **Evidence:** [backend/src/config/env.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/config/env.ts), [vercel.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/vercel.ts#L3)
- No variable mismatches in backend code itself.
- **Vercel / Render Integration Gap:** Root `vercel.ts` reads `ORBITRA_BACKEND_URL` at Vercel build time, and all 5 created Vercel projects currently have `VITE_API_BASE_URL=/api/v1` and `VITE_*_URL` set, **but `ORBITRA_BACKEND_URL` is NOT set yet** (because Render is not deployed yet). Until `ORBITRA_BACKEND_URL` is added and all 5 Vercel apps are redeployed, `/api/v1/*` requests on Vercel hit `/index.html` instead of the API.

### 17. `APP_ORIGIN` & `ALLOWED_ORIGINS` Parsing
- **Evidence:** [backend/src/app.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/app.ts#L145-L158)
- `allowedOrigins` starts with `opts.config.APP_ORIGIN`, splits `ALLOWED_ORIGINS` on `,`, trims whitespace, and ignores empty entries.
- `http://localhost:5173..5177` are added **only** when `NODE_ENV === 'development'`, so localhost origins are cleanly excluded in `production`.

### 18. CORS Behaviour for All Five Vercel Portals
- **Evidence:** [backend/src/app.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/app.ts#L162-L184)
- `cors({ origin(origin, cb) { (!origin || allowedOrigins.has(origin)) ? cb(null, true) : cb(null, false); }, credentials: true, allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Correlation-Id', 'Idempotency-Key', 'X-Idempotency-Seal-Key', 'X-Reference-Code', 'Authorization', 'X-Client-Device-Token', 'Last-Event-ID'] })`.
- CORS allows all listed origins cleanly (no wildcard `*` with credentials), and handles non-Origin requests (health checks/cURL). **Note:** Preview deployment URLs on Vercel (`orbitra-citizen-<hash>-joshika0602-5612s-projects.vercel.app`) will be rejected by CORS unless accessed via the same-origin `/api` rewrite in `vercel.ts`!

### 19. Secure Cookie, `SameSite`, Domain & Cross-Origin Session Behaviour (CRITICAL)
- **Evidence:** [authRouter.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/modules/auth/authRouter.ts#L111-L161), [citizensRouter.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/modules/citizens/citizensRouter.ts#L93-L99), [rbacGuard.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/modules/auth/rbacGuard.ts#L17-L228), [vercel.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/vercel.ts#L1-L16), [client.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/frontend/src/api/client.ts#L3-L61)
- Both login routers set cookie `orb_sid` with:
  - `httpOnly: true`
  - `secure: deps.cookieSecure` (`true` when `NODE_ENV === 'production'` or `COOKIE_SECURE=true`)
  - `sameSite: 'lax'`
  - `path: '/api/v1'`
  - No explicit `domain` (host-only cookie)
- **Why CORS Alone FAILS on Cross-Origin Vercel → Render:**
  - `*.vercel.app` and `*.onrender.com` are both on the browser Public Suffix List (distinct registrable sites).
  - Browsers classify cross-origin `fetch(..., { credentials: 'include' })` from `https://orbitra-citizen.vercel.app` directly to `https://<app>.onrender.com` as **cross-site**.
  - Because `orb_sid` uses **`sameSite: 'lax'`** (not `'none'`), browsers **refuse** to attach `orb_sid` on cross-site `fetch`/`XHR` calls (and refuse to store cross-site `Set-Cookie` on API responses), breaking `/auth/session`, `/auth/login`, `/citizens/*`, and every authenticated portal endpoint even when CORS headers pass!
  - Changing `sameSite` to `'none'` would still face third-party cookie blocking in Safari ITP, Firefox ETP, and strict Chrome profiles.
- **How `vercel.ts` + `VITE_API_BASE_URL=/api/v1` Resolves This (Once Configured):**
  - When `ORBITRA_BACKEND_URL` is set on the 5 Vercel projects and deployed, `vercel.ts` proxies `/api/(.*)` → `${ORBITRA_BACKEND_URL}/api/$1` under each portal's own origin (`https://orbitra-*.vercel.app/api/v1/...`).
  - To the browser, `orb_sid` becomes a **first-party host-only cookie** on each portal's own origin (`https://orbitra-citizen.vercel.app`, `https://orbitra-volunteer.vercel.app`, etc.), so `sameSite: 'lax'`, `httpOnly: true`, `secure: true`, `path: '/api/v1'`, and `X-CSRF-Token` all work natively with zero third-party cookie blocking, **and** session cookies are naturally isolated per portal origin (fixing sibling-portal cookie bleed that happened on shared `localhost`!).
- **CSRF Protection Check:** `rbacGuard.ts` checks `X-CSRF-Token` against both DB `csrfTokenHash` and HMAC `deriveSessionCsrfToken(sessionSecret, rawSid)` on `POST/PATCH/PUT/DELETE`. Fully compatible with same-origin Vercel rewrites.

### 20. `SESSION_SECRET` & `GUEST_TOKEN_HMAC_KEY` Rotation Implications
- **Evidence:** [passwordCrypto.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/modules/auth/passwordCrypto.ts#L25-L38), [rbacGuard.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/modules/auth/rbacGuard.ts#L164-L208), [guestTokens.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/modules/auth/guestTokens.ts#L15-L29), [distressRouter.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/modules/distress/distressRouter.ts#L164-L285)
- **`SESSION_SECRET`:** `user_sessions.token_hash` uses plain `sha256Hex(rawSid)`, **but** `csrfToken` is derived via `HMAC-SHA256(SESSION_SECRET, "orb_csrf:" + rawSid)` and re-derived on every mutating request in `rbacGuard.ts:202`. Rotating `SESSION_SECRET` immediately breaks `POST`/`PATCH`/`DELETE` for existing sessions (`403 CSRF_INVALID`) until users log out and sign back in (max 24h).
- **`GUEST_TOKEN_HMAC_KEY`:** Single active key with **zero multi-key / key-version fallback**. Rotating `GUEST_TOKEN_HMAC_KEY` immediately invalidates **all** existing guest tracking secrets (valid up to 90–180 days per `guestTokenLifecycle.ts`), locking out citizens from `/track` until a regional Coordinator manually reissues their tracking token. **Operational rule:** Generate once with a 32-byte CSPRNG before launch and treat as long-lived; do not rotate casually without an operational reissue plan.

### 21. Database SSL Requirements
- **Evidence:** [backend/src/db/pool.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/db/pool.ts#L10-L16)
- `pg.Pool` relies solely on `DATABASE_URL` URL parameters (`?sslmode=require` or `?sslmode=verify-full`) with no programmatic `ssl` override.
- Works cleanly with **Neon** (valid trusted TLS CA) and **Render Internal Postgres URL** (private VPC). For providers using self-signed pooler certificates (some external Render/Supabase pooler configurations), `pg` may throw TLS certificate verification errors unless `?sslmode=verify-full` with CA or verified TLS endpoint is used.

### 22. Pooled vs. Direct Database Connections
- **Evidence:** [backend/src/db/pool.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/db/pool.ts), [backend/src/modules/audit/workerEngine.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/modules/audit/workerEngine.ts#L113-L140), [0001..0008.up.sql]
- Application uses standard transactional SQL, row-level `FOR UPDATE SKIP LOCKED`, and `pg.Pool` (`max: 15`) without session-level `LISTEN/NOTIFY` or prepared statement pinning across transactions (Kysely emits parameterized queries cleanly).
- Compatible with **PgBouncer transaction pooling** (e.g. Neon pooled endpoint / Supabase Supavisor port 6543) for runtime, **while DDL migrations (`0001`–`0008`) should run over a direct connection** (port 5432 / Neon direct URL) to avoid advisory lock or DDL pooler issues.

### 23. Background Worker Startup & Lifecycle
- **Evidence:** [backend/src/server.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/server.ts#L73-L79), [backend/src/modules/audit/workerEngine.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/modules/audit/workerEngine.ts#L82-L309)
- `server.ts` starts `workerEngine.start(10_000)` in-process (runs immediately on boot, then every 10s, using `SKIP LOCKED` + 60s lease recovery). Handles audit outbox draining, job execution, alert expiry, idempotency/session cleanup, and 90-day distress PII anonymization. Gracefully stops on `SIGINT`/`SIGTERM`.
- **Render warning:** Do **not** run on Render Free tier (which sleeps after 15 minutes of inactivity, halting background audit/anonymization/expiration ticks) and do **not** scale horizontally above 1 instance while `AdaptiveDualKeyRateLimiter` and `SseEventBus` are process-local in-memory structures.

### 24. Render Deployment Compatibility
- **Evidence:** [backend/package.json](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/package.json), [backend/src/server.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/server.ts), [backend/src/app.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/app.ts)
- Compatible with Render Web Service (Node 22+, native `argon2` build supported on Render Linux containers).
- **Proxy Limitation Found:** `app.ts` does **not** set `app.set('trust proxy', 1)` (or `2` when fronted by Vercel Edge + Render Proxy). Without `trust proxy`, `req.ip` passes the reverse proxy IP into `AdaptiveDualKeyRateLimiter` (`authRouter.ts:48`, `citizensRouter.ts:59,122`, `distressRouter.ts:117,270,478`), applying the single `/24` subnet rate limit (`120` req/min with device token, `30` req/min without) across **all users globally**.

### 25. PWA-to-Backend API URL Configuration & Offline Compatibility
- **Evidence:** [frontend/src/api/client.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/frontend/src/api/client.ts#L3-L61), [packages/shared-config/src/viteBase.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/packages/shared-config/src/viteBase.ts#L20-L76), [vercel.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/vercel.ts#L5-L15), [PublicAlertsPanel.tsx](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/frontend/src/components/PublicAlertsPanel.tsx#L98-L160)
- `API_BASE_URL` defaults to `'/api/v1'` cleanly (`VITE_API_BASE_URL=/api/v1` set on all 5 Vercel projects).
- Workbox service worker marks auth, citizens, coordinator, admin, incidents, resources, inventory, teams, assignments, notifications, analytics, distress mutations (`POST /api/v1/distress-requests`), and tracking (`track`) as **`NetworkOnly`**, preserving offline honesty (`orbitraOfflineDb` IndexedDB outbox + `syncEngine`) without serving stale authenticated responses.
- `vercel.ts` adds `noCache, mustRevalidate` on `/sw.js`.
- **SSE Proxy Consideration:** `PublicAlertsPanel.tsx` opens `fetch('/api/v1/events')` for SSE and automatically falls back to `/api/v1/events/poll` every 15s (`setInterval`) if the stream closes or errors — which handles Vercel external rewrite streaming timeout limits gracefully without breaking alert updates.

### 26. Hardcoded `localhost` or Development-Only Strings That Could Reach Production
- **Evidence:**
  - `RoleLoginPage.tsx:238`: Hardcodes `"on localhost"` in a user-facing banner (`"This browser currently holds a ... session (...) on localhost."`) when a different role cookie exists — purely cosmetic UI copy (minor warning, non-blocking).
  - `packages/shared-config/src/portalUrls.ts`: Defaults to `http://localhost:5173..5177` ONLY if `VITE_*_URL` env vars are absent AND hostname does not end with `.orbitra.in`. Mitigated because all 6 `VITE_*` vars are already configured on the 5 Vercel projects (`https://orbitra-*.vercel.app`).
  - `backend/src/db/seed.ts`: Demo placeholder polygon `PENDING_LICENSING_DO_NOT_USE_PROD` is inserted into `geographic_boundaries`.
  - `backend/src/app.ts:154-158`: Localhost CORS allowlist is strictly gated to `NODE_ENV === 'development'`.

### 27. Production Logging & Sensitive-Data Redaction
- **Evidence:** [backend/src/lib/logger.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/lib/logger.ts#L8-L77), [backend/src/middleware/requestLogger.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/middleware/requestLogger.ts#L8-L25), [backend/src/middleware/errorHandler.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/middleware/errorHandler.ts#L85-L100)
- `createRequestLoggerMiddleware` logs `correlationId`, `method`, `route: req.path` (not query string), `statusCode`, `durationMs`, and `req.headers`. Does **not** log `req.body` or `res.body`.
- `PINO_REDACTION_PATHS` redacts `req.headers.cookie`, `req.headers.authorization`, `req.headers["x-csrf-token"]`, `req.headers["x-reference-code"]`, `req.headers["x-idempotency-seal-key"]`, `res.headers["set-cookie"]`, plus PII/secret keys (`phone`, `email`, `contactPhone`, `contactName`, `addressText`, `notes`, `password`, `resetToken`, `trackingSecret`, `csrfToken`, `sealKey`, etc.).
- Unhandled 500 errors log only `correlationId`, `route`, `method`, `errorName` (no stack trace/DB string returned to clients).
- **Minor gap:** `landmarkText` is redacted at top-level only (`'landmarkText'`), not `'*.landmarkText'` (though request bodies are never passed to the request logger).

### 28. Database Migration & Backup Safety
- **Evidence:** `backend/src/db/migrations/0001..0008.{up,down}.sql`, [backend/src/db/migrate.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/db/migrate.ts)
- Migrations are tracked via checksums (`schema_migrations`) and run sequentially forward (`0001`–`0008`).
- Managed Postgres backups (Neon Point-in-Time Restore / Render Postgres automated daily snapshots) must be enabled **before** running future migrations (`0009+`), and schema upgrades must use direct DB connections (not PgBouncer) before code rollouts.

### 29. Existing Security Restrictions (AI, SMS & External Alert Publishing)
- **Evidence:** [backend/src/config/env.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/config/env.ts#L20-L69), [backend/src/config/aiGuardrail.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/config/aiGuardrail.ts), [backend/src/server.ts](file:///C:/Users/Joshika/.gemini/antigravity/scratch/Orbitra/backend/src/server.ts#L45-L54)
- `EnvSchema` causes **hard startup failure** if `SMS_ENABLED=true` or `EXTERNAL_ALERT_AUTO_PUBLISH=true`.
- `AI_ENABLED` defaults to `false`; even if enabled later, `assertAiGuardrail` enforces `humanReviewRequired` and blocks `FORBIDDEN_AI_PII_FIELDS`.

---

## 2. Verified Render Service Settings

| Render Setting | Verified Value |
|---|---|
| **Service Type** | Web Service (Node 22+ / Always-On plan recommended) |
| **Root Directory** | *(blank / repository root `.`)* |
| **Build Command** | `npm ci --include=dev && npm run build -w @orbitra/shared && npm run build -w @orbitra/backend` |
| **Start Command** | `npm run start -w @orbitra/backend` |
| **Health Check Path** | `/api/v1/health/ready` |
| **Auto-Deploy Branch** | `main` |

### Exact Required Backend Environment Variables

```env
NODE_ENV=production
HOST=0.0.0.0
DATABASE_URL=postgresql://<user>:<password>@<host>/<db>?sslmode=require
SESSION_SECRET=<64-hex-or-min-32-char-CSPRNG>
GUEST_TOKEN_HMAC_KEY=<different-64-hex-or-min-32-char-CSPRNG>
COOKIE_SECURE=true
APP_ORIGIN=https://orbitra-citizen.vercel.app
ALLOWED_ORIGINS=https://orbitra-citizen.vercel.app,https://orbitra-volunteer.vercel.app,https://orbitra-coordinator.vercel.app,https://orbitra-responder.vercel.app,https://orbitra-administrator.vercel.app
AI_ENABLED=false
SMS_ENABLED=false
EXTERNAL_ALERT_AUTO_PUBLISH=false
LOG_LEVEL=info
DEFAULT_LOCALE=ta
```

*(Omit `PORT` or allow Render's injected `PORT`.)*

---

## 3. Database Provider Compatibility & Migration Steps

- **Compatible Providers:** Neon PostgreSQL 16/17 (with `postgis` enabled), Supabase PostgreSQL (with `postgis` enabled), or Render Managed Postgres with PostGIS installed.
- **Required Extensions:** `CREATE EXTENSION IF NOT EXISTS pgcrypto;` and `CREATE EXTENSION IF NOT EXISTS postgis;` (executed in `0001_batch01_core_geography_and_infrastructure.up.sql`).
- **Migration & Seed Execution (run against direct DB URL, not pooled PgBouncer if pooler restricts DDL):**
  ```powershell
  $env:DATABASE_URL="postgresql://<direct-user>:<password>@<host>/<db>?sslmode=require"
  $env:SESSION_SECRET="<32+-char-secret>"
  $env:GUEST_TOKEN_HMAC_KEY="<32+-char-hmac-key>"
  npm.cmd run db:migrate -w @orbitra/backend
  npm.cmd run db:seed -w @orbitra/backend
  ```
- **Is Seeding Required?** **Yes** for reference tables (`roles`, `permissions`, `role_permissions`, `system_configurations`, `regions`, `districts`, `localities`, `request_categories`, `resource_categories`, `alert_sources`), without which login RBAC checks and distress/resource forms will fail. Safe for production because `seed.ts` inserts zero active users (`seed-curator@orbitra.invalid` is `DEACTIVATED`).

---

## 4. Production Blockers, Warnings & Security Risks

### Production Blockers (Must Address Before Live Launch)
1. **`ORBITRA_BACKEND_URL` Not Yet Set on Vercel Portals:** Without `ORBITRA_BACKEND_URL` set in Vercel env vars + redeploy, all 5 Vercel portals cannot proxy `/api/v1/*` and `SameSite=Lax` cookies forbid direct cross-site `*.vercel.app` → `*.onrender.com` authentication.
2. **Missing `trust proxy` Setting in `backend/src/app.ts`:** Causes `AdaptiveDualKeyRateLimiter` to see only the reverse proxy IP (`req.ip`) and share one rate-limit bucket across all users. *(Requires a minor future code fix before real surge traffic.)*
3. **Bootstrap Active Administrator Required:** `db:seed` creates no active admin login; an initial `ADMINISTRATOR` user must be provisioned safely via DB/script before coordinator/volunteer management is usable.
4. **Vercel `ssoProtection` Currently Enabled:** `ssoProtection: all_except_custom_domains` blocks unauthenticated public users on `https://orbitra-citizen.vercel.app` unless disabled or custom domains are attached.
5. **Unverified Legal/GIS Prerequisites for Real Public Data:** Real DPDP compliance review and licensed GIS boundary replacement (`PENDING_LICENSING_DO_NOT_USE_PROD` in `seed.ts`) remain pending per ORBITRA governance decisions.

### Warnings & Security Risks
- **Rotating `GUEST_TOKEN_HMAC_KEY` Invalidates All Active Guest Tracking Links:** Single-key HMAC verification without fallback key-ID (`guestTokens.ts`).
- **Rotating `SESSION_SECRET` Invalidates Active CSRF Tokens:** Forces logged-in users to re-authenticate.
- **Single-Instance Limit:** In-memory `AdaptiveDualKeyRateLimiter` and `SseEventBus` require scaling = **1 Render instance** (and an always-on instance rather than Free tier sleep) until moved to shared Redis/PubSub if multi-instance scaling is needed later.
- **Cosmetic UI Text:** `RoleLoginPage.tsx:238` displays `"on localhost"` in the cross-role session warning banner.
- **SSE Rewrite Fallback:** Vercel external `/api` rewrites may close long-lived SSE streams after edge timeout windows; clients safely degrade to 15s polling (`/api/v1/events/poll`).

---

## 5. Pre-Go-Live Deployment Prerequisites Checklist

1. Provision hosted PostgreSQL 16/17 + verify `postgis` & `pgcrypto` extensions are enabled.
2. Run `db:migrate` (`0001`–`0008`) and `db:seed` against the direct `DATABASE_URL`.
3. Bootstrap one real `ADMINISTRATOR` account with a strong Argon2id password hash (`users`, `user_roles`, `staff_profiles`).
4. Deploy `@orbitra/backend` on an always-on Render Web Service using the verified Build/Start/Env configuration above and confirm `GET https://<render-url>/api/v1/health/ready` returns `200` with `status: "OK"`.
5. Set `ORBITRA_BACKEND_URL=https://<render-url>` on all 5 Vercel projects and trigger production redeploys so `vercel.ts` activates same-origin `/api/*` proxying (keeping `SameSite=Lax` + `HttpOnly` cookies intact).
6. Disable Vercel Deployment Protection (`ssoProtection`) on `orbitra-citizen` (or attach custom domains) once ready for public testing.
7. *(Recommended small code follow-up before surge traffic)* Add `app.set('trust proxy', 1)` (or `2` behind Vercel+Render) in `app.ts` and remove `"on localhost"` wording in `RoleLoginPage.tsx:238`.
