-- ORBITRA Phase 9 Migration 0007: Batch 07 Offline Synchronization, Notifications, Analytics & Simulation Purge
-- Reference: docs/phase-1/03_DATABASE_DESIGN.md (§3.1, §3.7, §4.6 Batch 07, OA-09, DB-F05)
-- Depends strictly on: 0001-0006

CREATE TYPE sync_actor_type AS ENUM ('GUEST_TOKEN', 'CITIZEN_PUBLIC', 'STAFF_USER');
CREATE TYPE sync_outcome_status AS ENUM ('CREATED', 'REPLAYED', 'CONFLICT_PRESERVED', 'VALIDATION_FAILED');
CREATE TYPE notification_channel AS ENUM ('IN_APP', 'WEB_PUSH_DEFERRED', 'EMAIL_DEFERRED', 'SMS_DEFERRED');
CREATE TYPE notification_delivery_status AS ENUM ('PENDING', 'DELIVERED', 'FAILED', 'DEFERRED_DISABLED');

CREATE TABLE synchronization_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_submission_id UUID NOT NULL,
  actor_type sync_actor_type NOT NULL,
  actor_user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  actor_token_id UUID NULL,
  distress_request_id UUID NULL,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  background_job_id UUID NULL REFERENCES background_jobs(id) ON DELETE SET NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id UUID NOT NULL,
  sync_outcome sync_outcome_status NOT NULL,
  client_recorded_at TIMESTAMPTZ NULL,
  server_synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_sync_records_distress_sim
    FOREIGN KEY (distress_request_id, is_simulated)
    REFERENCES distress_requests(id, is_simulated) MATCH SIMPLE ON DELETE RESTRICT,
  CONSTRAINT fk_sync_records_token_distress_sim
    FOREIGN KEY (actor_token_id, distress_request_id, is_simulated)
    REFERENCES request_access_tokens(id, distress_request_id, is_simulated) MATCH SIMPLE ON DELETE RESTRICT,
  CONSTRAINT chk_sync_records_actor_attribution
    CHECK (
      (actor_type = 'CITIZEN_PUBLIC' AND actor_user_id IS NULL AND actor_token_id IS NULL)
      OR (actor_type = 'GUEST_TOKEN' AND actor_token_id IS NOT NULL AND actor_user_id IS NULL)
      OR (actor_type = 'STAFF_USER' AND actor_user_id IS NOT NULL AND actor_token_id IS NULL)
    )
);
CREATE INDEX idx_sync_records_client_sub ON synchronization_records (client_submission_id, server_synced_at DESC);
CREATE INDEX idx_sync_records_entity ON synchronization_records (entity_type, entity_id, server_synced_at DESC);
CREATE INDEX idx_sync_records_sim ON synchronization_records (is_simulated, server_synced_at DESC);

CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_seq BIGSERIAL UNIQUE NOT NULL,
  region_id UUID NULL REFERENCES regions(id) ON DELETE RESTRICT,
  recipient_user_id UUID NULL REFERENCES users(id) ON DELETE CASCADE,
  distress_request_id UUID NULL,
  alert_id UUID NULL,
  channel notification_channel NOT NULL DEFAULT 'IN_APP',
  event_type VARCHAR(80) NOT NULL,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  read_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_notifications_id_sim UNIQUE (id, is_simulated),
  CONSTRAINT chk_notifications_target
    CHECK (num_nonnulls(recipient_user_id, distress_request_id) >= 1),
  CONSTRAINT fk_notifications_distress_sim
    FOREIGN KEY (distress_request_id, is_simulated)
    REFERENCES distress_requests(id, is_simulated) MATCH SIMPLE ON DELETE RESTRICT,
  CONSTRAINT fk_notifications_alert_sim
    FOREIGN KEY (alert_id, is_simulated)
    REFERENCES alerts(id, is_simulated) MATCH SIMPLE ON DELETE SET NULL
);
CREATE INDEX idx_notifications_recipient_seq ON notifications (recipient_user_id, is_simulated, event_seq DESC);
CREATE INDEX idx_notifications_region_unread ON notifications (region_id, is_simulated, read_at) WHERE read_at IS NULL;

