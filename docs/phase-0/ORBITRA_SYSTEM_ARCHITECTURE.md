# ORBITRA — High-Level System Architecture

**Project:** ORBITRA  
**Phase:** Phase 0 — Product Discovery & Technical Feasibility Audit  
**Document Status:** Approved Phase 0 Architectural Baseline (Incorporating `DEC-01`–`DEC-14`; No application code or SQL DDL included)

---

## 1. Architectural Strategy & Trade-Offs

ORBITRA adopts a **Modular Monolith** backend paired with a **single-origin, code-split Progressive Web App (PWA)** frontend, backed by **PostgreSQL + PostGIS**.

### Why Modular Monolith (vs. Microservices)?
- **Pros:** Single deployment unit, atomic ACID transactions across distress/incidents/assignments/resources (preventing double-dispatch), shared TypeScript contracts, minimal DevOps burden for a small/student team.
- **Cons:** Shared database and process memory require disciplined module boundaries and worker isolation so background jobs do not starve critical distress intake.
- **Mitigation:** Enforce module boundaries (no cross-module direct table queries; interact via internal module service interfaces) and isolate heavy background work behind bounded workers/queues.

### Logical Multi-Region vs. Infrastructure High Availability
- **Logical Multi-Region:** Every operational entity carries a `region_id` (State → District → Taluk/Locality). Backend middleware/services filter all queries by the staff member's assigned `user_region_assignments`.
- **Infrastructure Availability (Trade-off):** A single-server deployment in one zone is vulnerable to regional disaster outages. Production deployment should separate stateless app instances from managed PostgreSQL with automated cross-region backups and defined RTO/RPO targets.

---

## 2. Logical System Architecture Diagram

```mermaid
flowchart TB
    subgraph Users["User Experience Layer (Single-Origin Code-Split PWA)"]
        CIT["Citizen Views\n(Guest / Registered)"]
        VOL["Volunteer Portal"]
        COORD["Coordinator Command Center"]
        RESP["Field Responder Views"]
        ADM["Admin Console"]
        SW["Service Worker + Workbox\n(Precache & Offline Shell)"]
        IDB["IndexedDB\n(Offline Queues & Pre-fetched Tasks)"]
        CIT & VOL & COORD & RESP & ADM --> SW
        CIT & RESP --> IDB
    end

    subgraph API["Application & API Layer (/api/v1 Modular Monolith)"]
        GW["Express Router + Security Middleware\n(TLS, Helmet, CORS, CSRF, Rate Limit, AuthN/AuthZ)"]
        SSE["Live Updates Channel\n(SSE + Polling Fallback)"]
        subgraph Domain["Domain Modules (Strict Internal Boundaries)"]
            M_AUTH["Auth & RBAC"]
            M_REG["Regions & GIS"]
            M_ALT["Alerts & Intelligence"]
            M_PREP["Preparedness & Shelters"]
            M_DIST["Distress & Idempotency"]
            M_INC["Incidents & Clustering"]
            M_PRI["Prioritization Engine"]
            M_RES["Resources & Teams"]
            M_OPS["Assignments & Field Ops"]
            M_NOTIF["Notifications"]
            M_ADM["Audit & Analytics"]
        end
        GW --> Domain
        M_INC & M_OPS & M_ALT --> SSE
    end

    subgraph Data["Data & Persistence Layer"]
        PG[("PostgreSQL + PostGIS\nTransactional + Spatial Data")]
        JOB["Bounded Job Worker\n(Queue Adapter / SKIP LOCKED)"]
        PG <--> JOB
    end

    subgraph Ext["External Integration Adapters (Optional / Isolated)"]
        A_ALT["Alert Feed Adapter\n(SACHET / IMD / CWC / INCOIS)"]
        A_TR["Translation Adapter\n(Bhashini)"]
        A_AI["AI Adapter\n(Gemini - No PII)"]
        A_MAP["Map / Geocoding Adapter\n(OSM / Self-hosted Tiles)"]
        A_MSG["Notification Adapter\n(Web Push / Email / DLT SMS)"]
    end

    SW -->|HTTPS JSON + Idempotency-Key| GW
    SSE -->|Server-Sent Events| COORD & CIT
    Domain --> PG
    M_ALT --> A_ALT & A_TR & A_AI
    M_DIST & M_PREP --> A_MAP
    JOB --> A_MSG & A_TR
```

