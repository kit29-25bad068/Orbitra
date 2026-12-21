# ORBITRA

**Networked Emergency Response & Action Mobilization**  
*Connect • Inform • Protect*

ORBITRA is a multi-portal, offline-resilient disaster coordination and citizen emergency response platform built with a five-portal PWA architecture, a modular-monolith TypeScript/Express backend, and PostgreSQL + PostGIS spatial storage.

> ⚠️ **Academic Prototype Disclaimer**  
> This repository is built for academic demonstration and validation. Public live citizen data collection requires formal Indian DPDP legal/privacy approval and licensed operational GIS boundaries prior to production operation. Development geography includes synthetic boundary placeholders excluded from production lookups.

---

## Live Portal Topology (5 Independent PWAs)

| Portal | Workspace | Role Scope | Live Production URL | Local Dev Port |
|---|---|---|---|---|
| **Citizen Portal** | `@orbitra/citizen` | Public Quick Emergency, Guest Tracking, Optional Citizen Account, Alerts, Shelters, Preparedness, Family Card | https://orbitra-citizen.vercel.app | `http://localhost:5173` |
| **Volunteer Portal** | `@orbitra/volunteer` | Volunteer Application (`PENDING_VERIFICATION` gate), Verification Status, Verified Task Participation, Notifications | https://orbitra-volunteer.vercel.app | `http://localhost:5174` |
| **Coordinator Portal** | `@orbitra/coordinator` | Distress Triage, Incident Management, Two-Person Alert Approval, Volunteer Verification, Resource & Dispatch Ops | https://orbitra-coordinator.vercel.app | `http://localhost:5175` |
| **Field Responder Portal** | `@orbitra/responder` | Assigned Field Operations, Offline Conflict-Preserving Updates, Completion Outcomes | https://orbitra-responder.vercel.app | `http://localhost:5176` |
| **Administrator Portal** | `@orbitra/administrator` | User & Region Governance, RBAC, Admin-Assisted Citizen Recovery, Analytics, Retention & Purge, Audit Logs | https://orbitra-administrator.vercel.app | `http://localhost:5177` |

All five portals run as standalone Vite PWAs (with Workbox service workers, IndexedDB offline storage, and 6-language i18n support: `ta`, `en`, `hi`, `kn`, `ml`, `te`) and proxy `/api/*` requests to the shared `@orbitra/backend` service (`HOST` / `PORT` `4000` locally, Render Web Service in deployment).

---

## Key Capabilities

- **Quick Emergency Without Mandatory Login:** Citizens can report an emergency immediately as a guest with fresh browser GPS capture, interactive Leaflet + OpenStreetMap pin selection, manual fallback, optional Web Speech API voice-to-text, and cryptographic HMAC guest tracking (`/track`) — while offline submissions queue locally in IndexedDB and visibly distinguish queued local state from server confirmation.
- **Optional Citizen Emergency Profile:** Citizens may voluntarily register an account with explicit privacy consent, maintain household context, save Home/Workplace/other map-pinned locations (strictly separated from live GPS), inspect live redacted status of their own submitted reports, and request administrator-assisted account recovery.
- **Coordinator Command & Two-Person Alert Governance:** Region-scoped triage, relative-append distress updates, incident linking, two-person public alert approval workflow, verified volunteer gating, resource/inventory tracking, team dispatch, and conflict resolution.
- **Security & Guardrails:** Argon2id password hashing, `HttpOnly` `SameSite=Lax` cookie sessions, CSRF protection (`X-CSRF-Token`), bounded proxy trust (`TRUST_PROXY_HOPS`), dual-key adaptive rate limiting, immutable `audit_outbox` logging, `[SIMULATED]` exercise isolation (`is_simulated`), and locked safety flags (`AI_ENABLED=false`, `SMS_ENABLED=false`, `EXTERNAL_ALERT_AUTO_PUBLISH=false`).

---

## Architecture & Repository Layout

```text
Orbitra/
├── apps/
│   ├── citizen/            # @orbitra/citizen standalone Vite PWA
│   ├── volunteer/          # @orbitra/volunteer standalone Vite PWA
│   ├── coordinator/        # @orbitra/coordinator standalone Vite PWA
│   ├── responder/          # @orbitra/responder standalone Vite PWA
│   └── administrator/      # @orbitra/administrator standalone Vite PWA
├── packages/
│   ├── shared/             # @orbitra/shared — Zod contracts, RBAC permissions, domain types
│   ├── shared-config/      # @orbitra/shared-config — Tailwind preset, portal URLs, Vite PWA base
│   ├── api-client/         # @orbitra/api-client — Typed API client, IndexedDB outbox & sync engine
│   ├── authentication/     # @orbitra/authentication — AuthProvider & role-scoped login views
│   └── shared-ui/          # @orbitra/shared-ui — Re-exported design system, maps & portal views
├── frontend/               # Shared UI components, Leaflet map/pin pickers, Vitest UI test suite
├── backend/                # @orbitra/backend — Express 5 API, Kysely + pg, workerEngine, SSE bus
│   └── src/db/migrations/  # Forward-only SQL migrations (0001–0008)
├── docs/                   # Phase 0–10 architecture, PRD, security, DB, and completion reports
└── vercel.ts               # Shared Vercel /api/* rewrite + no-store + service worker headers
```