CREATE TABLE notification_delivery_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  channel notification_channel NOT NULL,
  delivery_status notification_delivery_status NOT NULL,
  attempt_count INT NOT NULL DEFAULT 1 CHECK (attempt_count >= 1),
  provider_response_code VARCHAR(60) NULL,
  error_message TEXT NULL,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_notif_delivery_notif_sim
    FOREIGN KEY (notification_id, is_simulated)
    REFERENCES notifications(id, is_simulated) ON DELETE CASCADE
);
CREATE INDEX idx_notif_delivery_logs_notif ON notification_delivery_logs (notification_id, attempted_at DESC);

-- Strictly PII-free aggregated operational analytics view (OA-08 / Privacy Separation)
CREATE OR REPLACE VIEW v_regional_operational_analytics AS
WITH req_stats AS (
  SELECT
    region_id,
    is_simulated,
    COUNT(*)::INT AS distress_total,
    COUNT(*) FILTER (WHERE status NOT IN ('CLOSED', 'DUPLICATE_CLOSED'))::INT AS distress_open,
    COUNT(*) FILTER (WHERE status IN ('CLOSED', 'DUPLICATE_CLOSED'))::INT AS distress_closed,
    COALESCE(SUM(effective_affected_count) FILTER (WHERE status NOT IN ('CLOSED', 'DUPLICATE_CLOSED')), 0)::INT AS affected_people_open
  FROM distress_requests
  GROUP BY region_id, is_simulated
),
inc_stats AS (
  SELECT
    region_id,
    is_simulated,
    COUNT(*)::INT AS incidents_total,
    COUNT(*) FILTER (WHERE status IN ('OPEN', 'VERIFIED', 'IN_PROGRESS'))::INT AS incidents_active,
    COUNT(*) FILTER (WHERE status IN ('RESOLVED', 'INVALID', 'DUPLICATE_CLOSED'))::INT AS incidents_closed,
    COUNT(*) FILTER (WHERE priority_band = 'P1_CRITICAL' AND status IN ('OPEN', 'VERIFIED', 'IN_PROGRESS'))::INT AS p1_critical_active,
    COUNT(*) FILTER (WHERE priority_band = 'P2_HIGH' AND status IN ('OPEN', 'VERIFIED', 'IN_PROGRESS'))::INT AS p2_high_active
  FROM incidents
  GROUP BY region_id, is_simulated
),
res_stats AS (
  SELECT
    region_id,
    is_simulated,
    COUNT(*) FILTER (WHERE current_status = 'AVAILABLE')::INT AS resources_available,
    COUNT(*) FILTER (WHERE current_status = 'ASSIGNED')::INT AS resources_assigned
  FROM resources
  GROUP BY region_id, is_simulated
),
asn_stats AS (
  SELECT
    a.region_id,
    a.is_simulated,
    COUNT(*) FILTER (WHERE a.status IN ('CREATED', 'ASSIGNED', 'ACCEPTED', 'IN_PROGRESS'))::INT AS assignments_active,
    COUNT(*) FILTER (WHERE a.status = 'COMPLETED')::INT AS assignments_completed,
    (
      SELECT COUNT(*)::INT
      FROM field_updates fu
      JOIN assignments ax ON ax.id = fu.assignment_id AND ax.is_simulated = fu.is_simulated
      WHERE ax.region_id = a.region_id
        AND ax.is_simulated = a.is_simulated
        AND fu.sync_conflict_status = 'PRESERVED_FOR_REVIEW'
    ) AS preserved_conflicts_pending
  FROM assignments a
  GROUP BY a.region_id, a.is_simulated
),
alert_stats AS (
  SELECT
    region_id,
    is_simulated,
    COUNT(*) FILTER (WHERE status = 'PUBLISHED')::INT AS alerts_published
  FROM alerts
  GROUP BY region_id, is_simulated
),
region_sim_grid AS (
  SELECT r.id AS region_id, r.code AS region_code, r.name_en AS region_name_en, s.is_simulated
  FROM regions r
  CROSS JOIN (VALUES (FALSE), (TRUE)) AS s(is_simulated)
)
SELECT
  g.region_id,
  g.region_code,
  g.region_name_en,
  g.is_simulated,
  COALESCE(req.distress_total, 0) AS distress_total,
  COALESCE(req.distress_open, 0) AS distress_open,
  COALESCE(req.distress_closed, 0) AS distress_closed,
  COALESCE(req.affected_people_open, 0) AS affected_people_open,
  COALESCE(inc.incidents_total, 0) AS incidents_total,
  COALESCE(inc.incidents_active, 0) AS incidents_active,
  COALESCE(inc.incidents_closed, 0) AS incidents_closed,
  COALESCE(inc.p1_critical_active, 0) AS p1_critical_active,
  COALESCE(inc.p2_high_active, 0) AS p2_high_active,
  COALESCE(res.resources_available, 0) AS resources_available,
  COALESCE(res.resources_assigned, 0) AS resources_assigned,
  COALESCE(asn.assignments_active, 0) AS assignments_active,
  COALESCE(asn.assignments_completed, 0) AS assignments_completed,
  COALESCE(asn.preserved_conflicts_pending, 0) AS preserved_conflicts_pending,
  COALESCE(al.alerts_published, 0) AS alerts_published
