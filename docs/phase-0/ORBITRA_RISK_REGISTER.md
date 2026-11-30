# ORBITRA — Structured Risk Register

**Project:** ORBITRA  
**Phase:** Phase 0 — Product Discovery & Technical Feasibility Audit  
**Document Status:** Approved Phase 0 Risk Register (Incorporating `DEC-01`–`DEC-14`)

---

## Risk Scoring Key
- **Probability / Impact:** `Low`, `Medium`, `High`
- **Severity:** `Low`, `Medium`, `High`, `Critical`

---

## 1. Technical & Offline Risks (`RSK-TECH`)

| Risk ID | Description | Prob. | Impact | Severity | Mitigation | Contingency Plan | Owner / Module |
|---|---|---|---|---|---|---|---|
| `RSK-TECH-01` | **iOS Safari / Firefox lack `BackgroundSync` API** and Safari evicts storage after ~7 days if not installed to Home Screen, causing unsent offline distress requests to wait or disappear. | High | High | **Critical** | Implement app-lifecycle sync triggers (`online`, `visibilitychange`, `focus`, startup), request `navigator.storage.persist()`, and display explicit "Keep/Reopen app to complete sync" warning. | Provide copyable offline draft export/SMS-text fallback summary for citizen to relay by voice/SMS if data cannot sync. | Offline Sync / Frontend |
| `RSK-TECH-02` | **PWA Cold-Start Failure:** First-time users arriving during an active internet blackout cannot load the app. | High | High | **High** | Keep core shell tiny (<300 KB gzipped), promote pre-disaster PWA installation during preparedness drives, and cache all 6-language safety packs on first load. | Rely on traditional radio/SMS/local authority channels outside ORBITRA for completely offline new users. | Frontend / Preparedness |
| `RSK-TECH-03` | **Offline Map Tiles Fail or Violate OSM Policy:** Public OSM tiles fail offline and prohibit bulk caching/heavy prod usage. | High | Medium | **High** | Build mandatory non-map fallback (GPS + District/Taluk/Locality + Landmark + Shelter list) for MVP; plan self-hosted PMTiles vector packs post-MVP. | Switch Leaflet view cleanly to structured text/distance shelter list when tile requests fail. | Mapping / Regions |
| `RSK-TECH-04` | **PostgreSQL Contention & Worker Crash Under Surge:** DB-backed background jobs (notifications, translations, analytics) lock or slow down distress intake writes or duplicate/drop jobs on crash. | Medium | High | **High** | Enforce atomic claiming (`SKIP LOCKED`), bounded retries, dead-letter queues, duplicate prevention, crash recovery, and swappable queue adapter (`Correction J`). | Temporarily pause non-essential analytics/translation workers during peak disaster surge to protect distress intake. | Backend / Database |
| `RSK-TECH-05` | **Concurrent Double-Assignment:** Two coordinators simultaneously assign the same boat/team to different incidents. | Medium | High | **High** | Enforce `version` optimistic locking + transactional `SELECT ... FOR UPDATE` on resource/assignment allocation. | Reject second assignment with `409 Conflict` and refresh coordinator UI immediately via SSE/polling. | Operations / Assignments |

---

## 2. External Integration Risks (`RSK-INT`)