### Tech Stack

- **Frontend:** React 19, TypeScript 5.8, Vite 6, Tailwind CSS, `vite-plugin-pwa` (Workbox), Leaflet
- **Backend:** Node.js (`>=22.0.0`), Express 5, TypeScript, Kysely, `pg`, Argon2id, Helmet, Pino, Zod v4
- **Database:** PostgreSQL 16 / 17 + PostGIS (`pgcrypto` + `postgis`)
- **Testing & Quality:** Vitest, Testing Library, Supertest, ESLint 9

---

## Local Development Setup

### Prerequisites

- **Node.js** `>=22.0.0` and **npm** `>=10.0.0`
- **PostgreSQL 16 or 17** with **PostGIS** and `pgcrypto` extensions enabled

### 1. Install Dependencies & Build Shared Contracts

```powershell
npm install
npm run build -w @orbitra/shared
```

### 2. Configure Environment Variables

Set the required backend variables (or configure them in your shell before running backend commands):

```powershell
$env:NODE_ENV="development"
$env:PORT="4000"
$env:HOST="127.0.0.1"
$env:DATABASE_URL="postgresql://<user>:<password>@localhost:5432/<db>"
$env:SESSION_SECRET="<32+-char-random-secret>"
$env:GUEST_TOKEN_HMAC_KEY="<32+-char-random-secret>"
$env:APP_ORIGIN="http://localhost:5173"
$env:ALLOWED_ORIGINS="http://localhost:5173,http://localhost:5174,http://localhost:5175,http://localhost:5176,http://localhost:5177"
$env:AI_ENABLED="false"
$env:SMS_ENABLED="false"
$env:EXTERNAL_ALERT_AUTO_PUBLISH="false"
```

### 3. Run Database Migrations, Baseline Seed & Initial Admin Bootstrap

```powershell
npm run db:migrate -w @orbitra/backend
npm run db:seed -w @orbitra/backend
npm run admin:bootstrap -w @orbitra/backend
```

- `db:migrate` applies forward-only checksum-verified migrations `0001`–`0008`.
- `db:seed` populates roles, 36 RBAC permissions, Tamil Nadu regions & all 38 districts, categories, preparedness guides, and sample demo shelters without creating any active user accounts.
- `admin:bootstrap` interactively provisions the first `ACTIVE` `ADMINISTRATOR` account (and refuses if one already exists).

### 4. Start the Backend & Portal Dev Servers

```powershell
# Shared backend API (http://127.0.0.1:4000)
npm run dev -w @orbitra/backend

# Run one or more portal apps (each proxies /api -> http://127.0.0.1:4000)
npm run dev -w @orbitra/citizen -- --port 5173
npm run dev -w @orbitra/volunteer -- --port 5174
npm run dev -w @orbitra/coordinator -- --port 5175
npm run dev -w @orbitra/responder -- --port 5176
npm run dev -w @orbitra/administrator -- --port 5177
```

---

## Verification Scripts

```powershell
npm run lint                         # ESLint across the monorepo
npm run typecheck                    # Shared build + TypeScript checks across backend, frontend & all 5 apps
npm run test -w @orbitra/shared      # Shared Zod contract & utility tests
npm run test -w @orbitra/frontend    # Frontend UI & Vitest regression tests
npm run test -w @orbitra/backend     # Backend API tests (5 suites require live PostgreSQL + PostGIS via DATABASE_URL)
npm run build                        # Full production build across shared, backend, frontend & all 5 PWAs
```

---

## Deployment & Documentation

For cloud deployment instructions (Vercel 5 portals + Render Web Service + Neon/PostgreSQL + PostGIS), health checks (`/api/v1/health/ready`), and production checklists, see:

- [ORBITRA_RENDER_DEPLOYMENT_GUIDE.md](./ORBITRA_RENDER_DEPLOYMENT_GUIDE.md)
- [ORBITRA_PRODUCTION_BLOCKER_REMEDIATION_REPORT.md](./ORBITRA_PRODUCTION_BLOCKER_REMEDIATION_REPORT.md)
- [ORBITRA_CITIZEN_EMERGENCY_PROFILE_IMPLEMENTATION_COMPLETION_REPORT.md](./ORBITRA_CITIZEN_EMERGENCY_PROFILE_IMPLEMENTATION_COMPLETION_REPORT.md)
- [docs/FIVE_PORTAL_ARCHITECTURE_AND_DEPLOYMENT.md](./docs/FIVE_PORTAL_ARCHITECTURE_AND_DEPLOYMENT.md)
