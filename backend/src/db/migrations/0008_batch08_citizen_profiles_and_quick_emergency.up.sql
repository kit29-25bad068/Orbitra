-- ORBITRA Migration 0008: Batch 08 Citizen Emergency Profiles, Saved Locations, Consent, Recovery & Quick Emergency Snapshot
-- Target Engine: PostgreSQL 16+ + PostGIS 3.4+ (EPSG:4326)

CREATE TYPE citizen_residence_type AS ENUM (
  'INDIVIDUAL_HOUSE',
  'APARTMENT',
  'RENTED_HOUSE',
  'TEMPORARY_SHELTER',
  'OTHER'
);

CREATE TYPE citizen_location_type AS ENUM ('HOME', 'WORK', 'OTHER');

CREATE TYPE distress_location_source AS ENUM (
  'LIVE_GPS',
  'SAVED_HOME',
  'SAVED_WORKPLACE',
  'MANUAL'
);

CREATE TYPE distress_input_mode AS ENUM (
  'GUIDED_FORM',
  'QUICK_TEXT',
  'VOICE_TRANSCRIPT'
);

ALTER TABLE users
  ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE citizen_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  household_member_count INT NULL CHECK (household_member_count >= 1 AND household_member_count <= 50),
  residence_type citizen_residence_type NULL,
  consent_given BOOLEAN NOT NULL DEFAULT FALSE,
  consent_version VARCHAR(40) NULL,
  consent_recorded_at TIMESTAMPTZ NULL,
  deletion_requested_at TIMESTAMPTZ NULL,
  deletion_request_reason VARCHAR(500) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE citizen_saved_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  location_type citizen_location_type NOT NULL,
  label VARCHAR(80) NOT NULL,
  region_id UUID NULL REFERENCES regions(id) ON DELETE RESTRICT,
  district_id UUID NULL,
  locality_id UUID NULL,
  address_text TEXT NOT NULL,
  landmark_text VARCHAR(255) NULL,
  location_point GEOMETRY(Point, 4326) NOT NULL,
  is_primary_home BOOLEAN NOT NULL DEFAULT FALSE,
  is_primary_work BOOLEAN NOT NULL DEFAULT FALSE,
  last_verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_citizen_saved_locations_district
    FOREIGN KEY (district_id, region_id) REFERENCES districts(id, region_id) MATCH SIMPLE ON DELETE RESTRICT,
  CONSTRAINT fk_citizen_saved_locations_locality
    FOREIGN KEY (locality_id, district_id, region_id) REFERENCES localities(id, district_id, region_id) MATCH SIMPLE ON DELETE RESTRICT,
  CONSTRAINT chk_citizen_saved_primary_type
    CHECK (NOT (is_primary_home AND is_primary_work))
);

CREATE INDEX idx_citizen_saved_locations_user
  ON citizen_saved_locations (user_id, created_at DESC);
CREATE INDEX idx_citizen_saved_locations_geom
  ON citizen_saved_locations USING GIST (location_point);
CREATE UNIQUE INDEX uq_citizen_primary_home
  ON citizen_saved_locations (user_id)
  WHERE is_primary_home = TRUE;
CREATE UNIQUE INDEX uq_citizen_primary_work
  ON citizen_saved_locations (user_id)
  WHERE is_primary_work = TRUE;

CREATE TABLE citizen_consent_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  consent_type VARCHAR(60) NOT NULL,
  granted BOOLEAN NOT NULL,
  consent_version VARCHAR(40) NOT NULL,
  notes VARCHAR(500) NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_citizen_consent_records_user
  ON citizen_consent_records (user_id, recorded_at DESC);

CREATE TABLE citizen_recovery_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_identifier_hint VARCHAR(120) NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'PENDING_ADMIN_REVIEW'
    CHECK (status IN ('PENDING_ADMIN_REVIEW', 'TOKEN_ISSUED', 'COMPLETED', 'REJECTED')),
  verified_by_admin_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  verification_method VARCHAR(80) NULL,
  verification_notes VARCHAR(500) NULL,
  expires_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ NULL
);
CREATE INDEX idx_citizen_recovery_events_status
  ON citizen_recovery_events (status, created_at DESC);

ALTER TABLE distress_requests
  ADD COLUMN location_source distress_location_source NOT NULL DEFAULT 'MANUAL',
  ADD COLUMN gps_captured_at TIMESTAMPTZ NULL,
  ADD COLUMN input_mode distress_input_mode NOT NULL DEFAULT 'GUIDED_FORM',
  ADD COLUMN profile_snapshot_json JSONB NULL;

CREATE INDEX idx_distress_requests_submitted_by_user
  ON distress_requests (submitted_by_user_id, created_at DESC)
  WHERE submitted_by_user_id IS NOT NULL;

ALTER TABLE distress_requests
  DROP CONSTRAINT chk_distress_usable_location_and_anonymization;

ALTER TABLE distress_requests
  ADD CONSTRAINT chk_distress_usable_location_and_anonymization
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
      AND gps_captured_at IS NULL
      AND profile_snapshot_json IS NULL
    )
  );
