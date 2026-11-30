-- ORBITRA Phase 7 Migration 0006: Batch 06 Prioritization, Reusable Resources, Teams, Consumable Inventory & Assignments
-- Reference: docs/phase-1/03_DATABASE_DESIGN.md §3.5, §3.6, §4.3, §4.4, §4.6 (DB-R03, DB-R07, DB-R08, DB-R09, DB-R12, DB-R13, DB-F05)
-- Target Engine: PostgreSQL 16 + PostGIS 3.4

-- Step 1: Batch 06 Enums (9 types)
CREATE TYPE resource_category_kind AS ENUM ('REUSABLE_ASSET', 'CONSUMABLE_SUPPLY');
CREATE TYPE resource_type_enum AS ENUM ('TEAM', 'VEHICLE', 'BOAT', 'EQUIPMENT');
CREATE TYPE resource_status AS ENUM ('AVAILABLE', 'ASSIGNED', 'MAINTENANCE', 'UNAVAILABLE');
CREATE TYPE team_member_role AS ENUM ('LEAD', 'RESPONDER', 'VERIFIED_VOLUNTEER');
CREATE TYPE assignment_status AS ENUM (
  'CREATED',
  'ASSIGNED',
  'ACCEPTED',
  'IN_PROGRESS',
  'COMPLETED',
  'DECLINED',
  'CANCELLED',
  'REASSIGNED'
);
CREATE TYPE assignment_history_actor_type AS ENUM ('STAFF_USER', 'SYSTEM_WORKER');
CREATE TYPE household_outcome_status AS ENUM (
  'PENDING',
  'ASSISTED',
  'PARTIAL',
  'UNABLE_TO_LOCATE',
  'REFUSED',
  'REFERRED'
);
CREATE TYPE field_update_sync_conflict_status AS ENUM (
  'NONE',
  'PRESERVED_FOR_REVIEW',
  'REVIEW_RESOLVED'
);
CREATE TYPE inventory_movement_type AS ENUM (
  'RESTOCK',
  'RESERVE',
  'RELEASE',
  'DISPATCH',
  'RETURN',
  'ADJUSTMENT'
);

-- Step 2: Incident Priority History (Append-Only)
CREATE TABLE incident_priority_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  suggested_score INT NOT NULL CHECK (suggested_score >= 0 AND suggested_score <= 100),
  effective_score INT NOT NULL CHECK (effective_score >= 0 AND effective_score <= 100),
  priority_band priority_band NOT NULL,
  is_override BOOLEAN NOT NULL,
  override_reason TEXT NULL,
  factors_json JSONB NOT NULL,
  actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_incident_priority_history_inc_sim
    FOREIGN KEY (incident_id, is_simulated) REFERENCES incidents(id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT chk_incident_priority_history_override
    CHECK (is_override = FALSE OR (override_reason IS NOT NULL AND length(trim(override_reason)) >= 5))
);
CREATE INDEX idx_incident_priority_history_inc_created
  ON incident_priority_history (incident_id, created_at DESC);

-- Step 3: Resource Categories Catalog (DB-R08)
CREATE TABLE resource_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(40) NOT NULL UNIQUE,
  kind resource_category_kind NOT NULL,
  name_translations JSONB NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT uq_resource_categories_id_kind UNIQUE (id, kind)
);
CREATE INDEX idx_resource_categories_kind_active
  ON resource_categories (kind, is_active);

-- Step 4: Reusable Assets & Availability
CREATE TABLE resources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id UUID NOT NULL REFERENCES regions(id) ON DELETE RESTRICT,
  category_id UUID NOT NULL,
  category_kind resource_category_kind NOT NULL DEFAULT 'REUSABLE_ASSET'
    CHECK (category_kind = 'REUSABLE_ASSET'),
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  name VARCHAR(140) NOT NULL,
  resource_type resource_type_enum NOT NULL,
  capabilities_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  current_status resource_status NOT NULL DEFAULT 'AVAILABLE',
  version INT NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_resources_id_sim UNIQUE (id, is_simulated),
  CONSTRAINT uq_resources_id_region_sim UNIQUE (id, region_id, is_simulated),
  CONSTRAINT fk_resources_category_kind
    FOREIGN KEY (category_id, category_kind) REFERENCES resource_categories(id, kind) ON DELETE RESTRICT
);
CREATE INDEX idx_resources_region_status_sim
  ON resources (region_id, current_status, is_simulated);

