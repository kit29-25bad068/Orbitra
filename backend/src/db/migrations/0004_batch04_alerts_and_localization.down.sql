-- ORBITRA Phase 5 Migration 0004 Rollback: Batch 04 Alerts, Localization & Audio Clips

DROP TABLE IF EXISTS audio_clips;
DROP TABLE IF EXISTS alert_status_history;
DROP TABLE IF EXISTS alert_translations;
DROP TABLE IF EXISTS alert_geographies;
DROP TABLE IF EXISTS alerts;
DROP TABLE IF EXISTS alert_sources;

DROP TYPE IF EXISTS audio_clip_target_type;
DROP TYPE IF EXISTS alert_history_actor_type;
DROP TYPE IF EXISTS alert_translation_provenance;
DROP TYPE IF EXISTS alert_translation_tier;
DROP TYPE IF EXISTS alert_status;
DROP TYPE IF EXISTS alert_severity;
DROP TYPE IF EXISTS alert_hazard_category;
DROP TYPE IF EXISTS alert_source_type;
