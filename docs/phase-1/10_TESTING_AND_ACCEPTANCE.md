# 10 — ORBITRA Testing, Quality Engineering & Traceability Matrix

**Project:** ORBITRA  
**Phase:** Phase 1 — Architecture & Engineering Specifications  
**Scope:** Area H (Testing & Quality Engineering) & Section 5 (End-to-End Traceability Matrix)  
**Document Status:** Phase 1 Specification (`DEC-01`, `RDM-01`, `RDM-05` — Planning Targets vs. Measured Results Separated)

---

## 1. Continuous Quality Engineering Strategy (`RDM-01`, `RDM-05`)

Testing executes continuously from **Phase 2 through Phase 10**—no phase exits without reproducible passing test artifacts:

1. **Unit Testing (`Vitest`):** Domain logic in isolation (deterministic priority scoring, two-person alert state machine, volunteer lifecycle transitions, inventory arithmetic, Zod schemas, PII log redaction).
2. **Integration Testing (`Vitest` + Ephemeral PostgreSQL/PostGIS):** Real SQL/PostGIS queries (`ST_DWithin`, `ST_Contains`), `audit_outbox` transaction atomicity (`RDM-02`), `idempotency_records` replay, optimistic locking `409` conflicts, `SKIP LOCKED` worker claiming & DLQ.
3. **API Contract Testing:** Validate live Express responses against [openapi.yaml](./openapi.yaml) schemas and uniform `ErrorEnvelope` (`retryable` flag accuracy).
4. **End-to-End Testing (`Playwright`):** Full multi-role vertical flows (Phases 4–9) culminating in the 14-step Tamil Nadu flood demonstration scenario (Phase 10).
5. **RBAC & Region Isolation Testing:** Automated negative security matrix verifying `401/403` across all 5 roles, `PENDING_VERIFICATION` volunteers, cross-region IDs, inactive responders, and author self-publication (`DEC-06`, `DEC-10`).
6. **Offline & Synchronization Testing (`Playwright` network emulation):** Simulate offline mode, tab close/reload, dropped HTTP responses after server commit, and server-side assignment cancellation before reconnect (`RDM-03`). Verify `Saved Locally` never displays `Server Confirmed` before HTTP `200/201`.
7. **Security Testing:** Automated CSRF rejection checks, URL-token leakage checks, brute-force `/track` throttling, CGNAT burst tolerance, SQLi/XSS payload fuzzing, and `npm audit` / dependency vulnerability gates.
8. **Performance & Surge Testing (`k6` & Vite Bundle Check):** Measure Citizen bundle size (`<= 300 KB` gz planning target) in Phase 4/10 and `k6` distress intake surge (`p95 <= 500 ms @ 100 req/s` planning target) + dashboard queries (`p95 <= 1,500 ms` planning target) in Phase 10. **Status:** All performance metrics are *Phase 1 planning targets*, not measured results.
9. **Accessibility & Multilingual Testing:** `Playwright` + `@axe-core/playwright` across all 6 languages (`ta`, `en`, `hi`, `te`, `ml`, `kn`), verifying Unicode script rendering, zero missing i18n keys, content-tier badges, and text fallback when audio is unavailable (`DEC-07`).
10. **Simulation-Data Isolation Testing (`DEC-03`):** Verify `is_simulated = true` records never appear in default `GET /alerts`, `GET /coordinator/distress-requests`, or `GET /analytics/overview`, always carry `[SIMULATED]` UI markers, and purge cleanly without deleting `is_simulated = false` data.

---

## 2. End-to-End Requirements & Decision Traceability Matrix

