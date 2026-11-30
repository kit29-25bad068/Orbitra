# 07 — ORBITRA Offline-First & Synchronization Architecture

**Project:** ORBITRA  
**Phase:** Phase 1 — Architecture & Engineering Specifications  
**Scope:** Area E — Service Worker, IndexedDB, Sync Engine, Conflicts, Freshness & Fallbacks  
**Document Status:** Phase 1 Specification

---

## 1. Service Worker & Workbox Caching Boundaries

### 1.1 Precache vs. Runtime Cache Strategy
- **Core App Shell (Precached via `vite-plugin-pwa` / Workbox):** HTML shell, Citizen JS/CSS chunks (`~300 KB` gzipped target per `DEC-01`), 6-language UI JSON bundles (`ta`, `en`, `hi`, `te`, `ml`, `kn`), and core icons/fonts.
- **Preparedness & Bounded Audio Clips (`NetworkFirst` / `StaleWhileRevalidate` + Versioned Cache):** Reviewed guides, checklists, emergency contacts, and the bounded prerecorded human-reviewed emergency clips (`DEC-07`). Full downloadable audio packs are **excluded** (`DEC-07`).
- **Dynamic Operational Data (`NetworkFirst` with IndexedDB Snapshot Fallback):** Published regional alerts and Shelter Directory (`shelters`), storing `last_synced_at` and `last_verified_at` timestamps.
- **Never Cached in Service Worker HTTP Cache:** Staff `/auth/*`, `/coordinator/*`, `/admin/*`, and `/distress-requests/track` responses (`Cache-Control: no-store`).

### 1.2 Cold-Start Constraint & Persistent Storage
- **Prior Online Visit Required:** A PWA cannot intercept requests or render offline unless loaded once online. Pre-disaster preparedness guides encourage "Install ORBITRA" (`beforeinstallprompt` / iOS instructions).
- **Storage Persistence:** On launch, request `navigator.storage.persist()` (supported on Chromium Android/desktop) and handle quota/eviction gracefully without crashing.

---

## 2. IndexedDB Schema Boundaries (`orbitra_offline_v1`)

| Object Store | Purpose | Retention & Security Boundary |
|---|---|---|
| **`distress_outbox`** | Stores Citizen offline `DRAFT`, `SAVED_LOCALLY`, `QUEUED`, `SYNCHRONIZING`, `ACTION_REQUIRED`, and `SERVER_CONFIRMED` receipts (`clientSubmissionId`, payload, `retryCount`, `lastError`). | Retains confirmed receipt (`referenceCode`, `trackingSecret`) until user explicitly dismisses/clears or clears site data. |
| **`preparedness_cache`** | Stores cached guides, checklists, contacts, and shelters (`lastVerifiedAt`, `isStale`). | Public non-PII safety data; refreshed on every online sync. |
| **`family_emergency_card`** | **Device-Only (`DEC-08`):** Household emergency contacts, blood groups, chronic meds, meeting points. | **ZERO server sync.** Must expose one-tap **Delete Family Card** button, shared-device privacy warning, and Safari/browser storage-loss disclaimer. |
| **`responder_active_tasks`** | Pre-fetched active `assignments` + minimum household info for offline Field Responders. | **Strictly active tasks only.** Auto-purged on logout, session revocation, `401/403`, or assignment completion/cancellation (`DEC-03`/Least Privilege). |
| **`responder_outbox`** | Queued offline `field_updates` and completion payloads (`clientUpdateId`, `assignmentId`, `clientRecordedAt`, `syncStatus`). | Flushed on reconnect; `409 Conflict` marks local record `CONFLICT_PRESERVED_FOR_REVIEW` and removes active task PII. |

---

## 3. Synchronization State Machine & Safeguards

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> SAVED_LOCALLY : Saved in IndexedDB
    SAVED_LOCALLY --> QUEUED : User submits while offline / flaky
    QUEUED --> SYNCHRONIZING : Network / lifecycle trigger
    SYNCHRONIZING --> SERVER_CONFIRMED : HTTP 200/201 Server Ack received
    SYNCHRONIZING --> QUEUED : Network drop / 5xx / 429 (retryable=true, exponential backoff)
    SYNCHRONIZING --> ACTION_REQUIRED : 400/422 (retryable=false)
    SYNCHRONIZING --> CONFLICT_PRESERVED : 409 Conflict (Responder stale transition)
```

### 3.1 Hybrid Sync Triggers (iOS & Firefox Compatibility)
Because `BackgroundSync` (`SyncManager`) is unsupported on iOS Safari and Firefox:
1. **Primary Triggers (All Browsers):** `window` `online` event, `document` `visibilitychange` (`visible`), `window` `focus`, app startup, and foreground `15s → 60s` backoff timer while queue is non-empty.
2. **Progressive Enhancement (Chromium):** Register `orb-sync-queue` with `SyncManager` when available.
3. **UI Honesty Rule:** Any item in `DRAFT`, `SAVED_LOCALLY`, `QUEUED`, or `SYNCHRONIZING` **must** display an amber/red banner: *"Saved on device only — NOT yet received by rescue center. Keep or reopen ORBITRA when signal returns."*

### 3.2 Exponential Backoff, Lost HTTP Response & Conflict Rules
- **Backoff Schedule:** `2s → 5s → 15s → 45s → 120s` (capped at 5 min with ±20% jitter).
- **Idempotency & Lost HTTP Response Recovery (`DB-10`, `API-05`):** Client sends `Idempotency-Key: <UUIDv4>` equal to `clientSubmissionId`/`clientUpdateId` (`400` if mismatched). If server commits `201` but network drops before client receives response, client retains `QUEUED` state and retries with the **identical `Idempotency-Key`**. Server returns the cached response from `idempotency_records` (48h TTL; post-expiry duplicates still blocked by domain `UNIQUE` constraints returning `409 DUPLICATE_SUBMISSION_EXPIRED`).
- **Responder `409 OFFLINE_ASSIGNMENT_STALE_CONFLICT` (`API-07`, `RDM-03`):** When a responder syncs updates for an assignment cancelled/reassigned online, server preserves the field note (`PRESERVED_FOR_REVIEW`), returns `409` with `conflictDetails` (`serverCurrentStatus`, `preservedFieldUpdateId`, `localCacheAction: "PURGE_TASK_CACHE"`), and client marks the local item `CONFLICT_PRESERVED` while immediately purging cached household PII. Coordinators reconcile preserved notes via `POST /assignments/{id}/conflict-notes/{updateId}/resolve`.

---

## 4. Explicit Fallbacks & Non-BLE Boundary

- **Audio Failure Fallback (`DEC-07`):** Reviewed text instructions always render independently; audio clips fail silently to text without blocking alerts, preparedness, or distress submission.
- **Map Failure Fallback (`ADR-07`):** When Leaflet tiles cannot load offline, UI renders structured GPS coordinate capture (`navigator.geolocation`), District/Taluk/Locality selectors, landmark input, and distance-sorted cached Shelter Directory.
- **Browser BLE Mesh Boundary (`Blueprint 8.5`):** Standard browser PWAs cannot perform reliable background BLE scanning, peripheral advertising, or iOS Web Bluetooth. **BLE mesh is strictly excluded from Phases 0–10** and never represented in the PWA UI.
