# ORBITRA — Technical Feasibility Report

**Project:** ORBITRA  
**Phase:** Phase 0 — Product Discovery & Technical Feasibility Audit  
**Document Status:** Approved Phase 0 Baseline (Incorporating `DEC-01`–`DEC-14`)

---

## 1. Feasibility Classification Legend

- **Feasible for MVP:** Proven browser/backend capability; no blocking external dependencies; realistic for a small/student engineering team.
- **Feasible with limitations:** Technically achievable, but subject to explicit platform, browser, licensing, or operational constraints that must be designed around.
- **Requires further investigation:** Depends on unverified third-party APIs, legal/regulatory onboarding, or data-source licensing.
- **Not recommended for the initial release:** High complexity, unreliable browser support, or external blockers outweigh MVP value.

---

## 2. Technology Stack Evaluation

| Layer | Proposed Choice | Verdict | Technical Evaluation & Trade-Offs |
|---|---|---|---|
| **Frontend** | React + TypeScript + Vite + Tailwind CSS | **Feasible for MVP** | Fast build times, strong type safety, low-overhead styling. **Gap:** Needs `vite-plugin-pwa` (Workbox) for reliable Service Worker precaching, `Zod` for schema validation, and route-level code splitting so citizen bundles stay tiny on 2G/3G. |
| **Backend** | Node.js + Express.js + TypeScript | **Feasible for MVP** | Familiar ecosystem and shared TypeScript validation types with frontend. **Trade-off:** Express lacks built-in validation, structured logging, or OpenAPI generation; Express 5 (or Fastify) + Pino + Zod + a PostGIS-friendly query builder (Kysely/Drizzle/raw `pg`) is recommended over heavy ORMs. |
| **Database** | PostgreSQL + PostGIS | **Feasible for MVP** | Industry standard for transactional ACID integrity + spatial indexing (`GIST`), containment (`ST_Contains`), and radius clustering (`ST_DWithin`). **Trade-off:** Requires explicit `EPSG:4326` vs. `geography` distance conventions and connection pooling (PgBouncer) under surge load. |
| **Auth** | Session-based auth + RBAC | **Feasible for MVP** | Secure `HttpOnly` cookie sessions avoid JWT localStorage XSS theft. **Trade-off:** Requires CSRF protection, same-site origin alignment, and explicit handling when offline responder sessions expire before sync. |
| **Offline** | PWA + Service Workers + IndexedDB + Background Sync | **Feasible with limitations** | Works well on Chromium Android, **but** Web `BackgroundSync` (`SyncManager`) is unsupported on iOS Safari and Firefox, and PWAs cannot load offline without one prior online visit. |
| **Mapping** | Leaflet + OpenStreetMap | **Feasible with limitations** | Leaflet is lightweight and works well online, **but** public `tile.openstreetmap.org` servers prohibit heavy app traffic and bulk offline caching. Offline/production mapping requires self-hosted vector tiles (PMTiles) or text-first fallbacks. |
| **Language** | Bhashini | **Requires further investigation** | Government ULCA API requires onboarding, key issuance, latency testing, and domain-accuracy QA for Tamil disaster terminology. Must not block MVP. |
| **AI** | Gemini API (optional) | **Feasible with limitations** | **`AI_ENABLED=false` by default (`DEC-13`).** Accessible via API key, but introduces latency, cost under surge, hallucination risks, and DPDP privacy constraints. Must maintain a strict zero-PII boundary, human review before publication, and zero dependency from core workflows. |

---

## 3. Feature-by-Feature Feasibility Audit

