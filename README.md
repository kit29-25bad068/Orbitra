# ORBITRA

> **"Connect • Inform • Protect"**

[![React](https://img.shields.io/badge/React-19.1-61DAFB?style=flat&logo=react&logoColor=000)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8_Strict-3178C6?style=flat&logo=typescript&logoColor=fff)](https://www.typescriptlang.org/)
[![Express](https://img.shields.io/badge/Express-5.1_API-25263A?style=flat&logo=express&logoColor=fff)](https://expressjs.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL_16%2F17-PostGIS_3.4-336791?style=flat&logo=postgresql&logoColor=fff)](https://postgis.net/)
[![Live Portals](https://img.shields.io/badge/Live_Portals-5_Vercel_PWAs-239B73?style=flat&logo=vercel&logoColor=fff)](https://orbitra-citizen.vercel.app)
[![Languages](https://img.shields.io/badge/Locales-6_Languages_(ta%2Fen%2Fhi%2Fkn%2Fml%2Fte)-6257D9?style=flat)](#)
[![Offline Tests](https://img.shields.io/badge/Automated_Tests-75_Offline_Passed_(+10_DB_Gated)-success?style=flat)](#quality-gates--automated-testing)
[![Safety](https://img.shields.io/badge/Guardrails-AI_Off_%E2%80%A2_Two--Person_Alerts-4789D8?style=flat)](#safety-guardrails--academic-prototype-notice)
[![License](https://img.shields.io/badge/License-MIT-gray?style=flat)](LICENSE)

**ORBITRA** (*Networked Emergency Response & Action Mobilization*) is an offline-resilient, multi-portal disaster coordination and emergency response platform uniting citizens, volunteers, regional coordinators, field responders, and administrators on a shared, audit-logged operational backbone.

🌐 **Primary Citizen Portal:** [https://orbitra-citizen.vercel.app](https://orbitra-citizen.vercel.app)

ORBITRA avoids unverified automation and dark patterns: emergency intake requires **no mandatory login**, offline reports are **never falsely marked as transmitted**, alerts require **two-person authorization**, and `AI_ENABLED`, `SMS_ENABLED`, and external alert auto-publishing remain strictly disabled by default.

---

## 🌐 Five Independent Portal Websites

| Portal | Workspace | Live Production URL | Local Dev Port | Core Access Model |
|---|---|---|---|---|
| **Citizen Portal** | `@orbitra/citizen` | [orbitra-citizen.vercel.app](https://orbitra-citizen.vercel.app) | `http://localhost:5173` | Public guest emergency + optional citizen account |
| **Volunteer Portal** | `@orbitra/volunteer` | [orbitra-volunteer.vercel.app](https://orbitra-volunteer.vercel.app) | `http://localhost:5174` | Self-registration (`PENDING_VERIFICATION` gate) + login |
| **Coordinator Portal** | `@orbitra/coordinator` | [orbitra-coordinator.vercel.app](https://orbitra-coordinator.vercel.app) | `http://localhost:5175` | Role-enforced regional command login |
| **Field Responder Portal** | `@orbitra/responder` | [orbitra-responder.vercel.app](https://orbitra-responder.vercel.app) | `http://localhost:5176` | Role-enforced mobile field dispatch login |
| **Administrator Portal** | `@orbitra/administrator` | [orbitra-administrator.vercel.app](https://orbitra-administrator.vercel.app) | `http://localhost:5177` | Bootstrapped/provisioned governance login |

All five applications compile into standalone Progressive Web Apps (`apps/*/dist/`) and communicate with the shared `@orbitra/backend` Express API through same-origin `/api/*` rewrites ([vercel.ts](vercel.ts)) with `HttpOnly` `SameSite=Lax` cookies and `X-CSRF-Token` validation.

---

## 🌟 Core Highlights & Architectural Features

### 1. 🆘 Guest-First Quick Emergency & Sealed Offline Queue
- **Zero-Barrier Reporting (`/quick-emergency`, `/report`):** Anyone can submit a distress request without creating an account, logging in, or waiting for registration.
- **Explicit Location Provenance:** Requests fresh device GPS coordinates on submission (`LIVE_GPS` with accuracy & timestamp), offers an interactive Leaflet + OpenStreetMap pin picker across Tamil Nadu districts (`MANUAL_ENTRY`), and strictly separates saved Home/Workplace addresses from current live position.
- **Optional Voice-to-Text Input:** Browser-native Web Speech API dictation produces an editable transcript for manual review (no raw audio uploads, no Gemini/LLM dependencies).
- **Honest Offline Queuing:** Unsent offline reports are queued in IndexedDB with idempotency keys and AES-256-GCM sealed guest recovery, while UI banners distinguish `Saved locally / Waiting to send` from `Server Confirmed`.
- **Cryptographic Guest Tracking (`/track`):** Returns an HMAC-verified guest tracking secret for redacted live status checks and guest relative-append updates.

### 2. 🛡️ Optional Citizen Emergency Profile & Device-Only Family Card
- **Voluntary Registration & Profile (`/citizen-register`, `/citizen-login`, `/account`):** Citizens may optionally create an account with Argon2id password hashing, explicit privacy consent tracking, household size/residence type, and saved map-pinned locations (`/account/locations`).
- **Ownership-Scoped Live History (`/account/history`):** Authenticated citizens can expand inline live dispatch status and append timelines for their own submitted reports via `GET /api/v1/citizens/me/distress-requests/:requestId` without exposing internal responder notes.
- **Device-Local Family Emergency Card (`/family-card`):** Stored strictly in IndexedDB on the user's browser with zero server synchronization and one-tap deletion.
- **Admin-Assisted Recovery (`/citizen-recovery`):** Honest identity-verified account recovery request workflow without fake OTP/SMS prompts, enforcing password change on next login.

### 3. 🚨 Coordinator Command & Two-Person Alert Governance
- **Relative-Append Distress Triage (`/coordinator`, `/coordinator/incidents`):** Preserves the citizen's original report untouched while coordinators append severity adjustments, verify reports, link/unlink incidents, and manage lifecycle state transitions (`OPEN` → `VERIFIED` → `IN_PROGRESS` → `RESOLVED` → `CLOSED`).
- **Two-Person Alert Publishing (`/coordinator/alerts`):** Regional emergency alerts in 6 languages require separate reviewer approval before publication; live updates stream over SSE (`SseEventBus`) with polling fallback.
- **Resource, Team & Dispatch Operations (`/coordinator/ops`, `/coordinator/map`):** Register equipment resources, manage consumable inventory movements, verify regional volunteers (`VOLUNTEERS_REVIEW`), assemble teams, dispatch `FIELD_RESPONDER` / `VERIFIED` `VOLUNTEER` units, and resolve offline field sync conflicts (`RDM-03`).
- **`[SIMULATED]` Drill Isolation:** Exercise data is isolated via `is_simulated` filtering and visibly badged `[SIMULATED]`, preventing confusion with real emergency records.

### 4. 🔒 Defense-in-Depth Security & Governance
- **7-Dimension RBAC + Regional Scoping:** Enforces role and region boundaries on every endpoint across 5 primary roles and 36 permissions; volunteers remain blocked from operational tasks until coordinator verification (`VERIFIED`).
- **Proxy-Aware Rate Limiting:** Bounded `TRUST_PROXY_HOPS` parsing feeds `AdaptiveDualKeyRateLimiter` across Vercel → Render → Express without trusting spoofed client headers.
- **Audit Outbox & Retention Controls (`/admin/audit`, `/admin/system`):** Writes security denials, role updates, alert approvals, recovery actions, and data retention purges (`dryRun` / `execute`) to `audit_outbox`.
- **Safe First-Admin Bootstrapping:** `seed.ts` creates zero active users; initial admin setup runs once via `admin:bootstrap` (`backend/src/db/bootstrapAdmin.ts`) and locks automatically once an active administrator exists.

---

## 🏛️ Architectural Pipeline

```mermaid
flowchart TD
    Citizen["Citizen / Guest User (6-Language PWA)"]
    --> Intake{"Connection Status & Auth"}

    Intake -->|"Offline"| LocalOutbox["IndexedDB Sealed Outbox (Not Yet Sent)"]
    LocalOutbox -->|"Reconnect Sync"| Proxy

    Intake -->|"Online (Guest or Citizen Session)"| Proxy["Same-Origin /api/* Rewrite (Vercel -> Express 5)"]
    Proxy --> Security["Zod Validation + CSRF + Adaptive Rate Limiter"]
    Security --> CoreDB["PostgreSQL 16/17 + PostGIS 3.4 + audit_outbox"]

    CoreDB --> GuestTrack["Guest HMAC Tracker (/track) & Citizen History"]
    CoreDB --> CoordTriage["Coordinator Triage, Relative Append & Incident Link"]

    CoordTriage --> Dispatch["Resource, Inventory & Team Dispatch (RDM-03 Conflict Safe)"]
    CoordTriage --> AlertGate["Two-Person Alert Approval & 6-Locale Publishing (SSE)"]

    Dispatch --> FieldOps["Field Responder / Verified Volunteer Execution"]
    CoreDB --> AdminGov["Administrator RBAC, User/Region Scope & Recovery Governance"]
```

---

## 📁 Monorepo Structure

```text
Orbitra/
├── apps/
│   ├── citizen/            # @orbitra/citizen — Public Citizen & Quick Emergency PWA (Port 5173)
│   ├── volunteer/          # @orbitra/volunteer — Volunteer Onboarding & Tasks PWA (Port 5174)
│   ├── coordinator/        # @orbitra/coordinator — Regional Command & Dispatch PWA (Port 5175)
│   ├── responder/          # @orbitra/responder — Field Operations PWA (Port 5176)
│   └── administrator/      # @orbitra/administrator — System & RBAC Governance PWA (Port 5177)
├── packages/
│   ├── shared/             # @orbitra/shared — Shared Zod contracts, RBAC codes & constants
│   ├── shared-config/      # @orbitra/shared-config — Tailwind preset, portal URLs & VitePWA config
│   ├── api-client/         # @orbitra/api-client — HTTP client, IndexedDB storage & hybrid sync
│   ├── authentication/     # @orbitra/authentication — Session Context & role-scoped logins
│   └── shared-ui/          # @orbitra/shared-ui — Re-exported components, Leaflet maps & views
├── backend/                # @orbitra/backend — Shared Express 5 API, Kysely + pg & 10s workerEngine
│   └── src/db/migrations/  # Forward-only SQL migrations (0001–0008)
├── frontend/               # Shared UI source modules, design system & Vitest UI suite
├── docs/                   # Phase 0–10 PRDs, architecture, security, DB & completion reports
├── docker-compose.yml      # Local postgis/postgis:16-3.4 database definition
└── vercel.ts               # Shared Vercel /api/* rewrite + no-store + sw.js headers
```

---

## ⚡ Quickstart

### Prerequisites
- **Node.js** `>=22.0.0` and **npm** `>=10.0.0`
- **PostgreSQL 16 or 17** with `postgis` and `pgcrypto` extensions (or Docker with `docker-compose.yml`)

### 1. Clone & Install Dependencies
```bash
git clone https://github.com/kit29-25bad068/Orbitra.git
cd Orbitra
npm install
npm run build -w @orbitra/shared
```

### 2. Start PostgreSQL + PostGIS & Configure Environment
Option A — Start the bundled PostGIS container:
```bash
docker compose up -d db
```
Then copy `.env.example` to `.env` (or export environment variables in your shell) with `DATABASE_URL` and 32+ character secrets for `SESSION_SECRET` and `GUEST_TOKEN_HMAC_KEY`:
```powershell
Copy-Item .env.example .env
```

### 3. Run Migrations, Baseline Seed & Bootstrap First Admin
```powershell
npm run db:migrate -w @orbitra/backend
npm run db:seed -w @orbitra/backend
npm run admin:bootstrap -w @orbitra/backend
```
- `db:migrate`: Applies forward-only checksum-verified migrations `0001`–`0008`.
- `db:seed`: Seeds roles, 36 permissions, Tamil Nadu regions & all 38 districts, categories, preparedness guides, and demo shelter fixtures (creates zero active user accounts).
- `admin:bootstrap`: Interactively creates the initial `ACTIVE` `ADMINISTRATOR` account with Argon2id hashing and audit logging.

### 4. Launch Backend & Portals Locally
```powershell
# Terminal 1 — Shared Express API & background worker (http://127.0.0.1:4000)
npm run dev -w @orbitra/backend

# Launch any combination of the 5 portal apps:
npm run dev -w @orbitra/citizen -- --port 5173
npm run dev -w @orbitra/volunteer -- --port 5174
npm run dev -w @orbitra/coordinator -- --port 5175
npm run dev -w @orbitra/responder -- --port 5176
npm run dev -w @orbitra/administrator -- --port 5177
```

Health check endpoint: `GET /api/v1/health/ready` → verifies API, PostgreSQL, PostGIS, and `workerEngine`.

---

## 🧪 Quality Gates & Automated Testing

Verified monorepo checks:

```powershell
# ESLint across all workspaces (0 errors)
npm run lint

# TypeScript build/noEmit checks across shared, backend, frontend & all 5 apps
npm run typecheck

# Unit & UI tests (no DB required)
npm run test -w @orbitra/shared      # 7/7 tests passed
npm run test -w @orbitra/frontend    # 10/10 files, 26/26 UI tests passed

# Backend test suite (requires live PostgreSQL + PostGIS via DATABASE_URL for full 14-suite run)
npm run test -w @orbitra/backend     # 9/14 mock/static suites (42 tests) pass without DB; 5 suites (10 tests) require live PG16/17 + PostGIS

# Full production builds (shared, backend, frontend & all 5 PWAs with Workbox sw.js)
npm run build
```

---

## 🛡️ Safety Guardrails & Academic Prototype Notice

- **Locked MVP Guardrails:** `AI_ENABLED=false`, `SMS_ENABLED=false`, and `EXTERNAL_ALERT_AUTO_PUBLISH=false` are enforced by backend config validation (`backend/src/config/env.ts`).
- **GIS Safeguard:** The synthetic development polygon (`PENDING_LICENSING_DO_NOT_USE_PROD`) is excluded from production jurisdiction queries and skipped when seeding in `staging`/`production`.
- **Academic Prototype Status:** Do **not** collect real citizen personal data in public operation until formal legal/DPDP privacy approval is completed and licensed operational GIS boundaries are configured.
- **Documentation Index:**
  - [ORBITRA_RENDER_DEPLOYMENT_GUIDE.md](./ORBITRA_RENDER_DEPLOYMENT_GUIDE.md) — Vercel + Render + Neon/PostgreSQL deployment checklist
  - [ORBITRA_PRODUCTION_BLOCKER_REMEDIATION_REPORT.md](./ORBITRA_PRODUCTION_BLOCKER_REMEDIATION_REPORT.md) — Production security & proxy remediation report
  - [ORBITRA_CITIZEN_EMERGENCY_PROFILE_IMPLEMENTATION_COMPLETION_REPORT.md](./ORBITRA_CITIZEN_EMERGENCY_PROFILE_IMPLEMENTATION_COMPLETION_REPORT.md) — Citizen Profile & Quick Emergency implementation record
  - [docs/FIVE_PORTAL_ARCHITECTURE_AND_DEPLOYMENT.md](./docs/FIVE_PORTAL_ARCHITECTURE_AND_DEPLOYMENT.md) — Multi-portal architecture guide

---

## 📄 License & Repository

ORBITRA is open-source software licensed under the [MIT License](LICENSE) at [kit29-25bad068/Orbitra](https://github.com/kit29-25bad068/Orbitra).
*(Workspace root remains `"private": true` in [package.json](package.json) to prevent accidental npm registry publishing of the monorepo root.)*
