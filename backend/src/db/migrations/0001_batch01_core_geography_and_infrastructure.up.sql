-- ORBITRA Phase 2 Migration 0001: Batch 01 Core Geography & Infrastructure
-- Reference: docs/phase-1/03_DATABASE_DESIGN.md (§3.1, §3.7, §4.6, DB-07, DB-10, DB-11, RDM-02, Blocker 3)
-- Target Engine: PostgreSQL 16 + PostGIS 3.4 (EPSG:4326)

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TYPE geo_entity_type AS ENUM ('REGION', 'DISTRICT', 'LOCALITY');
CREATE TYPE audit_actor_type AS ENUM ('GUEST_TOKEN', 'CITIZEN_PUBLIC', 'STAFF_USER', 'SYSTEM_WORKER');
CREATE TYPE idempotency_status AS ENUM ('IN_PROGRESS', 'COMPLETED');
CREATE TYPE background_job_status AS ENUM ('QUEUED', 'CLAIMED', 'COMPLETED', 'FAILED', 'DEAD_LETTER');

CREATE TABLE regions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(30) NOT NULL UNIQUE,
  name_en VARCHAR(120) NOT NULL,
  name_translations JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_regions_is_active ON regions (is_active);

CREATE TABLE districts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id UUID NOT NULL REFERENCES regions(id) ON DELETE RESTRICT,
  code VARCHAR(30) NOT NULL UNIQUE,
  name_en VARCHAR(120) NOT NULL,
  name_translations JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_districts_id_region UNIQUE (id, region_id)
);
CREATE INDEX idx_districts_region_active ON districts (region_id, is_active);

CREATE TABLE localities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id UUID NOT NULL,
  district_id UUID NOT NULL,
  code VARCHAR(40) NOT NULL UNIQUE,
  name_en VARCHAR(120) NOT NULL,
  name_translations JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_localities_district_region
    FOREIGN KEY (district_id, region_id) REFERENCES districts(id, region_id) ON DELETE RESTRICT,
  CONSTRAINT uq_localities_id_district_region UNIQUE (id, district_id, region_id)
);

CREATE TABLE geographic_boundaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type geo_entity_type NOT NULL,
  region_id UUID NULL REFERENCES regions(id) ON DELETE CASCADE,
  district_id UUID NULL REFERENCES districts(id) ON DELETE CASCADE,
  locality_id UUID NULL REFERENCES localities(id) ON DELETE CASCADE,
  boundary_geom geometry(MultiPolygon, 4326) NOT NULL,
  source_name VARCHAR(120) NOT NULL,
  license_type VARCHAR(80) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_geographic_boundaries_exclusive_arc
    CHECK (num_nonnulls(region_id, district_id, locality_id) = 1),
  CONSTRAINT chk_geographic_boundaries_type_match
    CHECK (
      (entity_type = 'REGION' AND region_id IS NOT NULL)
      OR (entity_type = 'DISTRICT' AND district_id IS NOT NULL)
      OR (entity_type = 'LOCALITY' AND locality_id IS NOT NULL)
    )
);
CREATE INDEX idx_geographic_boundaries_geom ON geographic_boundaries USING GIST (boundary_geom);
CREATE UNIQUE INDEX uq_geo_boundary_region ON geographic_boundaries (region_id) WHERE region_id IS NOT NULL;
CREATE UNIQUE INDEX uq_geo_boundary_district ON geographic_boundaries (district_id) WHERE district_id IS NOT NULL;
CREATE UNIQUE INDEX uq_geo_boundary_locality ON geographic_boundaries (locality_id) WHERE locality_id IS NOT NULL;

