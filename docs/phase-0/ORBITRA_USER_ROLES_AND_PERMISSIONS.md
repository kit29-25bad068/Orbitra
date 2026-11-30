# ORBITRA — User Roles and Permissions Validation & Matrix

**Project:** ORBITRA  
**Phase:** Phase 0 — Product Discovery & Technical Feasibility Audit  
**References:** Master System Blueprint (Section 2), Phase 0 Brief (Section E), Owner Decision `DEC-10`  
**Document Status:** Approved Phase 0 Baseline (`DEC-10`: Exactly Five Primary Roles Retained)

---

## 1. Role Validation & Reconciliation (`DEC-10`)

Per **Project Owner Decision `DEC-10`**, ORBITRA preserves the **five primary roles** from the Master System Blueprint (`Citizen`, `Volunteer`, `Coordinator`, `Field Responder`, `Administrator`) and does **not** introduce an unapproved sixth role.

### 1.1 Role Assessment & Scope Boundaries

| Primary Role | Validation & Operational Scope |
|---|---|
| **1. Citizen** | **MVP Scope (`DEC-04`):** Guest access (no registration required). Views public/published alerts, preparedness guides, shelters, manages device-only family emergency card (`DEC-08`), submits distress requests, tracks status via secure `POST /track`, and submits non-destructive relative append updates (`DEC-09`). *Optional Citizen Registration & prior-request linking are deferred to Post-MVP (`DEC-04`).* |
| **2. Volunteer** | **Lifecycle (`Correction F`):** `REGISTERED → PENDING_VERIFICATION → VERIFIED / REJECTED → SUSPENDED`. Operational permissions remain **strictly disabled** in `REGISTERED`, `PENDING_VERIFICATION`, `REJECTED`, and `SUSPENDED` states. Only `VERIFIED` volunteers may view approved regional opportunities, accept permitted tasks, or update assigned task/shelter status (if explicitly permitted). |
| **3. Coordinator** | **Regional Operations Lead (`DEC-05`, `DEC-06`, `DEC-10`):** Scoped strictly to assigned `region_id`(s) via `user_region_assignments`. Verifies/clusters distress requests into incidents, reviews/overrides priorities with audit reason, manages regional resources/inventories/shelters, creates/manages assignments, verifies volunteers (if delegated), and participates in two-person alert authoring/review/publication (`DEC-06`). *Cross-region coordination UIs are deferred from MVP (`DEC-05`).* |
| **4. Field Responder** | **Assignment-Scoped Execution:** Views only active assigned tasks and minimum required household information/location. Accepts/declines assignments, records offline field progress, and submits per-household + assignment completion outcomes. Access revokes immediately when assignment completes, cancels, or is reassigned. |
| **5. Administrator** | **Platform Governance:** Manages staff accounts, role/permission assignments, region definitions/boundaries, alert source configs, language resources, retention/anonymization policies, system health, and tamper-resistant audit log inspection. All sensitive actions are audited; does not silently bypass security or region controls. |

### 1.2 Handling Specialized Capabilities Without Adding a 6th Role (`DEC-10`)
- **Alert Content / Translation Review (`DEC-06`, Correction H):** Modelled as explicit assignable permissions (`alerts:review`, `alerts:authorize_publish`, `translations:approve`) granted to designated `Coordinator` or `Administrator` accounts, enforcing two-person separation between author and reviewer/publisher.
- **Shelter Status Updates (Correction G):** Modelled as a scoped permission (`shelters:update_status`) assignable to `Coordinator` or explicitly authorized `Verified Volunteer` accounts for designated shelters.

---

## 2. Authorization Dimensions (Backend Policy Model)

Backend authorization on every protected API endpoint and SSE subscription must evaluate **all seven** dimensions:
1. **Identity:** Guest (valid hashed `request_access_token`) vs. authenticated `user_id`.
2. **Role & Lifecycle State:** One of the 5 approved roles, plus `VERIFIED` check for Volunteers and `ACTIVE` account check.
3. **Granular Permission:** Explicit capability check (e.g., `alerts:publish`, `incidents:override_priority`).
4. **Region Scope:** Strict match against `user_region_assignments` at both API and DB query layers (`DEC-05`).
5. **Ownership / Assignment Scope:** Guest/Relative owns only tracking-token-scoped distress record; Responder accesses only active assigned `assignments`.
6. **Record Sensitivity:** Medical/infant/elderly/exact GPS masked unless caller has active task necessity or regional coordinator authority.
7. **Operational Status & Simulation Mode:** Revoked immediately on `COMPLETED`/`CANCELLED`/`DECLINED`/`DEACTIVATED`; real vs. `is_simulated` isolated (`DEC-03`) with dedicated `simulation:read` and `simulation:create` governance distinct from aggregated analytics (`analytics:read_*`).