### 3.1 Guest Distress Reporting & Secure Tracking
- **Classification:** **Feasible for MVP** (`DEC-02`, `DEC-04`, `DEC-09`)
- **Required Technologies:** React structured text forms, Zod validation, Express REST API, PostgreSQL + PostGIS, cryptographic RNG + SHA-256/HMAC token hashing.
- **External APIs:** None required (optional geocoding only).
- **Data Requirements:** `distress_requests` (nullable `user_id`), `request_categories`, `request_access_tokens`, `distress_request_updates` (non-destructive relative append), `request_status_history`, `request_location_history`. *(Note: `request_attachments` photo/audio uploads deferred to Post-MVP per `DEC-02`.)*
- **Connectivity Dependencies:** Requires connectivity for server acknowledgement; offline creation queues locally in IndexedDB until connectivity returns.
- **Security Implications:** High PII sensitivity (medical/location). Requires hashed tracking credentials with expiry/revocation/replay protection, `POST /distress-requests/track` body/header transmission (never URL query params), CGNAT-aware rate limiting, and authenticated/verified Relative Append (`DEC-09`).
- **Known Limitations:** Citizens who clear browser storage without saving their Reference ID + secret lose guest tracking recovery unless they supplied optional contact details; lost HTTP responses after server commit require idempotent retry recovery.
- **Complexity:** Medium.
- **Potential Failure Scenarios:** Duplicate submissions on flaky networks or lost HTTP responses; loss of local state in private browsing; IP rate-limit blocking relief-camp hotspots.
- **Recommended Approach:** Client-generated `client_submission_id` + server idempotency store returning the original ack/reference on retry (without duplicating); clear UI distinction between `Saved Locally` and `Confirmed by Server`; downloadable/copyable reference receipt card.

### 3.2 Offline-First Citizen Queue & Responder Sync
- **Classification:** **Feasible with limitations**
- **Required Technologies:** Service Workers (Workbox), IndexedDB (`idb`/Dexie), lifecycle sync manager (`online`, `visibilitychange`, `SyncManager` progressive enhancement).
- **External APIs:** None.
- **Data Requirements:** Client queue store (`client_submission_id`, payload, retry count, state), server `idempotency_records` / `synchronization_records`, device-only `family_emergency_card` (`DEC-08`).
- **Connectivity Dependencies:** Initial online visit required to install Service Worker and cache shell/preparedness assets; sync requires eventual intermittent HTTP connectivity.
- **Security Implications:** Sensitive PII sits in IndexedDB on responder/shared devices unless purged on logout/completion or encrypted with Web Crypto; device-only family card (`DEC-08`) requires shared-device deletion controls and storage-loss notices.
- **Known Limitations:** (1) First-time offline visitors cannot load a PWA; (2) iOS Safari does not support background sync when tab is closed and may evict storage after ~7 days if not installed to Home Screen.
- **Complexity:** High.
- **Potential Failure Scenarios:** Coordinator cancels/reassigns task while responder is offline; responder session expires mid-shift; quota exceeded on low-end devices.
- **Recommended Approach:** Design idempotency and local state machine in Phase 1–2; trigger sync on app open/online events + optional Chromium `BackgroundSync`; reject stale responder transitions (`409 Conflict`) without overwriting newer server decisions while preserving rejected responder notes for authorized review (`RDM-03`).

### 3.3 Citizen Preparedness & Shelter Directory
- **Classification:** **Feasible for MVP** (Full Phase 4 Backend + Frontend per `RDM-06`)
- **Required Technologies:** Phase 4 PostgreSQL + PostGIS tables, Express REST APIs, Service Worker CacheStorage, IndexedDB, PostGIS distance sorting.
- **External APIs:** None required.
- **Data Requirements:** `preparedness_guides`, `emergency_checklists`, `emergency_contacts`, `shelters` (operational status, capacity where available, `last_verified_at`), plus device-only IndexedDB family card (`DEC-08`).
- **Connectivity Dependencies:** Works 100% offline once cached; live shelter capacity/status updates require intermittent sync (must display `last_verified_at` and clear stale/unverified indicators).
- **Security Implications:** Low for public safety data; shelter write access restricted to Coordinators and explicitly permitted Verified Volunteers (`DEC-10`, `Correction F`).
- **Known Limitations:** Full downloadable audio packs exceed practical offline bundle limits and are deferred to Post-MVP (`DEC-07`); online TTS / dynamic synthesis is also deferred (`DEC-07`); dynamic shelter status becomes stale offline.
- **Complexity:** Low–Medium.
- **Recommended Approach:** Deliver complete Phase 4 backend + frontend vertical workflow (`RDM-06`); include basic audio support in MVP via a **bounded collection of prerecorded, human-reviewed clips** for essential guidance (the approved MVP implementation of Blueprint basic audio support) with mandatory reviewed text fallback and zero dependency on audio availability (`DEC-07`); display explicit freshness/stale badges on cached shelters.