---

## 3. Layer-by-Layer Architectural Evaluation

### 3.1 Frontend Architecture (Single-Origin Code-Split PWA)
- **Structure:** One unified React + TypeScript + Vite PWA hosted on a single origin, with route-level lazy loading (`citizen`, `volunteer`, `coordinator`, `responder`, `admin`) targeting `~300 KB` gzipped or less for the core Citizen shell (`DEC-01` planning baseline).
- **State & Networking:** Separate server-cache state (alerts, shelters, dashboards) from offline mutation queues (`distress_requests`, `field_updates`) and strictly device-only IndexedDB utilities (`family_emergency_card` per `DEC-08`, never synced to server).
- **Multilingual UI:** Bundled JSON locale dictionaries for all 6 initial languages (`ta`, `en`, `hi`, `te`, `ml`, `kn`) with Indic-script-safe typography and explicit content-tier provenance badges (`Official`, `Reviewed Simplified`, `Translated [Reviewed/Unreviewed]`, `AI-Assisted [Disabled by default]`, `[SIMULATED]`).
- **Offline UX:** Persistent status bar indicating `Online`, `Offline (Cached Data - Last Synced HH:MM)`, shelter freshness (`last_verified_at` + stale/unverified badges), and per-item sync state (`Draft → Saved Locally → Queued → Synchronizing → Server Received / Confirmed`, plus `Failed`).

### 3.2 Backend Architecture (Modular Monolith)
- **Request Pipeline:** Request ID correlation → Structured logging (Pino, PII-redacted) → Helmet/CORS/CSRF → Session/Guest-Token AuthN → Zod Input Validation → RBAC + Region/Ownership AuthZ → Domain Service → Transactional Audit Outbox Hook → Standardized Error Envelope.
- **Module Isolation Rule:** Domain modules expose TypeScript service functions/events only; direct SQL/query access to another module's tables is prohibited to preserve maintainability and testability.
- **Real-Time Updates (Correction I):** Expose Server-Sent Events (SSE) strictly **scoped to authorized `region_id`s and authenticated user/tracking contexts** with monotonic event IDs (`Last-Event-ID` reconnect recovery) and an **authenticated polling fallback** on degraded mobile networks.
- **Worker Architecture (Correction J):** Database-backed job workers (with queue adapter abstraction) enforce **atomic claiming (`SKIP LOCKED`)**, bounded retries with exponential backoff, dead-letter queue (DLQ) inspection, duplicate-job prevention, and crash-recovery heartbeats so distress intake writes are never starved.

