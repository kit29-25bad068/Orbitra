# 06 — ORBITRA Core Operational Workflows (Phase 1 Specification)

**Project:** ORBITRA  
**Phase:** Phase 1 — Architecture & Engineering Specifications  
**Scope:** Area F — Lifecycles, State Machines, Sequence Diagrams & Failure Scenarios  
**Document Status:** Phase 1 Specification

---

## 1. Citizen Distress Reporting & Guest Tracking (With Lost-Response Recovery)

```mermaid
sequenceDiagram
    actor Citizen
    participant App as Citizen PWA
    participant IDB as IndexedDB
    participant API as Distress Service
    participant DB as PostgreSQL

    Citizen->>App: Fill structured text distress form (`DEC-02`)
    App->>IDB: Save Draft + UUIDv4 `clientSubmissionId` (State: SAVED_LOCALLY)
    alt Network Offline
        App->>IDB: Transition State = QUEUED
        App-->>Citizen: Show "Saved Locally / Queued — NOT yet sent to rescue center"
    else Network Online / Reconnected
        App->>API: POST /distress-requests (Idempotency-Key: clientSubmissionId)
        API->>DB: Tx: Insert distress_request + hashed token + audit_outbox + idempotency_record
        DB-->>API: Committed (`referenceCode`, `trackingSecret`)
        alt HTTP Response Dropped Before Client Receives Ack
            App->>IDB: Keep QUEUED + mark retry pending
            App->>API: Retry POST /distress-requests (Same Idempotency-Key)
            API->>DB: Lookup idempotency_records -> Return cached 201 payload
        end
        API-->>App: 201 Created (`referenceCode`, `trackingSecret`)
        App->>IDB: Transition State = SERVER_CONFIRMED + Store Receipt
        App-->>Citizen: Display Confirmed Receipt + Copyable Reference & Secret
    end
```

- **Failure Scenarios:**
  - *422 Validation Error:* Sync halts retries (`retryable: false`) and marks draft `ACTION_REQUIRED` so citizen corrects missing field without losing text.
  - *5 failed `/track` guesses:* Exponential throttle triggers `locked_until` (`429`); citizen may contact helpline/coordinator for token re-issuance.

---

## 2. Non-Destructive Relative Append & Household Preservation (`DEC-09`, `DB-12`)

- **States:** Original `distress_requests` columns (`affected_count`, `water_depth_cm`, `urgency_level`, `notes`, `address_text`) remain untouched.
- **Flow:** Guest (presenting `referenceCode` + `trackingSecret` via `POST /distress-requests/{id}/append` with `Idempotency-Key`) OR an authorized Regional Coordinator acquires a row lock (`SELECT ... FOR UPDATE`), validates request is not `CLOSED`/`DUPLICATE_CLOSED`, verifies `effective_affected_count + affected_count_delta >= 1` (`422` otherwise), inserts a sequenced `distress_request_updates` row with previous and resulting effective snapshots (`sequence_no`), updates `effective_*` columns on `distress_requests`, and emits an `audit_outbox` record (`actor_token_id` for guests, `actor_user_id` for coordinators).
- **Failure Scenario:** Invalid/expired tracking secret returns `401` (`INVALID_TRACKING_CREDENTIALS`); duplicate network retry returns cached `201` via `Idempotency-Key`; concurrent appends serialize cleanly via `FOR UPDATE`.

---

## 3. Incident Creation, Advisory Clustering & Household Preservation (`Correction D`)

```mermaid
stateDiagram-v2
    [*] --> OPEN
    OPEN --> VERIFIED : Coordinator verifies
    VERIFIED --> IN_PROGRESS : Assignment dispatched
    IN_PROGRESS --> RESOLVED : All linked household outcomes recorded
    RESOLVED --> CLOSED : Audit & summary verified
    OPEN --> INVALID : False alarm verified
    OPEN --> DUPLICATE_CLOSED : Linked households moved to master incident
```

- **Clustering Flow:** PostGIS queries active requests within configurable spatial radius (`ST_DWithin`) and time window, creating advisory `incident_relationships` (`POTENTIAL_DUPLICATE`). Coordinators explicitly confirm linking (`POST /incidents/{id}/requests`) or unlinking (`DELETE /incidents/{id}/requests/{reqId}`). **Zero automatic deletion or merging of `distress_requests`.**

---

## 4. Two-Person Alert Lifecycle (`DEC-06`, `DEC-03`)