---

## 3. Role-Permission Matrix (Approved Baseline)

**Legend:** `Y` = Allowed | `S` = Scoped (Own / Assigned Region / Active Assigned Task / Token only) | `N` = Denied  
*(Note: Citizen Registered column is retained for Post-MVP traceability per `DEC-04`; MVP Citizen operates in Guest mode.)*

| Capability / Resource | Citizen (Guest — MVP) | Citizen (Registered — Post-MVP) | Volunteer (Pending / Rejected / Suspended) | Volunteer (Verified) | Field Responder | Coordinator | Administrator |
|---|---|---|---|---|---|---|---|
| View public & published alerts (with `[SIMULATED]` isolation) | Y | Y | Y | Y | Y | Y | Y |
| View preparedness guides & shelters (with freshness state) | Y | Y | Y | Y | Y | Y | Y |
| Manage device-only family emergency card (IndexedDB, `DEC-08`) | Y (Local) | Y (Local) | Y (Local) | Y (Local) | N | N | N |
| Submit guest distress request (structured text, `DEC-02`) | Y | Y | Y | Y | N | S (Region on-behalf) | N |
| Track own distress request via `POST /track` | S (Token) | S (Token/Own) | S (Own) | S (Own) | N | S (Region) | N (Audited break-glass) |
| Non-destructive relative append to distress request (`DEC-09`) | S (Verified Token) | S (Own/Token) | N | N | N | S (Region) | N |
| Register as volunteer & manage own profile/availability | N | Y | S (Own) | S (Own) | N | N | N |
| Verify / reject / suspend volunteers | N | N | N | N | N | S (Region, if permitted) | Y |
| View approved regional volunteer opportunities | N | N | **N** | S (Region) | N | S (Region) | Y |
| Accept & update permitted volunteer tasks | N | N | **N** | S (Active task) | N | N | N |
| Author draft operational or simulated alert (`DEC-06`) | N | N | N | N | N | S (Region) | Y (if permitted) |
| Review / authorize / publish alert (non-author only, `DEC-06`) | N | N | N | N | N | S (Region, non-author) | Y (if permitted, non-author) |
| Approve human-reviewed emergency translations & safety guides | N | N | N | N | N | S (with perm) | Y |
| View regional distress requests & household PII | N | N | N | N | N | S (Region) | N (Audited break-glass) |
| Create / verify / link / unlink incidents (household-preserving) | N | N | N | N | N | S (Region) | N |
| Override suggested priority (with mandatory reason) | N | N | N | N | N | S (Region) | N |
| Manage regional reusable assets, consumable inventory & shelters | N | N | N | S (Shelter status if perm) | N | S (Region) | Y (Categories/Global) |
| Create / reassign / cancel assignments | N | N | N | N | N | S (Region) | N |
| View active assigned task & minimum household PII | N | N | N | S (Task only) | S (Active task only) | S (Region) | N |
| Accept / decline / update progress / record household outcomes | N | N | N | S (Active task) | S (Active task only) | N | N |
| Cross-region coordination UI / transfers (`DEC-05`) | N | N | N | N | N | **N (Deferred Post-MVP)** | **N (Deferred Post-MVP)** |
| View regional / platform analytics (`is_simulated` separated) | N | N | N | N | N | S (Region) | Y (Platform) |
| View simulated operational records (`simulation:read` + domain read, `OA-08`) | N | N | N | N | N | S (Region) | S (Oversight; domain-gated) |
| Create simulated operational drills/fixtures (`simulation:create`, `DEC-03`) | N | N | N | N | N | S (Region) | N |
| Manage staff accounts, 5 roles, permissions & regions | N | N | N | N | N | N | Y |
| Configure alert sources, languages & retention policies | N | N | N | N | N | N | Y |
| View tamper-resistant audit logs & system health | N | N | N | N | N | S (Limited ops audit) | Y |

---

## 4. Mandatory Separation-of-Duties Controls

1. **Two-Person Alert Control (`DEC-06`):** An alert's `author_id` cannot execute the `REVIEW` or `AUTHORIZED → PUBLISHED` transitions on the same operational alert.
2. **Volunteer Gate (Correction F):** Any account not in `VERIFIED` status receives `403 Forbidden` on all operational task, shelter-write, and volunteer-opportunity endpoints.
3. **Responder Least Privilege:** Completed, cancelled, or reassigned tasks immediately strip responder API visibility and trigger IndexedDB cleanup on next sync.
4. **Zero Silent Bypass:** Administrative break-glass reads of sensitive citizen medical/location PII require explicit recorded justification and generate tamper-resistant audit events.
