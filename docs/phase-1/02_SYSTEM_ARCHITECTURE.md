# 02 — ORBITRA System & Deployment Architecture (Phase 1 Specification)

**Project:** ORBITRA  
**Phase:** Phase 1 — Architecture & Engineering Specifications  
**Scope:** Detailed System Architecture (Area A) & Deployment / Operational Architecture (Area I)  
**Document Status:** Phase 1 Specification (Documentation Only — No Code / No Cloud Provisioning)

---

## 1. System Context & Container Architecture

### 1.1 C4 System Context Diagram

```mermaid
flowchart LR
    CIT["Citizen\n(Guest Mobile/Web PWA)"]
    VOL["Volunteer\n(Pending / Verified)"]
    COORD["Coordinator\n(Regional Command Center)"]
    RESP["Field Responder\n(Mobile/Offline PWA)"]
    ADM["Administrator\n(Governance Console)"]

    ORBITRA["ORBITRA Platform\n(Single-Origin PWA + Modular Monolith + PostGIS)"]

    EXT_ALT["External Alert Feeds\n(SACHET / IMD / CWC / INCOIS)\n[Tier 4: Unverified/Gated]"]
    EXT_TR["Translation / AI Providers\n(Bhashini / Gemini)\n[Tier 4: AI_ENABLED=false]"]
    EXT_MAP["Map Tile / Geocoding Source\n(Online OSM Dev / Self-Hosted Tiles)"]
    EXT_SMS["SMS Gateway (TRAI DLT)\n[Tier 4: Deferred DEC-11]"]

    CIT & VOL & COORD & RESP & ADM -->|HTTPS / SSE| ORBITRA
    ORBITRA -.->|Adapter Interface - Gated DEC-06| EXT_ALT
    ORBITRA -.->|Adapter Interface - Disabled/Async DEC-13| EXT_TR
    ORBITRA -->|Online Tiles + Non-Map Fallback| EXT_MAP
    ORBITRA -.->|Deferred DEC-11| EXT_SMS
```

### 1.2 Container Architecture Diagram

```mermaid
flowchart TB
    subgraph Client["Client Runtime (Single-Origin Code-Split React PWA)"]
        UI["React 19/18 + TypeScript + Vite + Tailwind\n(Lazy Role Bundles: Citizen <=300KB gz target)"]
        SW["Workbox Service Worker\n(App Shell, i18n, Preparedness, Bounded Audio Clips)"]
        IDB["IndexedDB\n(Distress Queue, Responder Tasks, Device-Only Family Card DEC-08)"]
        UI <--> SW
        UI <--> IDB
    end

    subgraph Edge["Edge / Reverse Proxy"]
        PROXY["Nginx / Cloud Load Balancer\n(TLS 1.3, Gzip/Brotli, Security Headers, Rate-Limit Edge)"]
    end

    subgraph Backend["Backend Modular Monolith (Node.js + Express 5 + TypeScript)"]
        API["REST API + SSE Gateway (/api/v1)\n(Zod Validation, RBAC Guard, Idempotency, PII-Redacted Pino)"]
        MOD["11 Domain Modules\n(Strict Internal Service Interfaces)"]
        WRK["Bounded Background Worker\n(SKIP LOCKED Job Claiming, Outbox Dispatcher, DLQ)"]
        API --> MOD
        WRK --> MOD
    end

    subgraph Storage["Persistence Layer"]
        PG[("PostgreSQL 16 + PostGIS 3.4\n(Transactional + Spatial + Audit Outbox)")]
        BK[("Encrypted Off-Site Backups\n(Daily Snapshots + WAL Archiving)")]
        PG -->|Continuous WAL + Snapshots| BK
    end

    UI -->|HTTPS JSON + Idempotency-Key / SSE| PROXY
    PROXY --> API
    MOD --> PG
    WRK --> PG
```

---

## 2. Modular Monolith Component Boundaries

All backend code lives inside strict domain modules under `backend/src/modules/<module>/`. **Cross-module direct SQL queries are prohibited**; modules interact exclusively through exported TypeScript service interfaces and transactional domain events.