### 3.4 Coordinator Alert Authoring, Review & Publication
- **Classification:** **Feasible for MVP** (`DEC-03`, `DEC-06`)
- **Required Technologies:** Express REST API, PostgreSQL + PostGIS polygons, RBAC middleware, region/user-scoped SSE with event-ID recovery and authenticated polling fallback.
- **External APIs:** None for coordinator-authored/simulated alerts.
- **Data Requirements:** `alerts`, `alert_geographies`, `alert_guidance`, `alert_translations` (provenance, reviewer, version), `alert_status_history`, `is_simulated` flag.
- **Connectivity Dependencies:** Online required for coordinator publishing and citizen receipt. Disconnected citizens **cannot** receive newly published alerts without a functioning network or external broadcast channel.
- **Security Implications:** High integrity risk—unauthorized alert publication causes public panic. **Two-person review and authorization (`DEC-06`)** strictly separates authoring, reviewing, and publishing with transactional auditability; simulated alerts carry `is_simulated = true` and `[SIMULATED]`.
- **Known Limitations:** Web Push notifications are unreliable on iOS unless PWA is installed and permission granted.
- **Complexity:** Medium.
- **Recommended Approach:** Implement full 6-state lifecycle (`DRAFT` through `PUBLISHED`/`EXPIRED`/`WITHDRAWN`) enforcing two-person separation, strict content-tier separation, and region-scoped SSE + polling baseline.

### 3.5 External Alert Ingestion (SACHET, IMD, CWC, INCOIS)
- **Classification:** **Requires further investigation** (`DEC-06`)
- **Required Technologies:** Background worker (atomic claiming, retries, dead-letter queue, duplicate prevention, crash recovery), CAP XML/JSON normalizer, adapter pattern (`AlertSourceAdapter`).
- **External APIs:** SACHET (NDMA CAP), IMD, CWC, INCOIS.
- **Data Requirements:** `alert_sources`, raw source payload archive, normalized `alerts`.
- **Connectivity Dependencies:** Server-side outbound HTTPS access; feed availability and uptime SLAs.
- **Security Implications:** Spoofed/unauthenticated feeds or XML entity injection (XXE) if CAP XML is parsed unsafely. Per `DEC-06`, **no external feed may be treated as verified or auto-published until authenticity, permissions, and publication policy are verified**.
- **Known Limitations:** Public API stability, authentication requirements, polygon granularity, and rate limits for these Indian agencies are **not verified** in Phase 0.
- **Complexity:** Medium–High (integration & normalization fragility).
- **Potential Failure Scenarios:** Upstream feed format changes silently, feed downtime during cyclone peak, duplicate ingestion.
- **Recommended Approach:** Build the `AlertSourceAdapter` interface and CAP mock/simulator adapter (`[SIMULATED]`) in MVP; defer live agency ingestion until formal authenticity, permissions, and publication policy verification are completed.