```mermaid
stateDiagram-v2
    [*] --> DRAFT : Coordinator authors
    DRAFT --> VALIDATION : POST /validate (geography & schema)
    VALIDATION --> REVIEW : POST /submit-review
    REVIEW --> AUTHORIZED : POST /review + POST /authorize (Reviewer != Author; Authorizer != Author/Reviewer)
    AUTHORIZED --> PUBLISHED : POST /publish (Publisher != Author)
    PUBLISHED --> EXPIRED : expires_at reached
    PUBLISHED --> WITHDRAWN : POST /withdraw
    PUBLISHED --> SUPERSEDED : POST /supersede replacement published
```

- **Failure Scenarios:**
  - Same user attempts `REVIEW`, `AUTHORIZE`, or `PUBLISH` on their own alert, or same user performs both `REVIEW` and `AUTHORIZE` → DB `CHECK` constraint & API return `403 ALERT_SELF_APPROVAL_DENIED` + audit entry.
  - Direct out-of-order call (`DRAFT → PUBLISHED`) → `409 INVALID_ALERT_TRANSITION`.
  - External feed adapter receives CAP alert → enters `VALIDATION` (`is_verified_policy_approved = false`), never auto-published (`DEC-06`).
  - Translation provider fails → falls back to reviewed source-language text; prerecorded audio clip missing → falls back to reviewed text (`DEC-07`).

---

## 5. Resource Registration & Consumable Inventory Integrity (`DB-04`, `Correction E`)

- **Reusable Assets (`resources`, `response_teams`):** Transition `AVAILABLE ↔ ASSIGNED` via atomic `WHERE id = $1 AND region_id = $2 AND is_simulated = $3 AND version = $4 AND current_status = 'AVAILABLE'`. Concurrent second dispatch fails with `409 ASSIGNMENT_CONFLICT`.
- **Consumable Supplies (`resource_inventory_items`):** `quantity_available = quantity_on_hand - quantity_reserved`. Mutations (`RESTOCK`, `RESERVE`, `RELEASE`, `DISPATCH`, `RETURN`, `ADJUSTMENT`) execute inside `SELECT ... FOR UPDATE` transactions via `POST /inventory/movements` with `Idempotency-Key`. Append-only `resource_inventory_movements` enforces non-negative balances (`409 NEGATIVE_INVENTORY_PREVENTED`).

---

## 6. Assignment Dispatch, Field Responder Updates & Offline Cancellation Conflicts (`RDM-03`)

```mermaid
sequenceDiagram
    actor Coord as Coordinator
    participant API as Backend API
    participant DB as PostgreSQL
    actor Resp as Field Responder (Offline PWA)

    Coord->>API: POST /assignments (Incident + Boat + Responder, version=1)
    API->>DB: Lock resource + create Assignment (ASSIGNED) + audit_outbox
    Resp->>Resp: Pre-cache active assignment offline
    Note over Resp: Responder enters zero-signal flood zone
    Resp->>Resp: Record progress & household outcome offline in IndexedDB
    Note over Coord,DB: Meanwhile online, Boat breaks down; Coord cancels Assignment
    Coord->>API: POST /assignments/{id}/cancel (version=1 -> 2, CANCELLED)
    API->>DB: Update status=CANCELLED, release resource, revoke assignment_members
    Note over Resp,API: Responder regains connectivity and syncs queued update
    Resp->>API: POST /assignments/{id}/field-updates (expected/stale state)
    API->>DB: Detect assignment CANCELLED -> Store note in field_updates (`PRESERVED_FOR_REVIEW`)
    API-->>Resp: 409 CONFLICT (`ASSIGNMENT_NO_LONGER_ACTIVE`, note preserved for coordinator)
    Resp->>Resp: Purge active task PII cache from IndexedDB
    API-->>Coord: Notify via SSE (`CONFLICT_NOTE_PRESERVED`)
```

- **Per-Household Outcomes:** `POST /assignments/{id}/complete` requires an explicit outcome status (`ASSISTED`, `PARTIAL`, `UNABLE_TO_LOCATE`, `REFUSED`, `REFERRED`) for **every** active linked `distress_request_id` in the incident (`assignment_household_outcomes`).

---

## 7. Volunteer Onboarding & Verification Lifecycle (`Correction F`)

```mermaid
stateDiagram-v2
    [*] --> REGISTERED : Public registration
    REGISTERED --> PENDING_VERIFICATION : Profile, skills & region submitted
    PENDING_VERIFICATION --> VERIFIED : Regional Coordinator / Admin approves
    PENDING_VERIFICATION --> REJECTED : Verification declined
    VERIFIED --> SUSPENDED : Policy violation / Admin action
    SUSPENDED --> VERIFIED : Reinstated after review
```

- **Operational Gate:** Only `VERIFIED` state enables `GET /volunteers/opportunities`, task acceptance, and scoped `shelters:update_status` (if granted).
