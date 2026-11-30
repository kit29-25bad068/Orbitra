-- ORBITRA Phase 9 Migration 0007 Rollback

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orbitra_app') THEN
    REVOKE EXECUTE ON FUNCTION orbitra_purge_simulated_data(UUID) FROM orbitra_app;
    REVOKE ALL ON TABLE
      synchronization_records,
      notifications,
      notification_delivery_logs,
      v_regional_operational_analytics
    FROM orbitra_app;
  END IF;
END $$;

DROP FUNCTION IF EXISTS orbitra_purge_simulated_data(UUID);
DROP VIEW IF EXISTS v_regional_operational_analytics;

DROP TABLE IF EXISTS notification_delivery_logs;
DROP TABLE IF EXISTS notifications;
DROP TABLE IF EXISTS synchronization_records;

DROP TYPE IF EXISTS notification_delivery_status;
DROP TYPE IF EXISTS notification_channel;
DROP TYPE IF EXISTS sync_outcome_status;
DROP TYPE IF EXISTS sync_actor_type;
