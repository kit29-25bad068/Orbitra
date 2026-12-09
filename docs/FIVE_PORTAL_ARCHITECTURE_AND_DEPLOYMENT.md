# ORBITRA — Five Independent Interconnected Websites: Architecture & Deployment Guide

## 1. Monorepo Folder Structure

```text
ORBITRA/
├── apps/
│   ├── citizen/           # @orbitra/citizen (Port 5173 | citizen.orbitra.in)
│   ├── volunteer/         # @orbitra/volunteer (Port 5174 | volunteer.orbitra.in)
│   ├── coordinator/       # @orbitra/coordinator (Port 5175 | coordinator.orbitra.in)
│   ├── responder/         # @orbitra/responder (Port 5176 | responder.orbitra.in)
│   └── administrator/     # @orbitra/administrator (Port 5177 | admin.orbitra.in)
├── packages/
│   ├── shared/            # @orbitra/shared (Zod contracts, RBAC matrix, domain constants)
│   ├── shared-config/     # @orbitra/shared-config (Portal URLs, Tailwind preset, Vite PWA base)
│   ├── api-client/        # @orbitra/api-client (Fetch client, IndexedDB offline DB, sync engine)
│   ├── authentication/    # @orbitra/authentication (AuthContext, RoleLoginPage)
│   └── shared-ui/         # @orbitra/shared-ui (Lavender-white SaaS Design System & portal views)
├── backend/               # @orbitra/backend (Shared Express API on /api/v1)
├── database/              # PostgreSQL 16 + PostGIS 3.4 SQL migrations (0001-0007)
├── frontend/              # Legacy unified shell & Vitest UI regression suite
└── docs/                  # Architecture & completion documentation
```

---

## 2. Five Independent Websites & Domain Mapping

| Portal | Workspace | Local Dev URL | Production Domain | Authentication |
|---|---|---|---|---|
| **Citizen Portal** | `@orbitra/citizen` | `http://localhost:5173` | `https://citizen.orbitra.in` | Public (no mandatory login) |
| **Volunteer Portal** | `@orbitra/volunteer` | `http://localhost:5174` | `https://volunteer.orbitra.in` | Dedicated Volunteer Login + Onboarding |
| **Coordinator Portal** | `@orbitra/coordinator` | `http://localhost:5175` | `https://coordinator.orbitra.in` | Dedicated Coordinator Login |
| **Field Responder Portal** | `@orbitra/responder` | `http://localhost:5176` | `https://responder.orbitra.in` | Dedicated Responder Login |
| **Administrator Portal** | `@orbitra/administrator` | `http://localhost:5177` | `https://admin.orbitra.in` | Dedicated Administrator Login |

---

## 3. Local Development Instructions

Start the shared backend API (`http://127.0.0.1:4000`) and any combination of the five independent websites:

```powershell
# Shared backend (requires PostgreSQL 16 + PostGIS 3.4 on port 5433)
npm run dev -w @orbitra/backend

# Five independent frontends (each proxies /api -> http://127.0.0.1:4000)
npm run dev -w @orbitra/citizen -- --port 5173
npm run dev -w @orbitra/volunteer -- --port 5174
npm run dev -w @orbitra/coordinator -- --port 5175
npm run dev -w @orbitra/responder -- --port 5176
npm run dev -w @orbitra/administrator -- --port 5177
```

---

## 4. Environment Variables (No Secrets)

### Backend (`@orbitra/backend`)
- `NODE_ENV`: `development` | `staging` | `production`
- `PORT`: Backend listen port (default `4000`)
- `HOST`: Bind address (default `127.0.0.1`)
- `APP_ORIGIN`: Primary origin URL (default `http://localhost:5173`)
- `ALLOWED_ORIGINS`: Comma-separated explicit CORS allowlist for all 5 portals, e.g.:
  `https://citizen.orbitra.in,https://volunteer.orbitra.in,https://coordinator.orbitra.in,https://responder.orbitra.in,https://admin.orbitra.in`
- `COOKIE_SECURE`: `true` in HTTPS production deployments
- `DATABASE_URL`: PostgreSQL 16 + PostGIS connection string
- `SESSION_SECRET`: 32+ character HMAC/session secret
- `GUEST_TOKEN_HMAC_KEY`: 32+ character HMAC key for guest tracking secrets
- `AI_ENABLED=false`, `SMS_ENABLED=false`, `EXTERNAL_ALERT_AUTO_PUBLISH=false` (locked MVP safety guardrails)

### Frontend Apps (`@orbitra/{citizen,volunteer,coordinator,responder,administrator}`)
- `VITE_API_BASE_URL`: Backend `/api/v1` base URL (default `/api/v1` via Vite proxy in dev; e.g. `https://api.orbitra.in/api/v1` in production)
- `VITE_API_PROXY_TARGET`: Vite dev server `/api` proxy target (default `http://127.0.0.1:4000`)
- `VITE_CITIZEN_URL`, `VITE_VOLUNTEER_URL`, `VITE_COORDINATOR_URL`, `VITE_RESPONDER_URL`, `VITE_ADMIN_URL`: Optional explicit cross-portal origin overrides

---

## 5. Independent Build & Deployment

Build all five websites independently (`apps/*/dist/`):

```powershell
npm run build:apps
```

Or build an individual website:

```powershell
npm run build -w @orbitra/citizen
npm run build -w @orbitra/volunteer
npm run build -w @orbitra/coordinator
npm run build -w @orbitra/responder
npm run build -w @orbitra/administrator
```

Each `apps/<portal>/dist/` directory is a standalone static PWA bundle (with its own `index.html`, `manifest.webmanifest`, and Workbox `sw.js`) ready for independent CDN/Nginx/object-storage deployment behind HTTPS, sharing the single Express + PostgreSQL backend via `ALLOWED_ORIGINS` and `HttpOnly` cookie sessions with `X-CSRF-Token`.
