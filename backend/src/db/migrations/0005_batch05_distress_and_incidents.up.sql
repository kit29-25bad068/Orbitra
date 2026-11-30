-- ORBITRA Phase 6 Migration 0005: Batch 05 Distress Requests, Guest Tracking & Incident Management
-- Reference: docs/phase-6/01_BATCH05_DATABASE_SPECIFICATION.md & 02_BATCH05_MIGRATION_PLAN.md
-- Target Engine: PostgreSQL 16 + PostGIS 3.4 (EPSG:4326)

-- Step 1: Batch 05 Enums (10 types)
CREATE TYPE distress_request_status AS ENUM (
  'RECEIVED',
  'UNDER_REVIEW',
  'ASSIGNED',
  'IN_PROGRESS',
  'COMPLETED',
  'CLOSED',
  'DUPLICATE_CLOSED'
);
CREATE TYPE distress_urgency_level AS ENUM ('LOW', 'MODERATE', 'HIGH', 'CRITICAL');
CREATE TYPE distress_update_actor_type AS ENUM ('GUEST_TOKEN', 'COORDINATOR', 'SYSTEM_WORKER');
CREATE TYPE distress_history_actor_type AS ENUM ('CITIZEN_PUBLIC', 'GUEST_TOKEN', 'STAFF_USER', 'SYSTEM_WORKER');
CREATE TYPE incident_status AS ENUM (
  'OPEN',
  'VERIFIED',
  'IN_PROGRESS',
  'RESOLVED',
  'CLOSED',
  'INVALID',
  'DUPLICATE_CLOSED'
);
CREATE TYPE priority_band AS ENUM ('P1_CRITICAL', 'P2_HIGH', 'P3_MEDIUM', 'P4_LOW');
CREATE TYPE incident_request_link_status AS ENUM ('ACTIVE', 'UNLINKED');
CREATE TYPE incident_relationship_type AS ENUM ('POTENTIAL_DUPLICATE', 'RELATED_CLUSTER');
CREATE TYPE suggestion_review_status AS ENUM ('PENDING', 'CONFIRMED', 'DISMISSED');
CREATE TYPE incident_history_actor_type AS ENUM ('STAFF_USER', 'SYSTEM_WORKER');

