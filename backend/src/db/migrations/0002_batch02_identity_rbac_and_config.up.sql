-- ORBITRA Phase 3 Migration 0002: Batch 02 Identity, RBAC & Platform Configuration
-- Reference: docs/phase-1/03_DATABASE_DESIGN.md (§3.1, §3.7, §4.6 Batch 02, DB-F01, DEC-05, DEC-10, DEC-13)
-- Depends strictly on: 0001_batch01_core_geography_and_infrastructure (zero forward FKs across Batches 01-02)

CREATE TYPE user_account_status AS ENUM ('ACTIVE', 'SUSPENDED', 'DEACTIVATED');
CREATE TYPE primary_role_code AS ENUM ('CITIZEN', 'VOLUNTEER', 'COORDINATOR', 'FIELD_RESPONDER', 'ADMINISTRATOR');
CREATE TYPE volunteer_verification_status AS ENUM ('REGISTERED', 'PENDING_VERIFICATION', 'VERIFIED', 'REJECTED', 'SUSPENDED');
CREATE TYPE volunteer_availability_status AS ENUM ('AVAILABLE', 'UNAVAILABLE', 'ON_TASK');
CREATE TYPE language_resource_provenance AS ENUM ('HUMAN_AUTHORED', 'HUMAN_TRANSLATED', 'BHASHINI_MT');
CREATE TYPE system_config_value_type AS ENUM ('BOOLEAN', 'INTEGER', 'STRING', 'JSON');

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NULL,
  phone VARCHAR(20) NULL,
  password_hash TEXT NOT NULL,
  full_name VARCHAR(150) NOT NULL,
  account_status user_account_status NOT NULL DEFAULT 'ACTIVE',
  failed_login_count INT NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
  locked_until TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_users_contact_identifier CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE UNIQUE INDEX uq_users_email_not_null ON users (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX uq_users_phone_not_null ON users (phone) WHERE phone IS NOT NULL;

CREATE TABLE roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code primary_role_code NOT NULL UNIQUE,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(100) NOT NULL UNIQUE,
  module VARCHAR(50) NOT NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_permissions_module ON permissions (module);

CREATE TABLE role_permissions (
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE user_roles (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  granted_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  csrf_token_hash CHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  idle_expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_sessions_idle_within_abs CHECK (idle_expires_at <= expires_at)
);
CREATE INDEX idx_sessions_user_revoked ON sessions (user_id, revoked_at);
CREATE INDEX idx_sessions_expires_at ON sessions (expires_at);

CREATE TABLE staff_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  employee_code VARCHAR(50) NULL,
  agency_name VARCHAR(120) NOT NULL,
  designation VARCHAR(100) NOT NULL,
  verified_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_staff_employee_code ON staff_profiles (employee_code) WHERE employee_code IS NOT NULL;

CREATE TABLE volunteer_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  verification_status volunteer_verification_status NOT NULL DEFAULT 'REGISTERED',
  skills_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  availability_status volunteer_availability_status NOT NULL DEFAULT 'AVAILABLE',
  reviewed_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ NULL,
  review_notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_volunteer_review_lifecycle
    CHECK (
      (verification_status IN ('REGISTERED', 'PENDING_VERIFICATION') AND reviewed_at IS NULL)
      OR (
        verification_status IN ('VERIFIED', 'REJECTED', 'SUSPENDED')
        AND reviewed_by IS NOT NULL
        AND reviewed_at IS NOT NULL
      )
    )
);
CREATE INDEX idx_volunteer_status_availability
  ON volunteer_profiles (verification_status, availability_status);

CREATE TABLE user_region_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  region_id UUID NOT NULL REFERENCES regions(id) ON DELETE RESTRICT,
  district_id UUID NULL,
  assigned_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ NULL,
  CONSTRAINT fk_user_region_district_match
    FOREIGN KEY (district_id, region_id) REFERENCES districts(id, region_id) MATCH SIMPLE ON DELETE RESTRICT
);
CREATE UNIQUE INDEX uq_user_region_active_assignment
  ON user_region_assignments (
    user_id,
    region_id,
    COALESCE(district_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  WHERE revoked_at IS NULL;

-- Moved from Batch 01 -> Batch 02 per DB-F01 (resolved after users table exists)
CREATE TABLE system_configurations (
  config_key VARCHAR(80) PRIMARY KEY,
  config_value_json JSONB NOT NULL,
  value_type system_config_value_type NOT NULL,
  is_sensitive BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE language_resources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  config_key VARCHAR(80) NOT NULL DEFAULT 'SUPPORTED_LANGUAGES' REFERENCES system_configurations(config_key) ON DELETE RESTRICT,
  language_code VARCHAR(10) NOT NULL,
  resource_key VARCHAR(120) NOT NULL,
  text_value TEXT NOT NULL,
  provenance language_resource_provenance NOT NULL,
  is_reviewed BOOLEAN NOT NULL DEFAULT FALSE,
  reviewer_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  content_version INT NOT NULL DEFAULT 1 CHECK (content_version >= 1),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_language_resources_version UNIQUE (language_code, resource_key, content_version),
  CONSTRAINT chk_language_resources_reviewer CHECK (is_reviewed = FALSE OR reviewer_user_id IS NOT NULL)
);