FROM region_sim_grid g
LEFT JOIN req_stats req ON req.region_id = g.region_id AND req.is_simulated = g.is_simulated
LEFT JOIN inc_stats inc ON inc.region_id = g.region_id AND inc.is_simulated = g.is_simulated
LEFT JOIN res_stats res ON res.region_id = g.region_id AND res.is_simulated = g.is_simulated
LEFT JOIN asn_stats asn ON asn.region_id = g.region_id AND asn.is_simulated = g.is_simulated
LEFT JOIN alert_stats al ON al.region_id = g.region_id AND al.is_simulated = g.is_simulated;

-- SECURITY DEFINER Simulated-Only Purge Helper (OA-09):
-- Owned by orbitra_migrator so append-only REVOKE UPDATE/DELETE remains intact for orbitra_app
-- while enabling strict WHERE is_simulated = TRUE cleanup across Batches 04-07.
-- Never touches audit_logs / audit_outbox (evidence immutable) or is_simulated = FALSE rows.
CREATE OR REPLACE FUNCTION orbitra_purge_simulated_data(p_region_id UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_counts JSONB := '{}'::jsonb;
  v_total INT := 0;
  v_cnt INT := 0;
BEGIN
  DELETE FROM notification_delivery_logs ndl
  USING notifications n
  WHERE ndl.notification_id = n.id
    AND ndl.is_simulated = TRUE
    AND n.is_simulated = TRUE
    AND (p_region_id IS NULL OR n.region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('notification_delivery_logs', v_cnt);

  DELETE FROM notifications
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('notifications', v_cnt);

  DELETE FROM synchronization_records sr
  WHERE sr.is_simulated = TRUE
    AND (
      p_region_id IS NULL
      OR EXISTS (
        SELECT 1 FROM distress_requests dr
        WHERE dr.id = sr.distress_request_id AND dr.is_simulated = TRUE AND dr.region_id = p_region_id
      )
    );
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('synchronization_records', v_cnt);

  DELETE FROM resolution_reports rr
  USING assignments a
  WHERE rr.assignment_id = a.id
    AND rr.is_simulated = TRUE
    AND (p_region_id IS NULL OR a.region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('resolution_reports', v_cnt);

  DELETE FROM field_updates fu
  USING assignments a
  WHERE fu.assignment_id = a.id
    AND fu.is_simulated = TRUE
    AND (p_region_id IS NULL OR a.region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('field_updates', v_cnt);

  DELETE FROM assignment_household_outcomes
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('assignment_household_outcomes', v_cnt);

  DELETE FROM assignment_status_history ash
  USING assignments a
  WHERE ash.assignment_id = a.id
    AND ash.is_simulated = TRUE
    AND (p_region_id IS NULL OR a.region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('assignment_status_history', v_cnt);

  DELETE FROM assignment_members
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('assignment_members', v_cnt);

  DELETE FROM resource_inventory_movements
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('resource_inventory_movements', v_cnt);

  DELETE FROM resource_inventory_items
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('resource_inventory_items', v_cnt);

  DELETE FROM assignments
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('assignments', v_cnt);

  DELETE FROM team_members
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('team_members', v_cnt);

  DELETE FROM response_teams
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('response_teams', v_cnt);

  DELETE FROM resource_availability ra
  USING resources r
  WHERE ra.resource_id = r.id
    AND ra.is_simulated = TRUE
    AND (p_region_id IS NULL OR r.region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('resource_availability', v_cnt);

  DELETE FROM resources
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('resources', v_cnt);

  DELETE FROM incident_priority_history iph
  USING incidents i
  WHERE iph.incident_id = i.id
    AND iph.is_simulated = TRUE
    AND (p_region_id IS NULL OR i.region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('incident_priority_history', v_cnt);

  DELETE FROM incident_status_history ish
  USING incidents i
  WHERE ish.incident_id = i.id
    AND ish.is_simulated = TRUE
    AND (p_region_id IS NULL OR i.region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('incident_status_history', v_cnt);

  DELETE FROM incident_verifications iv
  USING incidents i
  WHERE iv.incident_id = i.id
    AND iv.is_simulated = TRUE
    AND (p_region_id IS NULL OR i.region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('incident_verifications', v_cnt);

  DELETE FROM incident_relationships
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('incident_relationships', v_cnt);

  DELETE FROM incident_requests
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('incident_requests', v_cnt);

  DELETE FROM incidents
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('incidents', v_cnt);

  DELETE FROM request_location_history rlh
  USING distress_requests dr
  WHERE rlh.distress_request_id = dr.id
    AND rlh.is_simulated = TRUE
    AND (p_region_id IS NULL OR dr.region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('request_location_history', v_cnt);

  DELETE FROM request_status_history rsh
  USING distress_requests dr
  WHERE rsh.distress_request_id = dr.id
    AND rsh.is_simulated = TRUE
    AND (p_region_id IS NULL OR dr.region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('request_status_history', v_cnt);

  DELETE FROM distress_request_updates dru
  USING distress_requests dr
  WHERE dru.distress_request_id = dr.id
    AND dru.is_simulated = TRUE
    AND (p_region_id IS NULL OR dr.region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('distress_request_updates', v_cnt);

  DELETE FROM request_access_tokens rat
  USING distress_requests dr
  WHERE rat.distress_request_id = dr.id
    AND rat.is_simulated = TRUE
    AND (p_region_id IS NULL OR dr.region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('request_access_tokens', v_cnt);

  DELETE FROM distress_requests
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('distress_requests', v_cnt);

  DELETE FROM audio_clips ac
  USING alerts a
  WHERE ac.alert_id = a.id
    AND ac.is_simulated = TRUE
    AND (p_region_id IS NULL OR a.region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('audio_clips', v_cnt);

  DELETE FROM alert_status_history ash
  USING alerts a
  WHERE ash.alert_id = a.id
    AND ash.is_simulated = TRUE
    AND (p_region_id IS NULL OR a.region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('alert_status_history', v_cnt);

  DELETE FROM alert_translations atrans
  USING alerts a
  WHERE atrans.alert_id = a.id
    AND atrans.is_simulated = TRUE
    AND (p_region_id IS NULL OR a.region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('alert_translations', v_cnt);

  DELETE FROM alert_geographies
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('alert_geographies', v_cnt);

  UPDATE alerts
  SET supersedes_alert_id = NULL
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);

  DELETE FROM alerts
  WHERE is_simulated = TRUE AND (p_region_id IS NULL OR region_id = p_region_id);
  GET DIAGNOSTICS v_cnt = ROW_COUNT; v_total := v_total + v_cnt;
  v_counts := v_counts || jsonb_build_object('alerts', v_cnt);

  RETURN jsonb_build_object(
    'deletedCountsByTable', v_counts,
    'totalSimulatedRowsDeleted', v_total,
    'realOperationalRowsAffected', 0
  );
END;
$$;

REVOKE ALL ON FUNCTION orbitra_purge_simulated_data(UUID) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orbitra_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
      synchronization_records,
      notifications,
      notification_delivery_logs
    TO orbitra_app;
    GRANT USAGE, SELECT ON SEQUENCE notifications_event_seq_seq TO orbitra_app;
    GRANT SELECT ON v_regional_operational_analytics TO orbitra_app;
    GRANT EXECUTE ON FUNCTION orbitra_purge_simulated_data(UUID) TO orbitra_app;
  END IF;
END $$;