CREATE TABLE resource_availability (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  availability_status resource_status NOT NULL,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  effective_until TIMESTAMPTZ NULL,
  reason TEXT NULL,
  recorded_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_resource_availability_res_sim
    FOREIGN KEY (resource_id, is_simulated) REFERENCES resources(id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT chk_resource_availability_window
    CHECK (effective_until IS NULL OR effective_until > effective_from)
);
CREATE INDEX idx_resource_availability_res_from
  ON resource_availability (resource_id, effective_from DESC);

-- Step 5: Response Teams & Members
CREATE TABLE response_teams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id UUID NOT NULL REFERENCES regions(id) ON DELETE RESTRICT,
  resource_id UUID NOT NULL UNIQUE,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  team_name VARCHAR(140) NOT NULL,
  team_lead_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_response_teams_id_region_sim UNIQUE (id, region_id, is_simulated),
  CONSTRAINT fk_response_teams_res_region_sim
    FOREIGN KEY (resource_id, region_id, is_simulated) REFERENCES resources(id, region_id, is_simulated) ON DELETE RESTRICT
);
CREATE INDEX idx_response_teams_region_active_sim
  ON response_teams (region_id, is_active, is_simulated);

CREATE TABLE team_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL,
  region_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  member_role team_member_role NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at TIMESTAMPTZ NULL,
  CONSTRAINT fk_team_members_team_region_sim
    FOREIGN KEY (team_id, region_id, is_simulated) REFERENCES response_teams(id, region_id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT chk_team_members_left_state
    CHECK ((is_active = TRUE AND left_at IS NULL) OR (is_active = FALSE AND left_at IS NOT NULL))
);
CREATE UNIQUE INDEX uq_team_members_active_member
  ON team_members (team_id, user_id)
  WHERE is_active = TRUE;
CREATE UNIQUE INDEX uq_team_members_active_lead
  ON team_members (team_id)
  WHERE member_role = 'LEAD' AND is_active = TRUE;

-- Step 6: Assignments, Members, Status History, Household Outcomes, Field Updates & Resolution Reports
CREATE TABLE assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL,
  region_id UUID NOT NULL,
  resource_id UUID NULL,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  status assignment_status NOT NULL DEFAULT 'CREATED',
  instructions TEXT NOT NULL,
  priority_band priority_band NOT NULL,
  assigned_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  version INT NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_assignments_id_sim UNIQUE (id, is_simulated),
  CONSTRAINT uq_assignments_id_region_sim UNIQUE (id, region_id, is_simulated),
  CONSTRAINT uq_assignments_id_inc_region_sim UNIQUE (id, incident_id, region_id, is_simulated),
  CONSTRAINT fk_assignments_incident_region_sim
    FOREIGN KEY (incident_id, region_id, is_simulated) REFERENCES incidents(id, region_id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT fk_assignments_resource_region_sim
    FOREIGN KEY (resource_id, region_id, is_simulated) REFERENCES resources(id, region_id, is_simulated) MATCH SIMPLE ON DELETE RESTRICT
);
CREATE INDEX idx_assignments_region_status_sim
  ON assignments (region_id, status, is_simulated);
CREATE INDEX idx_assignments_incident
  ON assignments (incident_id, status);

CREATE TABLE assignment_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL,
  region_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ NULL,
  CONSTRAINT fk_assignment_members_asn_region_sim
    FOREIGN KEY (assignment_id, region_id, is_simulated) REFERENCES assignments(id, region_id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT chk_assignment_members_revoked_state
    CHECK ((is_active = TRUE AND revoked_at IS NULL) OR (is_active = FALSE AND revoked_at IS NOT NULL))
);
CREATE UNIQUE INDEX uq_assignment_members_active_user
  ON assignment_members (assignment_id, user_id)
  WHERE is_active = TRUE;
CREATE INDEX idx_assignment_members_user_active
  ON assignment_members (user_id, is_active, is_simulated);