-- Step 2: Catalog Table
CREATE TABLE request_categories (
  code VARCHAR(40) PRIMARY KEY,
  name_translations JSONB NOT NULL,
  default_urgency_weight INT NOT NULL CHECK (default_urgency_weight >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL CHECK (sort_order >= 0)
);
CREATE INDEX idx_request_categories_active_sort
  ON request_categories (is_active, sort_order);

-- Step 3: Core Household Distress Table
CREATE TABLE distress_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_code VARCHAR(24) NOT NULL,
  client_submission_id UUID NOT NULL,
  submitted_by_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  region_id UUID NOT NULL REFERENCES regions(id) ON DELETE RESTRICT,
  district_id UUID NOT NULL,
  locality_id UUID NULL,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  category_code VARCHAR(40) NOT NULL REFERENCES request_categories(code) ON DELETE RESTRICT,
  status distress_request_status NOT NULL DEFAULT 'RECEIVED',
  affected_count INT NOT NULL CHECK (affected_count >= 1 AND affected_count <= 500),
  effective_affected_count INT NOT NULL CHECK (effective_affected_count >= 1 AND effective_affected_count <= 5000),
  water_depth_cm INT NULL CHECK (water_depth_cm >= 0 AND water_depth_cm <= 2000),
  effective_water_depth_cm INT NULL CHECK (effective_water_depth_cm >= 0 AND effective_water_depth_cm <= 2000),
  has_medical_need BOOLEAN NOT NULL DEFAULT FALSE,
  has_infant BOOLEAN NOT NULL DEFAULT FALSE,
  has_elderly BOOLEAN NOT NULL DEFAULT FALSE,
  has_mobility_need BOOLEAN NOT NULL DEFAULT FALSE,
  urgency_level distress_urgency_level NOT NULL,
  effective_urgency_level distress_urgency_level NOT NULL,
  append_count INT NOT NULL DEFAULT 0 CHECK (append_count >= 0),
  address_text TEXT NULL,
  landmark_text VARCHAR(255) NULL,
  location_point GEOMETRY(Point, 4326) NULL,
  gps_accuracy_m REAL NULL CHECK (gps_accuracy_m >= 0),
  contact_phone VARCHAR(20) NULL,
  contact_name VARCHAR(120) NULL,
  notes TEXT NULL,
  suggested_priority_score INT NOT NULL CHECK (suggested_priority_score >= 0 AND suggested_priority_score <= 100),
  closed_at TIMESTAMPTZ NULL,
  retention_anchor_at TIMESTAMPTZ NULL,
  anonymized_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_distress_requests_reference_code UNIQUE (reference_code),
  CONSTRAINT uq_distress_requests_client_submission UNIQUE (client_submission_id),
  CONSTRAINT uq_distress_requests_id_sim UNIQUE (id, is_simulated),
  CONSTRAINT uq_distress_requests_id_region_sim UNIQUE (id, region_id, is_simulated),
  CONSTRAINT fk_distress_requests_district_match
    FOREIGN KEY (district_id, region_id) REFERENCES districts(id, region_id) ON DELETE RESTRICT,
  CONSTRAINT fk_distress_requests_locality_match
    FOREIGN KEY (locality_id, district_id, region_id) REFERENCES localities(id, district_id, region_id) MATCH SIMPLE ON DELETE RESTRICT,
  CONSTRAINT chk_distress_usable_location_and_anonymization
    CHECK (
      (anonymized_at IS NULL AND num_nonnulls(address_text, landmark_text, location_point) >= 1)
      OR (
        anonymized_at IS NOT NULL
        AND address_text IS NULL
        AND landmark_text IS NULL
        AND contact_phone IS NULL
        AND contact_name IS NULL
        AND notes IS NULL
        AND location_point IS NULL
        AND gps_accuracy_m IS NULL
      )
    ),
  CONSTRAINT chk_distress_closed_timestamp
    CHECK (
      (status IN ('CLOSED', 'DUPLICATE_CLOSED') AND closed_at IS NOT NULL)
      OR (status IN ('RECEIVED', 'UNDER_REVIEW', 'ASSIGNED', 'IN_PROGRESS') AND closed_at IS NULL)
      OR (status = 'COMPLETED')
    )
);
CREATE INDEX idx_distress_requests_location_gist
  ON distress_requests USING GIST (location_point);
CREATE INDEX idx_distress_region_status_sim_created
  ON distress_requests (region_id, status, is_simulated, created_at DESC);
CREATE INDEX idx_distress_retention_pending
  ON distress_requests (retention_anchor_at)
  WHERE anonymized_at IS NULL AND retention_anchor_at IS NOT NULL;

-- Step 4: Guest Token Auth Table (Zero Raw Secrets)
CREATE TABLE request_access_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  distress_request_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  token_hash CHAR(64) NOT NULL,
  replaces_token_id UUID NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  failed_attempts INT NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until TIMESTAMPTZ NULL,
  last_used_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_request_access_tokens_hash UNIQUE (token_hash),
  CONSTRAINT uq_request_access_tokens_id_req_sim UNIQUE (id, distress_request_id, is_simulated),
  CONSTRAINT fk_request_access_tokens_req_sim
    FOREIGN KEY (distress_request_id, is_simulated) REFERENCES distress_requests(id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT fk_request_access_tokens_replaces
    FOREIGN KEY (replaces_token_id, distress_request_id, is_simulated)
    REFERENCES request_access_tokens(id, distress_request_id, is_simulated) MATCH SIMPLE ON DELETE RESTRICT,
  CONSTRAINT chk_request_access_tokens_not_self_replace
    CHECK (replaces_token_id IS NULL OR replaces_token_id <> id),
  CONSTRAINT chk_request_access_tokens_expiry_after_create
    CHECK (expires_at > created_at)
);
CREATE UNIQUE INDEX uq_request_access_tokens_active
  ON request_access_tokens (distress_request_id)
  WHERE revoked_at IS NULL;
CREATE INDEX idx_request_access_tokens_req_created
  ON request_access_tokens (distress_request_id, created_at DESC);