| Phase 0 Req / Decision | Phase 1 Spec Section | API / Data Component | Verifiable Acceptance Criterion | Test Strategy |
|---|---|---|---|---|
| `FR-AUTH-01/02`, `DEC-04` | `01` §2.1, `04` §2.1, `08` §2 | `POST /distress-requests`, `POST /distress-requests/track`, `request_access_tokens` | Guest submits & tracks without registration; hashed secret only; zero URL secrets; throttles after 5 bad guesses. | Integration + Security + E2E (Ph 6) |
| `FR-AUTH-04/05`, `DEC-10` | `01` §2.1, `04` §1–3, `06` §7 | `users`, `roles`, `sessions`, `volunteer_profiles`, `/auth/*`, `/volunteers/*` | Exactly 5 roles; `PENDING_VERIFICATION` volunteer receives `403` on ops; session revocation blocks sync. | Negative RBAC + Integration (Ph 3) |
| `FR-REG-01`–`05`, `DEC-05` | `01` §2.2, `03` §3.1, `04` §3 | `regions`, `districts`, `localities`, `geographic_boundaries`, `user_region_assignments` | Cross-region reads/SSE return `403`; zero cross-region transfer UIs in MVP; manual locality fallback works without GPS. | Integration + RBAC + E2E (Ph 3, 6) |
| `FR-ALT-01/02/03`, `DEC-06` | `01` §2.3, `03` §3.3, `05` §1.4, `06` §4 | `alerts`, `alert_sources`, `POST /alerts/{id}/{validate,submit-review,review,authorize,publish,withdraw,supersede}` | DB & API enforce `author != reviewer`, `author != authorizer`, `reviewer != authorizer`, `author != publisher`, complete approval timestamps, and block direct `DRAFT → PUBLISHED` (`409`); external feeds never auto-publish. | Unit + DB Constraint + Security (Ph 5) |
| `FR-ALT-05`, `DEC-03`, `API-01`, `API-09` | `01` §2.3, `03` §1.1, `05` §1.3 & §1.8 | Composite `(id, is_simulated)` FKs across all operational tables; public `GET /alerts`; `/admin/simulated-data/purge` | Public endpoints force `is_simulated=false`; guest `isSimulated=true` rejected (`403`); composite FKs block cross-mode linking; purge dry-run & confirmation phrase leave `0` real rows affected. | Isolation Integration + DB FK + Purge E2E (Ph 5–10) |
| `FR-LOC-01`–`05`, `DEC-13` | `01` §2.3, `02` §3, `08` §4 | `alert_translations`, `language_resources`, `AI_ENABLED=false` config | 6 languages render; MT never auto-publishes; core flows pass 100% with `AI_ENABLED=false` and zero external AI calls. | i18n Unit + E2E + Config Test (Ph 2, 5) |
| `FR-LOC-06`, `DEC-07` | `01` §2.3, `05` §3, `07` §1 & §4 | `audio_clips`, `GET /audio-clips`, preparedness/alert UI | Bounded prerecorded reviewed clips only; reviewed text mandatory fallback; audio failure does not block reporting/alerts; no online TTS/full packs. | Contract + E2E Fallback Test (Ph 4–5) |
| `FR-PREP-01/02`, `RDM-06` | `01` §2.4, `03` §3.2, `09` §3 | `preparedness_guides`, `emergency_checklists`, `emergency_contacts`, `shelters`, `/preparedness/*`, `/shelters*` | Phase 4 backend + UI delivers guides & shelters with `last_verified_at` and stale/unverified badges; scoped write auth enforced. | Full-stack Phase 4 Integration + E2E (Ph 4) |
| `FR-PREP-03`, `DEC-08` | `01` §2.4, `07` §2, `08` §3 | IndexedDB `family_emergency_card` (0 server endpoints) | Card persists locally offline, exposes one-tap deletion + privacy/eviction notices, triggers 0 network requests. | Playwright Network-Spy + Offline E2E (Ph 4, 8) |
| `FR-DIST-01`–`06`, `DEC-02`, `DEC-09`, `DB-01`, `DB-12` | `01` §2.5, `03` §3.4 & §4.1–4.2, `05` §1.5–1.6, `06` §1–2 | `distress_requests`, `distress_request_updates`, `idempotency_records`, `/distress-requests`, `/track`, `/append` | Structured text only; `/track` returns redacted PII response; lost HTTP retry replays `201`; Relative Append preserves original row & reconstructs `effective_*`; anonymization nulls `address_text` cleanly (`DB-01`). | Integration + Offline Abort + Retention Tests (Ph 6, 8, 9) |
| `FR-INC-01`–`04`, `FR-PRI-01`–`03`, `DB-08` | `01` §2.5–2.6, `03` §3.5, `06` §3 | `incidents`, `incident_requests`, `incident_relationships`, `incident_priority_history` | No self/duplicate relationship pairs; similarity `[0,1]`; unlink preserves household; priority override requires reason & writes history. | PostGIS Integration + Unit + E2E (Ph 6, 7) |
| `FR-RES-01/02`, `FR-OPS-01`–`03`, `RDM-03`, `DB-04`, `DB-09`, `API-07` | `01` §2.6, `03` §3.6 & §4.3, `05` §1.2, `06` §5–6 | `resources`, `resource_inventory_items` (`on_hand`/`reserved`/`available`), `resource_inventory_movements`, `assignments`, `assignment_household_outcomes`, `field_updates` | Composite `(id, region_id, is_simulated)` FKs block cross-region/sim dispatch; stock `reserved <= on_hand` & `>= 0`; per-household outcomes required; stale offline updates return `409 OFFLINE_ASSIGNMENT_STALE_CONFLICT` with `conflictDetails` & preserve notes. | Concurrency Integration + Offline Conflict E2E (Ph 7, 8) |
| `FR-NOTIF-01`, `DEC-11`, `Correction I` | `01` §2.7, `05` §2, `08` §1 | `notifications`, `GET /events` (SSE), `GET /events/poll` | In-app notifications authoritative; SMS disabled (`SMS_ENABLED=false`); SSE scoped to region/user with `Last-Event-ID`. | SSE Reconnect + AuthZ Test (Ph 5, 9) |
| `NFR-AUD-01`, `RDM-02`, `DEC-12` | `01` §3, `03` §3.7 & §4.1, `08` §3 | `audit_outbox`, `audit_logs` | Committed sensitive mutations guarantee outbox row; runtime role cannot `UPDATE/DELETE` `audit_logs`; PII anonymization preserves audit logs; legal review gate before prod. | ACID Rollback + DB Privilege + Retention Test (Ph 2, 9, 10) |
| `NFR-PERF-01/02`, `NFR-REL-01`, `DEC-01` | `01` §3, `02` §4–5, `09` §3 | Vite bundle, `background_jobs`, PostgreSQL + WAL backups | Planning targets (`~300 KB` gz shell, `p95 <= 500ms @ 100 req/s`, `RTO <= 4h`, `RPO <= 15m`) verified via CI, `k6`, and Phase 10 restore drill. | CI Bundle + `k6` + Restore Drill (Ph 4, 9, 10) |