| Module | Owned Tables / Data | Core Responsibilities | Allowed Dependencies |
|---|---|---|---|
| `auth` | `users`, `sessions`, `roles`, `permissions`, `role_permissions`, `user_roles`, `staff_profiles`, `volunteer_profiles`, `user_region_assignments` | Argon2id auth, cookie sessions, CSRF, 7-dimension RBAC guard, Volunteer lifecycle (`REGISTERED → PENDING_VERIFICATION → VERIFIED / REJECTED → SUSPENDED`). | `regions` (validation), `audit` |
| `regions` | `regions`, `districts`, `localities`, `geographic_boundaries` | Geographic hierarchy, PostGIS containment (`ST_Contains`), region assignment validation. | `audit` |
| `preparedness` | `preparedness_guides`, `emergency_checklists`, `emergency_contacts`, `shelters`, `audio_clips` | **Phase 4 full-stack ownership (`RDM-06`):** safety content, shelter directory + freshness/staleness logic, bounded prerecorded audio metadata (`DEC-07`). | `regions`, `translations`, `audit` |
| `alerts` | `alerts`, `alert_sources`, `alert_geographies`, `alert_translations`, `alert_status_history` | 6-state lifecycle, two-person review/authorization (`DEC-06`), `is_simulated` isolation (`DEC-03`), `AlertSourceAdapter` boundary, `AI_ENABLED=false` intelligence gate (`DEC-13`). | `regions`, `translations`, `notifications`, `audit` |
| `distress` | `distress_requests`, `request_categories`, `distress_request_updates`, `request_status_history`, `request_location_history`, `request_access_tokens`, `idempotency_records` | Structured text intake (`DEC-02`), `client_submission_id` idempotency, hashed guest secrets, `POST /track`, non-destructive Relative Append (`DEC-09`), `is_simulated` isolation. | `regions`, `prioritization`, `audit` |
| `incidents` | `incidents`, `incident_requests`, `incident_relationships`, `incident_status_history`, `incident_verifications` | Distinct Incident lifecycle, advisory PostGIS `ST_DWithin` duplicate suggestions, household-preserving link/unlink. | `distress`, `regions`, `prioritization`, `audit` |
| `prioritization` | `incident_priority_history` | Deterministic weighted priority scoring (zero AI dependency `DEC-13`) + coordinator override audit. | `audit` |
| `resources` | `resources`, `resource_categories`, `resource_availability`, `resource_inventory_items`, `resource_inventory_movements`, `response_teams`, `team_members` | Separate reusable assets/teams (`version` locking) vs. consumable inventory (non-negative stock, idempotent movements), `is_simulated`. | `regions`, `auth`, `audit` |
| `assignments` | `assignments`, `assignment_members`, `assignment_status_history`, `assignment_household_outcomes`, `field_updates`, `resolution_reports` | Concurrency-safe dispatch, responder active-task scoping, per-household outcomes, `409 Conflict` stale note preservation (`RDM-03`). | `incidents`, `resources`, `notifications`, `audit` |
| `notifications` | `notifications`, `notification_delivery_logs`, SSE broker | Authoritative in-app notifications (`DEC-11`), region/user-scoped SSE with `Last-Event-ID` + polling fallback. | `auth`, `regions` |
| `audit` | `audit_outbox`, `audit_logs`, `background_jobs`, `synchronization_records`, `system_configurations`, `language_resources` | Transactional outbox writer (`RDM-02`), append-only audit log consumer, atomic worker scheduler, analytics views, retention/anonymization jobs. | None (Leaf foundational infrastructure) |

---

## 3. Architecture Decision Records (ADRs)

| ADR ID | Decision | Alternatives Considered | Rationale & Trade-Offs |
|---|---|---|---|
| **ADR-01** | **Query Layer: Kysely (Typed SQL Builder) + Raw SQL Migrations** | Prisma ORM, TypeORM | Prisma requires raw escapes for PostGIS `geometry`/`geography`, `ST_DWithin`, and `FOR UPDATE SKIP LOCKED`. Kysely provides strict TypeScript safety with full native PostgreSQL/PostGIS SQL expressiveness. |
| **ADR-02** | **Validation: Zod Shared Contract Schemas** | Joi, class-validator | Single Zod schema definitions validate Express API inputs, OpenAPI documentation alignment, and React form/offline payloads cleanly. |
| **ADR-03** | **Offline Engine: Workbox (`vite-plugin-pwa`) + `idb` IndexedDB Wrapper** | Hand-rolled Service Worker + raw IndexedDB | Hand-rolled SW precaching and IndexedDB cursor management are brittle across browser versions; Workbox + `idb` ensure deterministic precache versioning and clean queue transactions. |
| **ADR-04** | **Real-Time Transport: Region/User-Scoped SSE + Authenticated Polling Fallback** | WebSockets (Socket.IO), Polling-only | SSE works natively over standard HTTP/TLS proxies with built-in `Last-Event-ID` reconnect recovery and lower overhead than WebSockets for predominantly server-to-client updates; polling fallback covers degraded networks. |
| **ADR-05** | **Worker Pattern: PostgreSQL Transactional Outbox + `SKIP LOCKED` Adapter** | Immediate Redis/RabbitMQ cluster | Avoids extra infrastructure operational complexity in MVP while guaranteeing transactional atomicity (`RDM-02`). Queue interface allows seamless extraction to Redis/BullMQ if scale demands. |
| **ADR-06** | **Single-Origin Code-Split PWA** | 5 separate SPAs per role | 5 SPAs fragment Service Worker scope and IndexedDB origins; single-origin lazy loading keeps Citizen bundle `<= 300 KB` gzipped target (`DEC-01`) while sharing one SW. |
| **ADR-07** | **Maps: Online Leaflet MVP + Mandatory Non-Map Offline Fallback** | Offline raster tile scraping | Scraping public OSM tiles violates OSM policy and blows storage quotas. MVP supports Leaflet online + 100% functional non-map GPS/District/Taluk/Locality/Landmark + shelter list offline; self-hosted PMTiles deferred Post-MVP. |
| **ADR-08** | **AI Isolation: `AI_ENABLED=false` Default + Zero-PII Adapter** | Always-on LLM triage | Guarantees deterministic, auditable, low-latency, DPDP-safe core workflows (`DEC-13`) with zero external AI cost or hallucination risk. |

