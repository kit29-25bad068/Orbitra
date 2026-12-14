-- Rollback ORBITRA Migration 0008

ALTER TABLE distress_requests
  DROP CONSTRAINT IF EXISTS chk_distress_usable_location_and_anonymization;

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
    )
  );

DROP INDEX IF EXISTS idx_distress_requests_submitted_by_user;

ALTER TABLE distress_requests
  DROP COLUMN IF EXISTS profile_snapshot_json,
  DROP COLUMN IF EXISTS input_mode,
  DROP COLUMN IF EXISTS gps_captured_at,
  DROP COLUMN IF EXISTS location_source;

DROP TABLE IF EXISTS citizen_recovery_events;
DROP TABLE IF EXISTS citizen_consent_records;
DROP TABLE IF EXISTS citizen_saved_locations;
DROP TABLE IF EXISTS citizen_profiles;

ALTER TABLE users
  DROP COLUMN IF EXISTS must_change_password;

DROP TYPE IF EXISTS distress_input_mode;
DROP TYPE IF EXISTS distress_location_source;
DROP TYPE IF EXISTS citizen_location_type;
DROP TYPE IF EXISTS citizen_residence_type;
