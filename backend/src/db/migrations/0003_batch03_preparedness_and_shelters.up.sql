-- ORBITRA Phase 4 Migration 0003: Batch 03 Preparedness & Shelters (RDM-06)
-- Reference: docs/phase-1/03_DATABASE_DESIGN.md (§3.2, §4.6 Batch 03, RDM-06, Correction G)
-- Strictly depends only on Batch 01 + Batch 02 (zero forward FKs; audio_clips arrives in Batch 04 after alerts)

CREATE TYPE preparedness_hazard_type AS ENUM ('FLOOD', 'CYCLONE', 'GENERAL');
CREATE TYPE shelter_operational_status AS ENUM ('OPEN', 'FULL', 'CLOSED', 'AT_RISK', 'UNVERIFIED');

CREATE TABLE preparedness_guides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(80) NOT NULL UNIQUE,
  hazard_type preparedness_hazard_type NOT NULL,
  title_translations JSONB NOT NULL,
  body_translations JSONB NOT NULL,
  content_version INT NOT NULL DEFAULT 1 CHECK (content_version >= 1),
  is_reviewed BOOLEAN NOT NULL DEFAULT FALSE,
  reviewed_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  published_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_preparedness_guide_reviewed
    CHECK (is_reviewed = FALSE OR (reviewed_by IS NOT NULL AND published_at IS NOT NULL))
);

CREATE TABLE emergency_checklists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  guide_id UUID NOT NULL REFERENCES preparedness_guides(id) ON DELETE CASCADE,
  sort_order INT NOT NULL CHECK (sort_order >= 0),
  item_translations JSONB NOT NULL,
  is_critical BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_emergency_checklists_guide_sort UNIQUE (guide_id, sort_order)
);

CREATE TABLE emergency_contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id UUID NULL REFERENCES regions(id) ON DELETE RESTRICT,
  district_id UUID NULL,
  service_name_translations JSONB NOT NULL,
  phone_number VARCHAR(30) NOT NULL,
  is_toll_free BOOLEAN NOT NULL DEFAULT FALSE,
  display_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_emergency_contacts_district_region
    CHECK (district_id IS NULL OR region_id IS NOT NULL),
  CONSTRAINT fk_emergency_contacts_district_match
    FOREIGN KEY (district_id, region_id) REFERENCES districts(id, region_id) MATCH SIMPLE ON DELETE RESTRICT
);
CREATE INDEX idx_emergency_contacts_scope
  ON emergency_contacts (region_id, district_id, is_active);

CREATE TABLE shelters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id UUID NOT NULL REFERENCES regions(id) ON DELETE RESTRICT,
  district_id UUID NOT NULL,
  locality_id UUID NULL,
  name_translations JSONB NOT NULL,
  address_text TEXT NOT NULL,
  location_point GEOMETRY(Point, 4326) NOT NULL,
  operational_status shelter_operational_status NOT NULL DEFAULT 'UNVERIFIED',
  capacity_total INT NULL CHECK (capacity_total >= 0),
  capacity_occupied INT NULL CHECK (capacity_occupied >= 0),
  accessibility_features JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_verified_at TIMESTAMPTZ NULL,
  verified_by_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_shelters_district_match
    FOREIGN KEY (district_id, region_id) REFERENCES districts(id, region_id) ON DELETE RESTRICT,
  CONSTRAINT fk_shelters_locality_match
    FOREIGN KEY (locality_id, district_id, region_id) REFERENCES localities(id, district_id, region_id) MATCH SIMPLE ON DELETE RESTRICT,
  CONSTRAINT chk_shelters_capacity_bounds
    CHECK (capacity_occupied IS NULL OR (capacity_total IS NOT NULL AND capacity_occupied <= capacity_total)),
  CONSTRAINT chk_shelters_verified_status
    CHECK (
      operational_status = 'UNVERIFIED'
      OR (last_verified_at IS NOT NULL AND verified_by_user_id IS NOT NULL)
    )
);
CREATE INDEX idx_shelters_location_gist ON shelters USING GIST (location_point);
CREATE INDEX idx_shelters_region_status_verified
  ON shelters (region_id, operational_status, last_verified_at);