-- Step 5: Distress Children (Relative Append, Status History, Location History)
CREATE TABLE distress_request_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  distress_request_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  client_update_id UUID NOT NULL,
  sequence_no INT NOT NULL CHECK (sequence_no >= 1),
  actor_type distress_update_actor_type NOT NULL,
  actor_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  actor_token_id UUID NULL,
  update_note TEXT NULL,
  previous_effective_count INT NOT NULL CHECK (previous_effective_count >= 1),
  affected_count_delta INT NOT NULL DEFAULT 0 CHECK (affected_count_delta >= -50 AND affected_count_delta <= 50),
  resulting_effective_count INT NOT NULL CHECK (resulting_effective_count >= 1),
  previous_water_depth_cm INT NULL CHECK (previous_water_depth_cm >= 0 AND previous_water_depth_cm <= 2000),
  updated_water_depth_cm INT NULL CHECK (updated_water_depth_cm >= 0 AND updated_water_depth_cm <= 2000),
  previous_urgency distress_urgency_level NULL,
  updated_urgency distress_urgency_level NULL,
  anonymized_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_distress_request_updates_client_id UNIQUE (client_update_id),
  CONSTRAINT uq_distress_request_updates_seq UNIQUE (distress_request_id, sequence_no),
  CONSTRAINT fk_distress_updates_req_sim
    FOREIGN KEY (distress_request_id, is_simulated) REFERENCES distress_requests(id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT fk_distress_updates_actor_token
    FOREIGN KEY (actor_token_id, distress_request_id, is_simulated)
    REFERENCES request_access_tokens(id, distress_request_id, is_simulated) MATCH SIMPLE ON DELETE RESTRICT,
  CONSTRAINT chk_distress_updates_count_delta
    CHECK (resulting_effective_count = previous_effective_count + affected_count_delta),
  CONSTRAINT chk_distress_updates_actor
    CHECK (
      (actor_type = 'GUEST_TOKEN' AND actor_token_id IS NOT NULL AND actor_user_id IS NULL)
      OR (actor_type = 'COORDINATOR' AND actor_user_id IS NOT NULL AND actor_token_id IS NULL)
      OR (actor_type = 'SYSTEM_WORKER' AND actor_user_id IS NULL AND actor_token_id IS NULL)
    ),
  CONSTRAINT chk_distress_updates_anonymized
    CHECK (anonymized_at IS NULL OR update_note IS NULL)
);
CREATE INDEX idx_distress_updates_unscrubbed
  ON distress_request_updates (distress_request_id)
  WHERE anonymized_at IS NULL;

CREATE TABLE request_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  distress_request_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  from_status VARCHAR(30) NULL,
  to_status VARCHAR(30) NOT NULL,
  actor_type distress_history_actor_type NOT NULL,
  actor_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  actor_token_id UUID NULL,
  reason_code VARCHAR(60) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_request_status_history_req_sim
    FOREIGN KEY (distress_request_id, is_simulated) REFERENCES distress_requests(id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT fk_request_status_history_actor_token
    FOREIGN KEY (actor_token_id, distress_request_id, is_simulated)
    REFERENCES request_access_tokens(id, distress_request_id, is_simulated) MATCH SIMPLE ON DELETE RESTRICT,
  CONSTRAINT chk_request_status_history_actor
    CHECK (
      (actor_type IN ('CITIZEN_PUBLIC', 'SYSTEM_WORKER') AND actor_user_id IS NULL AND actor_token_id IS NULL)
      OR (actor_type = 'GUEST_TOKEN' AND actor_token_id IS NOT NULL AND actor_user_id IS NULL)
      OR (actor_type = 'STAFF_USER' AND actor_user_id IS NOT NULL AND actor_token_id IS NULL)
    )
);
CREATE INDEX idx_request_status_history_req_created
  ON request_status_history (distress_request_id, created_at ASC);