CREATE TABLE assignment_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  from_status VARCHAR(30) NULL,
  to_status VARCHAR(30) NOT NULL,
  actor_type assignment_history_actor_type NOT NULL,
  actor_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  reason_code VARCHAR(60) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_assignment_status_history_asn_sim
    FOREIGN KEY (assignment_id, is_simulated) REFERENCES assignments(id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT chk_assignment_status_history_actor
    CHECK (
      (actor_type = 'STAFF_USER' AND actor_user_id IS NOT NULL)
      OR (actor_type = 'SYSTEM_WORKER' AND actor_user_id IS NULL)
    )
);
CREATE INDEX idx_assignment_status_history_asn_created
  ON assignment_status_history (assignment_id, created_at ASC);

CREATE TABLE assignment_household_outcomes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL,
  incident_id UUID NOT NULL,
  distress_request_id UUID NOT NULL,
  region_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  outcome_status household_outcome_status NOT NULL DEFAULT 'PENDING',
  outcome_notes TEXT NULL,
  anonymized_at TIMESTAMPTZ NULL,
  recorded_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_assignment_household_outcomes_pair UNIQUE (assignment_id, distress_request_id),
  CONSTRAINT fk_aho_asn_inc_region_sim
    FOREIGN KEY (assignment_id, incident_id, region_id, is_simulated)
    REFERENCES assignments(id, incident_id, region_id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT fk_aho_inc_req_region_sim
    FOREIGN KEY (incident_id, distress_request_id, region_id, is_simulated)
    REFERENCES incident_requests(incident_id, distress_request_id, region_id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT chk_aho_anonymized_notes
    CHECK (anonymized_at IS NULL OR outcome_notes IS NULL)
);
CREATE INDEX idx_aho_distress_req
  ON assignment_household_outcomes (distress_request_id, recorded_at DESC);

CREATE TABLE field_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  client_update_id UUID NOT NULL UNIQUE,
  actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reported_status VARCHAR(40) NULL,
  progress_note TEXT NULL,
  sync_conflict_status field_update_sync_conflict_status NOT NULL DEFAULT 'NONE',
  reviewed_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ NULL,
  anonymized_at TIMESTAMPTZ NULL,
  client_recorded_at TIMESTAMPTZ NOT NULL,
  server_received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_field_updates_asn_sim
    FOREIGN KEY (assignment_id, is_simulated) REFERENCES assignments(id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT chk_field_updates_conflict_review
    CHECK (
      (sync_conflict_status <> 'REVIEW_RESOLVED' AND reviewed_at IS NULL)
      OR (sync_conflict_status = 'REVIEW_RESOLVED' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
    ),
  CONSTRAINT chk_field_updates_anonymized_note
    CHECK (anonymized_at IS NULL OR progress_note IS NULL)
);
CREATE INDEX idx_field_updates_asn_conflict
  ON field_updates (assignment_id, sync_conflict_status, server_received_at DESC);

CREATE TABLE resolution_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id UUID NOT NULL UNIQUE,
  is_simulated BOOLEAN NOT NULL,
  summary TEXT NOT NULL,
  households_assisted_count INT NOT NULL CHECK (households_assisted_count >= 0),
  submitted_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_resolution_reports_asn_sim
    FOREIGN KEY (assignment_id, is_simulated) REFERENCES assignments(id, is_simulated) ON DELETE RESTRICT
);

-- Step 7: Consumable Inventory Items & Append-Only Movements (DB-04, DB-R07, DB-R13, DB-F05)
CREATE TABLE resource_inventory_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id UUID NOT NULL REFERENCES regions(id) ON DELETE RESTRICT,
  category_id UUID NOT NULL,
  category_kind resource_category_kind NOT NULL DEFAULT 'CONSUMABLE_SUPPLY'
    CHECK (category_kind = 'CONSUMABLE_SUPPLY'),
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  item_name VARCHAR(120) NOT NULL,
  unit VARCHAR(30) NOT NULL,
  quantity_on_hand INT NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  quantity_reserved INT NOT NULL DEFAULT 0 CHECK (quantity_reserved >= 0),
  quantity_available INT GENERATED ALWAYS AS (quantity_on_hand - quantity_reserved) STORED,
  version INT NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_inventory_items_id_region_sim UNIQUE (id, region_id, is_simulated),
  CONSTRAINT fk_inventory_items_category_kind
    FOREIGN KEY (category_id, category_kind) REFERENCES resource_categories(id, kind) ON DELETE RESTRICT,
  CONSTRAINT chk_inventory_items_reserved_lte_on_hand
    CHECK (quantity_reserved <= quantity_on_hand)
);
CREATE INDEX idx_inventory_items_region_sim
  ON resource_inventory_items (region_id, is_simulated, item_name);