| Risk ID | Description | Prob. | Impact | Severity | Mitigation | Contingency Plan | Owner / Module |
|---|---|---|---|---|---|---|---|
| `RSK-INT-01` | **SACHET / IMD / CWC / INCOIS APIs Unavailable or Undocumented:** External government feeds lack accessible public APIs, keys, or stable schemas. | High | High | **High** | Isolate behind `AlertSourceAdapter`; do **not** make live external ingestion an MVP release gate; verify access in Phase 0/1. | Coordinators ingest/author verified alerts manually using structured templates and clear source attribution. | Alerts / Integrations |
| `RSK-INT-02` | **TRAI DLT SMS Compliance Delays (`DEC-11`):** Telecom DLT entity, header, and multilingual template approvals block SMS notifications in India. | High | Medium | **High** | **Defer SMS (`DEC-11`)** until DLT requirements, sender identity, entity registration, and templates are verified; keep in-app notifications as MVP default. | Operate MVP purely with authoritative In-App notifications; never claim SMS functionality or DLT compliance prematurely. | Notifications |
| `RSK-INT-03` | **Bhashini Latency, Quota, or Domain Mistranslation (`DEC-07`, `Correction H`):** Automated translation or TTS delays or mistranslates critical Tamil/regional safety terms. | Medium | High | **High** | Pre-translate and human-review all static UI/safety templates; track provenance/reviewer/version; prioritize prerecorded human-reviewed audio clips and defer online TTS (`DEC-07`); never auto-publish MT instructions. | Fall back immediately to reviewed source-language content or text guidance. | Localization |
| `RSK-INT-04` | **Gemini AI Hallucination or Outage (`DEC-13`):** Optional AI generates inaccurate emergency advice or fails under quota limits. | Medium | High | **Critical** | Set **`AI_ENABLED=false` default (`DEC-13`)**; zero-PII boundary; mandatory human review before publication; core workflows never depend on AI. | Keep `AI_ENABLED=false` and serve reviewed static safety templates exclusively. | Alert Intelligence |
| `RSK-INT-05` | **Tamil Nadu GIS Boundary Currency / Licensing Issues:** Outdated district/taluk polygons (missing newly bifurcated districts) or incompatible licenses. | Medium | Medium | **Medium** | Audit boundary dataset source, license, and 38-district currency during Phase 0/1 before seeding PostGIS. | Allow manual district/taluk selection fallback whenever GPS point-in-polygon fails or boundary is disputed. | Regions / GIS |

---

## 3. Security & Privacy Risks (`RSK-SEC`)

| Risk ID | Description | Prob. | Impact | Severity | Mitigation | Contingency Plan | Owner / Module |
|---|---|---|---|---|---|---|---|
| `RSK-SEC-01` | **Guest Tracking IDOR, Token Leakage, or Lost HTTP Response (`Correction C`):** Sequential IDs, URL query tokens, replay, or dropped HTTP responses compromise tracking or lose receipts. | Medium | High | **Critical** | Require Reference ID + high-entropy hashed secret via `POST /track` body/headers with expiry/revocation/replay protection; recover dropped HTTP responses idempotently via `client_submission_id`. | Revoke compromised tokens via admin/coordinator tools and re-verify via coordinator/phone fallback. | Auth / Distress |
| `RSK-SEC-02` | **CGNAT / Relief-Camp IP Rate-Limit False Positives:** Hard IP throttling blocks genuine victims sharing mobile carrier NAT or camp Wi-Fi. | High | High | **Critical** | Combine per-client/device tokens with anomaly detection rather than hard IP blocks; allow coordinator/volunteer batch entry. | Whitelist verified relief-camp/coordinator endpoints and switch to soft step-up verification if abuse occurs. | Security / API |
| `RSK-SEC-03` | **Plaintext PII & Local Storage Risks on Lost/Shared Devices (`DEC-08`):** IndexedDB retains responder tasks or local Family Emergency Card on shared/lost phones. | Medium | High | **High** | Keep Family Emergency Card strictly device-only with one-tap user deletion and shared-device/eviction notices; cache active responder tasks only and auto-purge on logout/completion/revocation. | Remotely revoke responder session server-side so device wipes local task cache on next sync attempt. | Security / Responder |
| `RSK-SEC-04` | **Volunteer Privilege Abuse (`Correction F`):** Unverified or malicious user registers as volunteer to harvest regional distress PII. | Medium | High | **High** | Enforce `REGISTERED → PENDING_VERIFICATION → VERIFIED / REJECTED → SUSPENDED`; operational permissions disabled until `VERIFIED`. | Suspend account immediately (`sessions` revoked) and audit all records accessed. | Auth / Volunteers |
| `RSK-SEC-05` | **DPDP Act (2023) Non-Compliance on Retention/Consent (`DEC-12`):** Undefined retention or PII leakage violates Indian privacy law. | Medium | High | **High** | Define retention/anonymization in Phase 1 (preserving `audit_logs` integrity); keep `AI_ENABLED=false`; **require legal review before live deployment (`DEC-12`)**. | Keep deployment strictly in simulated/synthetic data mode until legal DPDP review sign-off is obtained. | Admin / Governance |