### 3.3 Database & Geographic Architecture (PostgreSQL + PostGIS)
- **Logical Domain Groups:** Identity/RBAC (5 roles, volunteer lifecycle), Geography/Shelters (`last_verified_at`), Alerts/Localization (provenance, reviewer, version), Distress Reporting (nullable guest `submitted_by_user_id`, non-destructive `distress_request_updates`), Incidents/Prioritization (household-preserving `assignment_household_outcomes`), Resources/Assignments/Field Ops (separate reusable assets vs. consumable `resource_inventory_movements` preventing negative stock), Notifications/Audit/Outbox/Jobs. *(Note: `request_attachments` deferred to Post-MVP per `DEC-02`.)*
- **Spatial Standards:** Standardize coordinates in `EPSG:4326` (`geometry(Point/MultiPolygon, 4326)` for storage/containment and `geography` casts for accurate meter-based `ST_DWithin` clustering).
- **Simulation Isolation (`DEC-03`):** Every operational table (`alerts`, `distress_requests`, `incidents`, `resources`, `response_teams`, `assignments`, `notifications`) enforces `is_simulated BOOLEAN` constraints/indexes so demo drills never mix with live operations or analytics.
- **Transactional Audit Reliability (Correction B, `RDM-02`):** Sensitive mutations commit domain state and `audit_outbox` / `audit_logs` within the **same database transaction**, ensuring committed operations cannot silently lose audit events, with tamper-resistant append-only protections preserved across PII anonymization.
- **Concurrency & Idempotency:** Mutable operational entities (`assignments`, `resources`, `resource_inventory`, `incidents`) use optimistic version checks (`version`); all offline-capable POST endpoints enforce `idempotency_records` keyed by `client_submission_id`.
- **Analytics Isolation:** Read-heavy analytics queries run against indexed summary views or bounded read queries excluding `is_simulated = true` by default.

### 3.4 Authentication & Authorization Architecture
- **Staff & Volunteers (`DEC-10`, Correction F):** `HttpOnly`, `Secure`, `SameSite=Lax` cookie sessions backed by server-side `sessions` store for instant revocation, plus CSRF token validation. Volunteers follow `REGISTERED → PENDING_VERIFICATION → VERIFIED / REJECTED → SUSPENDED`; operational permissions stay disabled until `VERIFIED`.
- **Guest Citizens (`DEC-04`, Correction C):** No registration required. Server issues non-sequential Reference ID + high-entropy tracking secret (stored hashed server-side with expiry and revocation support). Tracking uses `POST /api/v1/distress-requests/track` (or `Authorization` header), never URL query strings. Relative Append (`DEC-09`) requires verified tracking credential/ownership or authorized regional coordinator scope.
- **Policy Enforcement:** Central authorization guard verifies `(identity, role, lifecycle_status, permission, region_scope, ownership, operational_status)` across REST endpoints and SSE streams. Cross-region coordination UIs remain disabled in MVP (`DEC-05`).

### 3.5 Offline-First & Synchronization Architecture

```mermaid
sequenceDiagram
    actor Citizen
    participant UI as Citizen PWA UI
    participant IDB as IndexedDB Queue
    participant Sync as Sync Engine (Lifecycle + SW)
    participant API as Backend API (/distress-requests)
    participant DB as PostgreSQL + Idempotency Store

    Citizen->>UI: Submit Distress Request (Offline)
    UI->>IDB: Save payload + client_submission_id (State: QUEUED)
    UI-->>Citizen: Show "Saved Locally / Queued — NOT yet sent to server"

    Note over Sync: Triggered by online / focus / visibilitychange / SyncManager
    Sync->>IDB: Read QUEUED items
    Sync->>API: POST /distress-requests (Idempotency-Key: client_submission_id)
    API->>DB: Check idempotency_records & insert distress_request
    DB-->>API: Committed + Generated Reference ID + Hashed Token
    API-->>Sync: 201 Created (Reference ID + Access Secret)
    Note over Sync: If HTTP response lost, retry with same client_submission_id returns stored acknowledgement safely
    Sync->>IDB: Update State = SERVER_ACKNOWLEDGED + Store Receipt
    Sync-->>UI: Notify Citizen ("Confirmed Received: ORB-...")
```

- **Sync Safeguards (Correction A & E, `RDM-03`):**
  - Exponential backoff with jitter on `5xx`/network errors (including lost HTTP response recovery via `client_submission_id` returning the original server receipt); halt retries and surface `Action Required` on `4xx` validation errors.
  - Lifecycle-driven sync (`online`, `visibilitychange`, `focus`, app startup) paired with `BackgroundSync` as progressive enhancement on Chromium.
  - Responder offline tasks are pre-fetched strictly for *active assigned tasks*, purged immediately upon `COMPLETED`/`CANCELLED`/`DECLINED`/revocation.
  - Server-authoritative state machine rejects stale responder transitions (`409 Conflict`) against newer cancellations/reassignments while **preserving rejected responder field notes** in a coordinator review record rather than overwriting newer server state or losing field evidence.