CREATE TABLE audit_outbox (
  id BIGSERIAL PRIMARY KEY,
  event_id UUID NOT NULL UNIQUE,
  aggregate_type VARCHAR(60) NOT NULL,
  aggregate_id UUID NOT NULL,
  actor_type audit_actor_type NOT NULL,
  actor_user_id UUID NULL,
  actor_token_id UUID NULL,
  actor_role VARCHAR(40) NOT NULL,
  region_id UUID NULL REFERENCES regions(id) MATCH SIMPLE ON DELETE RESTRICT,
  action_code VARCHAR(80) NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  correlation_id UUID NOT NULL,
  processed_at TIMESTAMPTZ NULL,
  attempts INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_audit_outbox_actor_attribution
    CHECK (
      (actor_type IN ('CITIZEN_PUBLIC', 'SYSTEM_WORKER') AND actor_user_id IS NULL AND actor_token_id IS NULL)
      OR (actor_type = 'GUEST_TOKEN' AND actor_token_id IS NOT NULL AND actor_user_id IS NULL)
      OR (actor_type = 'STAFF_USER' AND actor_user_id IS NOT NULL AND actor_token_id IS NULL)
    )
);
CREATE INDEX idx_audit_outbox_unprocessed ON audit_outbox (id) WHERE processed_at IS NULL;

CREATE TABLE audit_logs (
  id BIGSERIAL PRIMARY KEY,
  event_id UUID NOT NULL UNIQUE REFERENCES audit_outbox(event_id) ON DELETE RESTRICT,
  aggregate_type VARCHAR(60) NOT NULL,
  aggregate_id UUID NOT NULL,
  actor_type audit_actor_type NOT NULL,
  actor_user_id UUID NULL,
  actor_token_id UUID NULL,
  actor_role VARCHAR(40) NOT NULL,
  region_id UUID NULL REFERENCES regions(id) MATCH SIMPLE ON DELETE RESTRICT,
  action_code VARCHAR(80) NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  correlation_id UUID NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_audit_logs_actor_attribution
    CHECK (
      (actor_type IN ('CITIZEN_PUBLIC', 'SYSTEM_WORKER') AND actor_user_id IS NULL AND actor_token_id IS NULL)
      OR (actor_type = 'GUEST_TOKEN' AND actor_token_id IS NOT NULL AND actor_user_id IS NULL)
      OR (actor_type = 'STAFF_USER' AND actor_user_id IS NOT NULL AND actor_token_id IS NULL)
    )
);
CREATE INDEX idx_audit_logs_region_occurred ON audit_logs (region_id, occurred_at DESC);
CREATE INDEX idx_audit_logs_actor_user_occurred ON audit_logs (actor_user_id, occurred_at DESC);
CREATE INDEX idx_audit_logs_action_occurred ON audit_logs (action_code, occurred_at DESC);

-- Append-only tamper protection for audit_logs (DB-11, NFR-AUD-01)
-- Production runtime DB roles must additionally run: REVOKE UPDATE, DELETE ON audit_logs FROM orbitra_app;
CREATE OR REPLACE FUNCTION orbitra_prevent_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only (UPDATE and DELETE are prohibited per DB-11)';
END;
$$;

CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION orbitra_prevent_audit_log_mutation();

CREATE TABLE idempotency_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key UUID NOT NULL,
  endpoint_key VARCHAR(120) NOT NULL,
  actor_scope VARCHAR(80) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  status idempotency_status NOT NULL,
  response_status INT NULL,
  response_body_json JSONB NULL,
  sealed_response_ciphertext TEXT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_idempotency_key_endpoint_actor
    UNIQUE (idempotency_key, endpoint_key, actor_scope),
  CONSTRAINT chk_idempotency_exclusive_payload
    CHECK (
      (
        status = 'IN_PROGRESS'
        AND response_status IS NULL
        AND response_body_json IS NULL
        AND sealed_response_ciphertext IS NULL
      )
      OR (
        status = 'COMPLETED'
        AND response_status IS NOT NULL
        AND num_nonnulls(response_body_json, sealed_response_ciphertext) = 1
      )
    )
);
CREATE INDEX idx_idempotency_records_expires_at ON idempotency_records (expires_at);

CREATE TABLE background_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type VARCHAR(60) NOT NULL,
  dedup_key VARCHAR(120) NULL,
  payload_json JSONB NOT NULL,
  status background_job_status NOT NULL DEFAULT 'QUEUED',
  attempts INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INT NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  run_after TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_by VARCHAR(80) NULL,
  locked_until TIMESTAMPTZ NULL,
  last_error TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_background_jobs_active_dedup
  ON background_jobs (dedup_key)
  WHERE dedup_key IS NOT NULL AND status IN ('QUEUED', 'CLAIMED');
CREATE INDEX idx_background_jobs_claim ON background_jobs (status, run_after);