CREATE TABLE request_location_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  distress_request_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  previous_point GEOMETRY(Point, 4326) NULL,
  new_point GEOMETRY(Point, 4326) NULL,
  actor_type distress_history_actor_type NOT NULL,
  actor_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  actor_token_id UUID NULL,
  anonymized_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_request_location_history_req_sim
    FOREIGN KEY (distress_request_id, is_simulated) REFERENCES distress_requests(id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT fk_request_location_history_actor_token
    FOREIGN KEY (actor_token_id, distress_request_id, is_simulated)
    REFERENCES request_access_tokens(id, distress_request_id, is_simulated) MATCH SIMPLE ON DELETE RESTRICT,
  CONSTRAINT chk_request_location_history_actor
    CHECK (
      (actor_type IN ('CITIZEN_PUBLIC', 'SYSTEM_WORKER') AND actor_user_id IS NULL AND actor_token_id IS NULL)
      OR (actor_type = 'GUEST_TOKEN' AND actor_token_id IS NOT NULL AND actor_user_id IS NULL)
      OR (actor_type = 'STAFF_USER' AND actor_user_id IS NOT NULL AND actor_token_id IS NULL)
    ),
  CONSTRAINT chk_request_location_history_anonymized
    CHECK (anonymized_at IS NULL OR (previous_point IS NULL AND new_point IS NULL)),
  CONSTRAINT chk_request_location_history_nonempty
    CHECK (anonymized_at IS NOT NULL OR num_nonnulls(previous_point, new_point) >= 1)
);
CREATE INDEX idx_request_location_history_req_created
  ON request_location_history (distress_request_id, created_at ASC);
CREATE INDEX idx_request_location_history_unscrubbed
  ON request_location_history (distress_request_id)
  WHERE anonymized_at IS NULL;

-- Step 6: Core Incident Table
CREATE TABLE incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_code VARCHAR(24) NOT NULL,
  region_id UUID NOT NULL REFERENCES regions(id) ON DELETE RESTRICT,
  district_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  title VARCHAR(200) NOT NULL,
  hazard_category VARCHAR(40) NOT NULL,
  status incident_status NOT NULL DEFAULT 'OPEN',
  centroid_point GEOMETRY(Point, 4326) NULL,
  suggested_priority_score INT NOT NULL CHECK (suggested_priority_score >= 0 AND suggested_priority_score <= 100),
  effective_priority_score INT NOT NULL CHECK (effective_priority_score >= 0 AND effective_priority_score <= 100),
  priority_band priority_band NOT NULL,
  priority_factors_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INT NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  resolved_at TIMESTAMPTZ NULL,
  closed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_incidents_incident_code UNIQUE (incident_code),
  CONSTRAINT uq_incidents_id_sim UNIQUE (id, is_simulated),
  CONSTRAINT uq_incidents_id_region_sim UNIQUE (id, region_id, is_simulated),
  CONSTRAINT fk_incidents_district_match
    FOREIGN KEY (district_id, region_id) REFERENCES districts(id, region_id) ON DELETE RESTRICT,
  CONSTRAINT chk_incidents_hazard_category
    CHECK (hazard_category IN ('FLOOD', 'CYCLONE', 'STORM_SURGE', 'HEAVY_RAIN', 'OTHER')),
  CONSTRAINT chk_incidents_closed_timestamp
    CHECK (
      (status IN ('CLOSED', 'INVALID', 'DUPLICATE_CLOSED') AND closed_at IS NOT NULL)
      OR (status NOT IN ('CLOSED', 'INVALID', 'DUPLICATE_CLOSED') AND closed_at IS NULL)
    ),
  CONSTRAINT chk_incidents_resolved_status
    CHECK (resolved_at IS NULL OR status IN ('RESOLVED', 'CLOSED'))
);
CREATE INDEX idx_incidents_centroid_gist
  ON incidents USING GIST (centroid_point);
CREATE INDEX idx_incidents_region_status_priority_sim
  ON incidents (region_id, status, priority_band, is_simulated);