CREATE TABLE resource_inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inventory_item_id UUID NOT NULL,
  region_id UUID NOT NULL,
  assignment_id UUID NULL,
  is_simulated BOOLEAN NOT NULL,
  idempotency_key UUID NOT NULL,
  endpoint_key VARCHAR(120) NOT NULL DEFAULT 'POST:/api/v1/inventory/movements',
  actor_scope VARCHAR(80) NOT NULL,
  movement_type inventory_movement_type NOT NULL,
  on_hand_delta INT NOT NULL,
  reserved_delta INT NOT NULL,
  resulting_on_hand INT NOT NULL CHECK (resulting_on_hand >= 0),
  resulting_reserved INT NOT NULL CHECK (resulting_reserved >= 0),
  resulting_available INT GENERATED ALWAYS AS (resulting_on_hand - resulting_reserved) STORED,
  actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_inventory_movements_scoped_idempotency
    UNIQUE (idempotency_key, endpoint_key, actor_scope),
  CONSTRAINT chk_inventory_movements_actor_scope
    CHECK (actor_scope = ('STAFF_USER:' || actor_user_id::text)),
  CONSTRAINT fk_inventory_movements_item_region_sim
    FOREIGN KEY (inventory_item_id, region_id, is_simulated)
    REFERENCES resource_inventory_items(id, region_id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT fk_inventory_movements_asn_region_sim
    FOREIGN KEY (assignment_id, region_id, is_simulated)
    REFERENCES assignments(id, region_id, is_simulated) MATCH SIMPLE ON DELETE RESTRICT,
  CONSTRAINT fk_inventory_movements_idempotency
    FOREIGN KEY (idempotency_key, endpoint_key, actor_scope)
    REFERENCES idempotency_records(idempotency_key, endpoint_key, actor_scope) ON DELETE RESTRICT,
  CONSTRAINT chk_inventory_movements_resulting_bounds
    CHECK (resulting_reserved <= resulting_on_hand),
  CONSTRAINT chk_inventory_movements_signed_rules
    CHECK (
      (movement_type = 'RESTOCK' AND on_hand_delta > 0 AND reserved_delta = 0)
      OR (movement_type = 'RESERVE' AND on_hand_delta = 0 AND reserved_delta > 0)
      OR (movement_type = 'RELEASE' AND on_hand_delta = 0 AND reserved_delta < 0)
      OR (movement_type = 'DISPATCH' AND on_hand_delta < 0 AND (reserved_delta = 0 OR reserved_delta = on_hand_delta))
      OR (movement_type = 'RETURN' AND on_hand_delta > 0 AND reserved_delta = 0)
      OR (movement_type = 'ADJUSTMENT' AND (on_hand_delta <> 0 OR reserved_delta <> 0))
    )
);
CREATE INDEX idx_inventory_movements_item_created
  ON resource_inventory_movements (inventory_item_id, created_at DESC);

-- Append-Only Role Hardening when separate orbitra_app runtime role exists
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orbitra_app') THEN
    REVOKE ALL ON TABLE
      incident_priority_history,
      assignment_status_history,
      resource_inventory_movements
    FROM orbitra_app;
    GRANT SELECT, INSERT ON TABLE
      incident_priority_history,
      assignment_status_history,
      resource_inventory_movements
    TO orbitra_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
      resource_categories,
      resources,
      resource_availability,
      response_teams,
      team_members,
      assignments,
      assignment_members,
      assignment_household_outcomes,
      field_updates,
      resolution_reports,
      resource_inventory_items
    TO orbitra_app;
  END IF;
END $$;
