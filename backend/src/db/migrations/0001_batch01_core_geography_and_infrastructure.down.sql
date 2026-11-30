-- ORBITRA Phase 2 Migration 0001 Rollback: Batch 01 Core Geography & Infrastructure
-- Safe reverse-dependency teardown for dev/CI reset & verification.

DROP TABLE IF EXISTS background_jobs;
DROP TABLE IF EXISTS idempotency_records;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
DROP FUNCTION IF EXISTS orbitra_prevent_audit_log_mutation();
DROP TABLE IF EXISTS audit_logs;
DROP TABLE IF EXISTS audit_outbox;

DROP TABLE IF EXISTS geographic_boundaries;
DROP TABLE IF EXISTS localities;
DROP TABLE IF EXISTS districts;
DROP TABLE IF EXISTS regions;

DROP TYPE IF EXISTS background_job_status;
DROP TYPE IF EXISTS idempotency_status;
DROP TYPE IF EXISTS audit_actor_type;
DROP TYPE IF EXISTS geo_entity_type;
