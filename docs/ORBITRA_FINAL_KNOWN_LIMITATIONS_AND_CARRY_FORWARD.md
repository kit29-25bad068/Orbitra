# ORBITRA — Final Known Limitations, Discrepancies & Carry-Forward Conditions

**Workspace:** `C:\Users\Lenovo\Documents\Antigravity\Orbitra`  
**Audit Date:** 2026-11-30  
**Scope:** Phases 0–10 Independent Closure Audit

---

## 1. Preserved Operational & Production-Readiness Limitations

1. **Distress Write Throughput vs. Production Target (`DEC-01`):**
   - **Measured Local Benchmark:** Transactional distress write surge against single-container local Docker PostgreSQL 16 (`orbitra-postgis`) achieved `300/300` HTTP `201` (`0` errors) at **`19.9 req/s`**, `p50 = 900.6 ms`, **`p95 = 3271.33 ms`**, `p99 = 3726.26 ms`.
   - **Gap:** The planning target of **`100 writes/second` (`p95 <= 500 ms`)** has **not** been demonstrated. Production-grade PostgreSQL hardware/IOPS sizing, PgBouncer/connection-pool tuning, and staging `k6` verification remain mandatory before production launch.
2. **DPDP Act (2023) & Legal Review Gate (`DEC-12`):**
   - Formal legal review of privacy notices, data retention (`90d`/`180d` anonymization), and citizen consent/data-handling obligations under applicable Indian law is **required prior to any real citizen data ingestion**.
3. **Deferred External Integrations & Locked Flags (`DEC-06`, `DEC-11`, `DEC-13`):**
   - `AI_ENABLED=false`, `SMS_ENABLED=false`, and `EXTERNAL_ALERT_AUTO_PUBLISH=false` remain strictly locked.
   - **SMS Notifications:** Deferred pending TRAI DLT registration (entity ID, sender ID, approved multilingual templates); `notification_delivery_logs` records `SMS_DEFERRED` (`DEFERRED_DISABLED`).
   - **External Alert Feeds:** Only simulated CAP feed adapter exists; live CAP/NDMA/IMD feeds require independent source verification and `DEC-06` two-person publication governance.
4. **Password-Reset Outbound Transport (Phase 3):**
   - `POST /api/v1/auth/password/forgot` (`202` anti-enumeration) generates single-use SHA-256 tokens, revokes sessions on reset, queues `background_jobs`, and invokes `onPasswordResetTokenIssued`, but **outbound email/SMS delivery transport is `NOT IMPLEMENTED`** in MVP.
5. **Shelter Creation UI Form (Phase 4):**
   - `POST /api/v1/shelters` is implemented and RBAC/integration-tested on the backend, while `SheltersPanel.tsx` provides directory browsing, offline snapshot caching, stale/unverified warnings, and `PATCH /shelters/:shelterId/status` only (no dedicated UI form for creating new shelters).
6. **Non-Production Authorization Status:**
   - **No live emergency operations** and **no production deployment** are authorized by this Phase 0–10 closure audit. ORBITRA is **not production-ready**.

---

## 2. Resolved Historical Discrepancies

| Discrepancy Investigated | Audit Finding & Classification | Exact Resolution |
|---|---|---|
| **Phase 0 Decision Register (`DEC-01..14` vs `DEC-01..13`)** | **Verified (`DEC-01`–`DEC-14`)** | `docs/phase-0/ORBITRA_PHASE_0_OWNER_DECISION_REGISTER.md` contains **14** approved decisions (`DEC-01` through `DEC-14`, where `DEC-14` governs the dependency-aware roadmap and `RDM-01`–`RDM-06`). |
| **Phase 6 test count `58` vs. latest backend count `45`** | **Scope Difference (Not a test removal)** | In `ORBITRA_PHASE_6_REMEDIATION_COMPLETION_REPORT.md` (§3), **`58`** was the **combined monorepo total** (`7` shared + `38` backend + `13` frontend across `14` files). In Phases 7–10, backend tests **expanded** from `38` to **`45`** (`12` files) and frontend from `13` to **`18`** (`8` files), yielding **`70` Vitest tests (`21` files) + `1` Chrome Playwright E2E test**. |
| **`AUD-FIN-02` Carry-Forward Description Drift** | **Resolved in Code & OpenAPI Metadata** | `ORBITRA_PHASE_6_FINAL_CONTRACT_CLARIFICATION_REPORT.md` (§3) defined `AUD-FIN-02` as `/analytics/overview` role-conditional `anyOf` (`analytics:read_region` vs `analytics:read_platform`). Runtime code (`backend/src/routes/adminRouter.ts` & `phase9NotificationsAnalyticsAdmin.test.ts`) implements `AUD-FIN-02` properly, and `docs/phase-1/openapi.yaml` `x-required-permissions` metadata has now been aligned to explicit role-conditional `anyOf`. Separately, `ORBITRA_PHASE_6_REMEDIATION_COMPLETION_REPORT.md` (§5.3) misattributed `AUD-FIN-02` to `AUDIT_RETENTION_YEARS` / `audit_logs` archiving (which is `DEC-12` worker retention, also implemented in Phase 9). |
| **Phase 4 Shelter Creation UI** | **Intentional Phase-Boundary Omission** | Documented in `ORBITRA_PHASE_4_COMPLETION_REPORT.md` (§1); `POST /shelters` remains backend-only without a UI form in `SheltersPanel.tsx`. |
| **Phase 3 Password-Reset Delivery** | **Intentional MVP Deferral** | Documented in `ORBITRA_PHASE_3_COMPLETION_REPORT.md` (§1); endpoint & token lifecycle are verified, while external email/SMS transport remains `NOT IMPLEMENTED`. |
| **Playwright Gate (Phase 6 → Phase 8)** | **Resolved in Phase 8** | Earlier Phase 6 reports noted Playwright binaries were absent under Phase 6's no-install boundary; Phase 8 installed `@playwright/test` dev-only and executed `e2e/orbitra.e2e.spec.mjs` in real Chrome against live Express + Vite PWA + PG16 (`1 passed`). |

---

## 3. Mandatory Pre-Production Carry-Forward Checklist

1. Provision production/staging PostgreSQL 16+ / PostGIS 3.4+ with production connection pooling, run `k6` (`scripts/perf/distress-surge.k6.js`), and validate `>= 100 req/s` (`p95 <= 500 ms`).
2. Complete formal DPDP Act (2023) legal review and publish final privacy/retention notices.
3. Complete TRAI DLT registration and verified external CAP feed/email transport integrations only under explicit future authorization.

---

## Carry-Forward Update (2026-12-14): Citizen Emergency Profile & Quick Emergency (`DEC-04-ADD`)

1. **Implemented Additive Features:** Optional Citizen accounts, admin-assisted Citizen recovery (`SMS_ENABLED=false` & no email provider -> no fake OTP), household member count & residence type, saved Home/Work/Other locations, fresh `LIVE_GPS` vs saved-location distinction, Quick Emergency (`/quick-emergency`), editable browser Web Speech API dictation (zero AI/audio uploads), and ownership-scoped emergency history.
2. **Intentionally Deferred:** Household exposure notifications remain deferred until verified spatial hazard polygons are approved (district/locality matching is disallowed); raw audio/photo distress attachments remain deferred (`DEC-02`).
3. **Production Gate Unchanged (`DEC-12`):** Production deployment or real citizen data onboarding remains **NOT AUTHORIZED** until DPDP Act (2023) legal review, TRAI DLT / transport approvals, and load-test targets (`100 req/s` `p95 <= 500 ms`) are signed off.