### 3.6 Multilingual Support & Bhashini / AI Alert Intelligence
- **Classification:** **Feasible with limitations** (Static 6-language human-reviewed templates + bounded prerecorded clips = MVP; Bhashini, online TTS, full downloadable audio packs & Gemini = Post-MVP/Tier 4 per `DEC-07`, `DEC-13`)
- **Required Technologies:** i18n JSON resource bundles, PostgreSQL `language_resources` (tracking provenance, reviewer, content version), bounded static prerecorded clip assets, optional Bhashini REST adapter (Post-MVP), optional Gemini SDK adapter (`AI_ENABLED=false` default).
- **External APIs:** Bhashini (ULCA), Gemini API (deferred/optional).
- **Data Requirements:** `alert_translations` (`is_reviewed`, `reviewer_id`, `provenance`, `version`), `language_resources`.
- **Connectivity Dependencies:** Human-reviewed text templates and bounded essential clips work reliably; Bhashini and Gemini require online server-to-API connectivity.
- **Security Implications:** Prompt injection from external alert/citizen text; DPDP privacy breach if citizen PII is sent to external LLM; unsafe medical/evacuation hallucination.
- **Known Limitations:** Bhashini onboarding and Tamil disaster-domain accuracy require verification; online TTS, dynamic audio synthesis, full downloadable offline audio packs, and expanded audio libraries are deferred until language quality, reliability, and safety are validated (`DEC-07`).
- **Complexity:** Medium (Curated i18n + bounded clips) / High (Automated MT + Review + Dynamic Audio).
- **Recommended Approach:** Ship MVP with human-reviewed UI & safety templates in all 6 languages (`ta`, `en`, `hi`, `te`, `ml`, `kn`), bounded prerecorded language-reviewed clips for essential emergency guidance with mandatory text fallback (non-blocking for core workflows), deterministic fallbacks to reviewed source-language content, never auto-publishing machine-translated or AI-generated emergency instructions, and keeping `AI_ENABLED=false` by default (`DEC-13`).

### 3.7 Spatial Clustering, Duplicate Suggestions & Explainable Prioritization
- **Classification:** **Feasible for MVP**
- **Required Technologies:** PostGIS (`ST_DWithin`, spatial indexes), deterministic scoring engine in TypeScript.
- **External APIs:** None.
- **Data Requirements:** `distress_requests`, `incidents`, `incident_requests`, `incident_priority_history`.
- **Connectivity Dependencies:** Server-side online computation for coordinators.
- **Security Implications:** Auditability of coordinator priority overrides (`override_reason`).
- **Known Limitations:** Dense urban localities (e.g., North Chennai) vs. sparse rural delta villages require different clustering radii; missing GPS degrades spatial matching to locality/text fallback.
- **Complexity:** Medium.
- **Recommended Approach:** Use transparent rule-based scoring (weights configurable by Admin/Region) + PostGIS radius/time candidate suggestions, always keeping humans in control of grouping and overrides.

### 3.8 Resource, Team, Assignment & Field Operations
- **Classification:** **Feasible for MVP**
- **Required Technologies:** Transactional PostgreSQL updates with optimistic locking (`version`), RBAC + assignment-ownership middleware, offline responder IndexedDB queue.
- **External APIs:** None (optional map routing links open native device maps when online).
- **Data Requirements:** `resources`, `resource_availability`, `resource_inventory_movements` (idempotent, negative-inventory prevented), `response_teams`, `assignments`, `field_updates`, `resolution_reports`, `assignment_household_outcomes`, `is_simulated` flag.
- **Connectivity Dependencies:** Coordinator dispatch requires connectivity; responder viewing & status updates work offline for pre-fetched active tasks.
- **Security Implications:** Strict least-privilege masking of household PII; immediate revocation on completion/cancellation/reassignment.
- **Known Limitations:** Consumable supplies vs. reusable vehicles/boats behave differently; concurrent coordinator assignments require locking.
- **Complexity:** Medium–High.
- **Recommended Approach:** Separate reusable assets/teams from consumable inventory (`Correction E`); enforce concurrency-safe transitions, per-household outcomes, and preservation of stale/rejected offline responder notes for authorized coordinator review (`RDM-03`).

### 3.9 Offline Interactive Mapping (Leaflet + OSM)
- **Classification:** **Feasible with limitations** (Online OSM viewing for MVP dev/demo; Self-hosted PMTiles for offline/production)
- **Required Technologies:** Leaflet (or MapLibre GL), OpenStreetMap data, PMTiles / self-hosted tile server (post-MVP for offline packs).
- **External APIs:** Public OSM tile/Nominatim servers (subject to strict usage policies—unsuitable for high-traffic production or offline caching).
- **Connectivity Dependencies:** Live raster tiles require internet; offline maps require pre-packaged district vector tiles.
- **Known Limitations:** Storing multi-zoom raster tiles for Tamil Nadu districts exceeds practical mobile browser budgets.
- **Complexity:** Medium (online Leaflet) / High (offline regional vector tile packs).
- **Recommended Approach:** Use Leaflet online for MVP demonstration with a strict **non-map fallback** (GPS pin capture + structured district/taluk/locality + text landmark + shelter list) that functions 100% offline.