-- Step 7: Incident Child Tables (Links, Duplicate Relationships, Verifications, Status History)
CREATE TABLE incident_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL,
  distress_request_id UUID NOT NULL,
  region_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  link_status incident_request_link_status NOT NULL DEFAULT 'ACTIVE',
  linked_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  unlinked_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  unlinked_at TIMESTAMPTZ NULL,
  unlink_reason TEXT NULL,
  CONSTRAINT uq_incident_requests_composite UNIQUE (incident_id, distress_request_id, region_id, is_simulated),
  CONSTRAINT fk_incident_requests_incident_match
    FOREIGN KEY (incident_id, region_id, is_simulated) REFERENCES incidents(id, region_id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT fk_incident_requests_distress_match
    FOREIGN KEY (distress_request_id, region_id, is_simulated) REFERENCES distress_requests(id, region_id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT chk_incident_requests_unlink_state
    CHECK (
      (link_status = 'ACTIVE' AND unlinked_by IS NULL AND unlinked_at IS NULL AND unlink_reason IS NULL)
      OR (
        link_status = 'UNLINKED'
        AND unlinked_by IS NOT NULL
        AND unlinked_at IS NOT NULL
        AND unlink_reason IS NOT NULL
        AND length(trim(unlink_reason)) >= 5
      )
    )
);
CREATE UNIQUE INDEX uq_incident_requests_active_distress
  ON incident_requests (distress_request_id)
  WHERE link_status = 'ACTIVE';
CREATE INDEX idx_incident_requests_incident_link
  ON incident_requests (incident_id, link_status);

CREATE TABLE incident_relationships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL,
  related_incident_id UUID NOT NULL,
  region_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  relationship_type incident_relationship_type NOT NULL,
  similarity_score NUMERIC(5, 4) NOT NULL CHECK (similarity_score >= 0.0000 AND similarity_score <= 1.0000),
  suggestion_status suggestion_review_status NOT NULL DEFAULT 'PENDING',
  reviewed_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_incident_relationships_incident_match
    FOREIGN KEY (incident_id, region_id, is_simulated) REFERENCES incidents(id, region_id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT fk_incident_relationships_related_match
    FOREIGN KEY (related_incident_id, region_id, is_simulated) REFERENCES incidents(id, region_id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT chk_incident_relationships_distinct
    CHECK (incident_id <> related_incident_id),
  CONSTRAINT chk_incident_relationships_review_state
    CHECK (
      (suggestion_status = 'PENDING' AND reviewed_by IS NULL AND reviewed_at IS NULL)
      OR (suggestion_status IN ('CONFIRMED', 'DISMISSED') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
    )
);
CREATE UNIQUE INDEX uq_incident_relationships_canonical_pair
  ON incident_relationships (
    LEAST(incident_id, related_incident_id),
    GREATEST(incident_id, related_incident_id),
    relationship_type
  );
CREATE INDEX idx_incident_relationships_inc_status
  ON incident_relationships (incident_id, suggestion_status);
CREATE INDEX idx_incident_relationships_rel_status
  ON incident_relationships (related_incident_id, suggestion_status);

CREATE TABLE incident_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  verified_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  verification_method VARCHAR(60) NOT NULL,
  notes TEXT NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_incident_verifications_inc_sim
    FOREIGN KEY (incident_id, is_simulated) REFERENCES incidents(id, is_simulated) ON DELETE RESTRICT
);
CREATE INDEX idx_incident_verifications_inc_verified_at
  ON incident_verifications (incident_id, verified_at DESC);

CREATE TABLE incident_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  from_status VARCHAR(30) NULL,
  to_status VARCHAR(30) NOT NULL,
  actor_type incident_history_actor_type NOT NULL,
  actor_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  reason_code VARCHAR(60) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_incident_status_history_inc_sim
    FOREIGN KEY (incident_id, is_simulated) REFERENCES incidents(id, is_simulated) ON DELETE RESTRICT,
  CONSTRAINT chk_incident_status_history_actor
    CHECK (
      (actor_type = 'STAFF_USER' AND actor_user_id IS NOT NULL)
      OR (actor_type = 'SYSTEM_WORKER' AND actor_user_id IS NULL)
    )
);
CREATE INDEX idx_incident_status_history_inc_created
  ON incident_status_history (incident_id, created_at ASC);

-- Append-Only Role Hardening when separate orbitra_app runtime role exists
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orbitra_app') THEN
    REVOKE ALL ON TABLE request_status_history, incident_status_history, distress_request_updates, request_location_history, incident_verifications FROM orbitra_app;
    GRANT SELECT, INSERT ON TABLE request_status_history, incident_status_history, incident_verifications TO orbitra_app;
    GRANT SELECT, INSERT ON TABLE distress_request_updates, request_location_history TO orbitra_app;
    GRANT UPDATE (update_note, anonymized_at) ON TABLE distress_request_updates TO orbitra_app;
    GRANT UPDATE (previous_point, new_point, anonymized_at) ON TABLE request_location_history TO orbitra_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE request_categories, distress_requests, request_access_tokens, incidents, incident_requests, incident_relationships TO orbitra_app;
  END IF;
END $$;
