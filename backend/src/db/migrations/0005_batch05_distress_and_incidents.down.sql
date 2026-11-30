-- ORBITRA Phase 6 Migration 0005 Rollback: Batch 05 Distress Requests, Guest Tracking & Incident Management

-- 1. Drop Incident Child Tables
DROP TABLE IF EXISTS incident_status_history;
DROP TABLE IF EXISTS incident_verifications;
DROP TABLE IF EXISTS incident_relationships;
DROP TABLE IF EXISTS incident_requests;

-- 2. Drop Core Incident Table
DROP TABLE IF EXISTS incidents;

-- 3. Drop Distress Child Tables
DROP TABLE IF EXISTS request_location_history;
DROP TABLE IF EXISTS request_status_history;
DROP TABLE IF EXISTS distress_request_updates;

-- 4. Drop Token & Core Distress Tables
DROP TABLE IF EXISTS request_access_tokens;
DROP TABLE IF EXISTS distress_requests;

-- 5. Drop Catalog Table
DROP TABLE IF EXISTS request_categories;

-- 6. Drop All 10 Batch 05 Enums in reverse order
DROP TYPE IF EXISTS incident_history_actor_type;
DROP TYPE IF EXISTS suggestion_review_status;
DROP TYPE IF EXISTS incident_relationship_type;
DROP TYPE IF EXISTS incident_request_link_status;
DROP TYPE IF EXISTS priority_band;
DROP TYPE IF EXISTS incident_status;
DROP TYPE IF EXISTS distress_history_actor_type;
DROP TYPE IF EXISTS distress_update_actor_type;
DROP TYPE IF EXISTS distress_urgency_level;
DROP TYPE IF EXISTS distress_request_status;