---

## 4. Operational, Data-Quality & Adoption Risks (`RSK-OPS`, `RSK-DATA`, `RSK-ADOPT`)

| Risk ID | Description | Prob. | Impact | Severity | Mitigation | Contingency Plan | Owner / Module |
|---|---|---|---|---|---|---|---|
| `RSK-OPS-01` | **Simulated Demo Data Leaks into Real Operations (`DEC-03`):** Unlabelled mock alerts or teams cause confusion or false panic. | Medium | High | **Critical** | Enforce `is_simulated` DB constraints, API filtering, analytics separation, automated tests, and persistent `[SIMULATED]` UI badges. | Provide instant admin filter/purge tool for simulated datasets before production launch. | Alerts / Resources / Admin |
| `RSK-OPS-02` | **Offline Responder vs. Coordinator Cancellation Conflict (`RDM-03`, `Correction E`):** Responder completes or updates a task offline after coordinator reassigned/cancelled it. | Medium | Medium | **Medium** | Server validates assignment state machine (`409 Conflict` on stale transitions), never overwrites newer server decisions, and preserves rejected responder notes for authorized review. | Alert coordinator to reconcile preserved offline responder notes manually without losing field evidence. | Operations / Sync |
| `RSK-OPS-03` | **Roadmap Phase Sequencing Causes Rework (`DEC-14`):** Late testing/deployment prep or Phase 4 lacking backend ownership causes rework. | Low (Mitigated by `DEC-14`) | Medium | **Medium** | Enforce approved `RDM-01`–`RDM-06`: Phase 4 owns preparedness/shelter backend + UI; continuous testing & deployment prep start in Phase 2; idempotency/audit outbox designed in Phase 1. | Hold phase gate until vertical workflow tests pass before advancing to next phase. | Project Owner / Tech Lead |
| `RSK-DATA-01` | **Spatial Clustering False Positives/Negatives:** Fixed radius merges unrelated urban tenements or misses nearby rural hamlets; missing GPS. | Medium | Medium | **Medium** | Keep clustering strictly **advisory** (coordinator confirms); configure region-specific radii; fall back to landmark/phone similarity. | Provide easy coordinator link/unlink actions (`FR-INC-04`) to correct any misgrouping. | Incidents |
| `RSK-DATA-02` | **Mis-prioritization of Incomplete Reports:** Citizens under panic omit water depth or medical fields, lowering automated priority. | Medium | High | **High** | Score missing critical fields conservatively (flag "Needs Rapid Triage") rather than assuming zero risk; support audited human overrides. | Surface unverified/incomplete urgent requests in a dedicated rapid-triage queue. | Prioritization |
| `RSK-ADOPT-01` | **Panic-Time UX Friction & Low-Literacy Barriers:** Complex multi-page forms or confusing status labels cause abandoned SOS reports. | Medium | High | **High** | Mobile-first 1-screen critical SOS capture, large icon-assisted categories, plain Tamil/regional phrasing, usability testing with representative users. | Enable assisted submission via relatives (`FR-DIST-05`) or local volunteers/coordinators. | UX / Citizen App |
| `RSK-ADOPT-02` | **Misleading Status Trust:** Citizens assume `Saved Locally` means rescue is on the way, stopping further attempts to get help. | Medium | High | **Critical** | High-contrast warning banner when offline (`Saved on Device Only — Not Yet Sent to Rescue Center`) vs. green `Server Confirmed` receipt. | Encourage voice/112 emergency call fallback if device remains offline beyond threshold duration. | Citizen App / Offline |
