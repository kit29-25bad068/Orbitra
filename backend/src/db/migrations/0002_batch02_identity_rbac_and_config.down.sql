-- ORBITRA Phase 3 Migration 0002 Rollback: Batch 02 Identity, RBAC & Platform Configuration

DROP TABLE IF EXISTS language_resources;
DROP TABLE IF EXISTS system_configurations;
DROP TABLE IF EXISTS user_region_assignments;
DROP TABLE IF EXISTS volunteer_profiles;
DROP TABLE IF EXISTS staff_profiles;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS user_roles;
DROP TABLE IF EXISTS role_permissions;
DROP TABLE IF EXISTS permissions;
DROP TABLE IF EXISTS roles;
DROP TABLE IF EXISTS users;

DROP TYPE IF EXISTS system_config_value_type;
DROP TYPE IF EXISTS language_resource_provenance;
DROP TYPE IF EXISTS volunteer_availability_status;
DROP TYPE IF EXISTS volunteer_verification_status;
DROP TYPE IF EXISTS primary_role_code;
DROP TYPE IF EXISTS user_account_status;