### 3.6 External Integration Adapter Strategy
All external dependencies sit behind typed interfaces with circuit breakers, timeouts, and deterministic fallbacks:
- `AlertSourceAdapter`: Coordinator manual + `[SIMULATED]` adapters in MVP; external feeds (`SACHET`/`IMD`/`CWC`/`INCOIS`) require verified authenticity, permissions, and explicit publication policy before activation (`DEC-06`).
- `TranslationAdapter`: Human-reviewed local i18n repository first (tracking provenance, reviewer, content version); machine-translated instructions never auto-published; fallback to reviewed source-language content (Correction H); basic audio support via bounded prerecorded human-reviewed emergency clips with mandatory reviewed text fallback (non-blocking for core workflows), while online TTS, dynamic synthesis, and full downloadable offline audio packs remain deferred (`DEC-07`).
- `IntelligenceAdapter`: **`AI_ENABLED=false` by default (`DEC-13`)**. Any future Gemini integration enforces zero-PII boundary, structured schema outputs, and human review before publication.
- `MappingAdapter`: Leaflet online tile renderer + mandatory non-map GPS/District/Taluk/Locality/Landmark fallback; self-hosted PMTiles planned post-MVP.
- `NotificationAdapter`: In-app DB authoritative (`DEC-11`); SMS deferred until TRAI DLT compliance verified.

### 3.7 Error Handling, Logging & Monitoring
- **Error Contract:** Uniform JSON error structure (`error_code`, `message`, `correlation_id`, `retryable`, `field_errors`) so offline clients know whether to retry or prompt user correction.
- **Logging & Privacy:** Structured JSON logs (correlation ID, route, latency, actor role, region ID) with **strict PII redaction** (never log citizen phone numbers, medical notes, or guest tracking secrets).
- **Health & Observability:** `/health/live` (process up), `/health/ready` (DB + PostGIS reachable), queue depth metrics, failed notification counts, and external adapter circuit-breaker status.

### 3.8 Deployment & Scalability Trade-Offs

```mermaid
flowchart LR
    Users["Mobile / Desktop Browsers"] -->|HTTPS| CDN["CDN / Reverse Proxy\n(TLS Termination, Static PWA Assets, Compression)"]
    CDN -->|/api/v1 & /events| App1["ORBITRA App Node 1\n(Stateless Express Monolith)"]
    CDN -->|/api/v1 & /events| App2["ORBITRA App Node 2\n(Optional Horizontal Scale)"]
    App1 & App2 --> Pool["Connection Pooler\n(PgBouncer)"]
    Pool --> DB[("PostgreSQL + PostGIS\nPrimary")]
    DB -->|Streaming Backup| Backup[("Cross-Region Encrypted\nAutomated Backups")]
    App1 --> Worker["Bounded Background Worker\n(Notifications / Sync / Alerts)"]
    Worker --> Pool
```

- **MVP Deployment:** Reverse proxy (TLS + static PWA caching with short `Cache-Control` on `sw.js`) → Node.js app + bounded worker → managed PostgreSQL + PostGIS with automated off-site backups. Measurable **RTO and RPO targets** plus backup restoration verification are defined in Phase 1 (`Correction J`) and validated incrementally from Phase 2 through Phase 10 (`RDM-04`).
- **Scalability Path:** Stateless app nodes allow horizontal scaling behind a load balancer once sessions/SSE use a shared store (e.g., PostgreSQL/Redis pub-sub). Moving heavy queues to Redis/BullMQ and analytics to a read replica requires zero API contract changes because modules already use internal queue/read abstractions.