---

## 4. Trust Boundaries, Error Handling & Observability

### 4.1 Trust Boundaries
1. **TB-1 (Browser ↔ Edge Proxy):** Untrusted public internet; TLS 1.3 enforced; CGNAT-safe throttling; guest tracking secrets accepted only via `POST /track` body or `Authorization` header (never URL query params).
2. **TB-2 (Edge Proxy ↔ API Middleware):** CSRF verification on cookie sessions; Zod strict schema stripping unknown fields; request size cap (`64 KB` JSON limit in MVP since attachments are deferred `DEC-02`).
3. **TB-3 (API ↔ Domain Services):** Mandatory 7-dimension AuthZ check + `region_id` + `is_simulated` filtering.
4. **TB-4 (Domain Services ↔ External Adapters):** Outbound timeouts (`<= 5s`), circuit breakers, strict XML XXE disablement, zero PII sent externally (`DEC-13`).

### 4.2 Standardized Error Contract & Observability
- **Error Envelope:** Every `4xx/5xx` response returns `{ error: { code, message, correlationId, retryable, fieldErrors?, conflictDetails? } }`. Offline sync inspects `retryable` (`true` on `5xx/429`, `false` on `400/403/409/422`).
- **Structured Logging (Pino):** JSON logs emit `timestamp`, `level`, `correlationId`, `route`, `method`, `statusCode`, `durationMs`, `actorRole`, `regionId`. **PII Redaction:** `phone`, `contact`, `address`, `notes`, `medical`, `password`, `trackingSecret`, and `cookie` fields are unconditionally masked (`[REDACTED]`).
- **Health Endpoints:**
  - `GET /api/v1/health/live` — Liveness probe (process responsive).
  - `GET /api/v1/health/ready` — Readiness probe (PostgreSQL + PostGIS connectivity, pending migration check, worker lease heartbeat status).

---

## 5. Deployment & Operational Architecture (Area I — Documentary Only)

### 5.1 Environment Strategy (`RDM-04`)
| Environment | Purpose | `is_simulated` Policy | External Adapters |
|---|---|---|---|
| **Local / Dev** | Developer feature & continuous unit/integration testing | Both `false` and `true` allowed with `[SIMULATED]` UI | Mock adapters only |
| **Test / CI** | Ephemeral PostgreSQL + PostGIS container per PR (`Vitest`, `Playwright`, `k6`) | Automated isolation assertions | Mock adapters only |
| **Staging / Demo** | Pre-release validation & Section 16 Tamil Nadu flood demo | `is_simulated = true` enforced for demo datasets | Mock/Sandbox only (`AI_ENABLED=false`) |
| **Production** | Live disaster coordination (only after Phase 10 legal/security gates) | Real ops (`false`); drills (`true`) visibly isolated & excluded from default metrics | Verified & approved adapters only |

### 5.2 Configuration & Secrets Management
- All configuration injected via validated environment variables at startup (fail-fast Zod env schema on boot).
- Mandatory defaults: `AI_ENABLED=false`, `SMS_ENABLED=false`, `EXTERNAL_ALERT_AUTO_PUBLISH=false`.
- Secrets (`SESSION_SECRET`, `GUEST_TOKEN_HMAC_KEY`, `DATABASE_URL`, future API keys) stored in environment secret manager (never committed to Git or bundled into Vite client `VITE_*` variables).

### 5.3 Backup, Recovery & Scaling Readiness
- **Backup Policy:** Daily automated encrypted `pg_dump` / physical base backups + continuous WAL archiving stored in a separate geographic cloud region from the primary database host.
- **Recovery Planning Targets (`DEC-01` / `Correction J` — to be verified in Phase 10):** `RPO <= 15 minutes`, `RTO <= 4 hours`, verified via documented restore drills into a clean PostGIS instance.
- **Scaling Path:** Application servers are stateless (sessions in PostgreSQL/shared store; SSE reconnect via `Last-Event-ID`). Connection pooling via PgBouncer protects PostgreSQL under surge. Background worker concurrency is capped so distress intake connections remain prioritized.

---

## 6. Architecture Addendum (2026-12-14): `citizens` Modular-Monolith Slice (`DEC-04-ADD`)

- **Modular Monolith Preserved:** Added internal `backend/src/modules/citizens/` module (`citizensRouter`, `kyselyCitizensRepo`) wired through existing `createApp` / `Phase3`+`Phase6`+`Phase9` dependency injection, avoiding microservices or parallel distress pipelines.
- **PWA Workbox Safety:** Added `/api/v1/citizens/*` to Workbox `NetworkOnly` exclusion rules in `packages/shared-config/src/viteBase.ts` so authenticated Citizen profile/location responses are never served from cache.
- **Reused Core Pipelines:** Quick Emergency reuses `/api/v1/distress-requests`, IndexedDB `distress_outbox`, AES-256-GCM sealed replay, `/api/v1/auth/login|session|logout|password/reset`, and transactional `audit_outbox`.