### 3.10 SMS / Email / Web Push Notifications
- **Classification:** **Deferred (`DEC-11`)** (SMS until TRAI DLT verified) / **Feasible for MVP** (In-app DB-backed notifications)
- **Required Technologies:** Region/user-scoped SSE + authenticated polling for in-app updates, VAPID Web Push (Post-MVP), SMTP provider (Post-MVP), Indian SMS gateway (Tier 4).
- **External APIs:** SMS Gateway (TRAI DLT compliant), Email provider, browser push services (FCM/APNs).
- **Known Limitations:** India's TRAI DLT mandates pre-registered entity/header/exact templates before sending SMS; iOS Web Push requires Home Screen PWA installation.
- **Recommended Approach:** Build authoritative **in-app notifications** as MVP default (`DEC-11`) + `notification_delivery_logs`; **defer SMS completely** until TRAI DLT requirements, sender identity, entity registration, and approved templates are verified (`DEC-11`).

### 3.11 Future BLE Mesh Relay (Blueprint Section 8.5)
- **Classification:** **Not recommended for the initial release**
- **Technical Reality:** Web Bluetooth APIs lack background scanning, peripheral advertising, and iOS Safari support; browser PWAs cannot run reliable device-to-device store-and-forward mesh networks.
- **Recommended Approach:** Exclude completely from Phases 0–10; revisit only as a native Android/iOS mobile app initiative post-MVP.

---

## 4. Geographic Data Sources & Licensing Assessment (Tamil Nadu & India)

For accurate Tamil Nadu district, taluk, and locality containment queries (`FR-REG-01`), authoritative polygon boundaries are required:
- **Authoritative Official Boundaries (Survey of India / Census of India / Tamil Nadu GIS / LGD - Local Government Directory):** Official administrative boundaries in India carry specific dissemination/licensing terms and format variations; availability of machine-readable GeoJSON/Shapefile boundaries matching current 38 Tamil Nadu districts (after recent district bifurcations) must be verified before seeding production regions.
- **Open Alternatives (OpenStreetMap administrative boundaries / GeoBoundaries / DataMeet):** Community-maintained datasets often carry ODbL or CC-BY licenses; however, boundary accuracy, attribution obligations (ODbL share-alike vs. display attribution), and up-to-date taluk splits must be audited prior to use.
- **Phase 0 Recommendation:** For MVP demonstration in **one Tamil Nadu district**, validate and load a documented, license-compliant GeoJSON boundary dataset with explicit source/license metadata stored in `docs/`, without hardcoding unverified national boundary claims.

---

## 5. Summary of Offline vs. Online-Only Capabilities

| Capability | Truly Offline-Capable? | Prerequisite / Constraint |
|---|---|---|
| View preparedness checklists & safety guides | **Yes** | User must have loaded PWA online once prior to blackout. |
| View previously fetched alerts & shelters | **Yes (with staleness badge)** | Displays last-synced timestamp; cannot receive *new* alerts offline. |
| Capture distress request & queue locally | **Yes** | Stored in IndexedDB as `Saved Locally / Queued`; not received by server until synced. |
| Live citizen status tracking & server ref ID | **No (Online required)** | Server acknowledgement needed to issue authoritative Reference ID & live status. |
| Coordinator triage, clustering, dispatch | **No (Online required)** | Requires consistent multi-user transactional database state. |
| Responder view assigned tasks & log updates | **Yes (Pre-fetched only)** | Active assignments must be cached while online; updates queue until reconnection. |
| Real-time AI simplification / Bhashini MT | **No (Online required)** | Requires server outbound API access; falls back to cached templates offline. |
