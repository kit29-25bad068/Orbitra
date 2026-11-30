-- ORBITRA Phase 5 Migration 0004: Batch 04 Alerts, Localization & Audio Clips
-- Reference: docs/phase-1/03_DATABASE_DESIGN.md (§3.3, §4.6 Batch 04, DB-03, DB-07, DB-R04, DB-R05, DB-R11, DB-R12, DB-F03, DB-F07, DEC-03, DEC-06, DEC-07)
-- Depends strictly on Batches 01-03 (zero forward FKs).

CREATE TYPE alert_source_type AS ENUM ('COORDINATOR', 'SIMULATED', 'EXTERNAL_FEED');
CREATE TYPE alert_hazard_category AS ENUM ('FLOOD', 'CYCLONE', 'STORM_SURGE', 'HEAVY_RAIN', 'OTHER');
CREATE TYPE alert_severity AS ENUM ('ADVISORY', 'WATCH', 'WARNING', 'EMERGENCY');
CREATE TYPE alert_status AS ENUM (
  'DRAFT',
  'VALIDATION',
  'REVIEW',
  'AUTHORIZED',
  'PUBLISHED',
  'EXPIRED',
  'WITHDRAWN',
  'SUPERSEDED'
);
CREATE TYPE alert_translation_tier AS ENUM ('REVIEWED_SIMPLIFIED', 'TRANSLATED', 'AI_ASSISTED');
CREATE TYPE alert_translation_provenance AS ENUM (
  'HUMAN_AUTHORED',
  'HUMAN_TRANSLATED',
  'BHASHINI_MT',
  'GEMINI_AI'
);
CREATE TYPE alert_history_actor_type AS ENUM ('STAFF_USER', 'SYSTEM_WORKER');
CREATE TYPE audio_clip_target_type AS ENUM ('PREPAREDNESS_GUIDE', 'ALERT');

CREATE TABLE alert_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  source_type alert_source_type NOT NULL,
  is_verified_policy_approved BOOLEAN NOT NULL DEFAULT FALSE,
  auto_publish_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_alert_sources_id_type UNIQUE (id, source_type),
  CONSTRAINT chk_alert_sources_external_no_autopublish
    CHECK (source_type <> 'EXTERNAL_FEED' OR auto_publish_allowed = FALSE)
);

CREATE TABLE alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id UUID NOT NULL REFERENCES regions(id) ON DELETE RESTRICT,
  source_id UUID NOT NULL,
  source_type alert_source_type NOT NULL,
  hazard_category alert_hazard_category NOT NULL,
  severity alert_severity NOT NULL,
  status alert_status NOT NULL DEFAULT 'DRAFT',
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  official_title TEXT NOT NULL,
  official_body TEXT NOT NULL,
  source_language VARCHAR(10) NOT NULL,
  author_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  validator_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  reviewer_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  authorizer_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  publisher_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  supersedes_alert_id UUID NULL,
  validated_at TIMESTAMPTZ NULL,
  reviewed_at TIMESTAMPTZ NULL,
  authorized_at TIMESTAMPTZ NULL,
  issued_at TIMESTAMPTZ NULL,
  expires_at TIMESTAMPTZ NULL,
  version INT NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_alerts_id_sim UNIQUE (id, is_simulated),
  CONSTRAINT uq_alerts_id_region_sim UNIQUE (id, region_id, is_simulated),
  CONSTRAINT fk_alerts_source_type_match
    FOREIGN KEY (source_id, source_type) REFERENCES alert_sources(id, source_type) ON DELETE RESTRICT,
  CONSTRAINT fk_alerts_supersedes_match
    FOREIGN KEY (supersedes_alert_id, region_id, is_simulated) REFERENCES alerts(id, region_id, is_simulated) MATCH SIMPLE ON DELETE RESTRICT,
  CONSTRAINT chk_alerts_source_simulation_match
    CHECK (
      (source_type = 'SIMULATED' AND is_simulated = TRUE)
      OR (source_type IN ('COORDINATOR', 'EXTERNAL_FEED') AND is_simulated = FALSE)
    ),
  CONSTRAINT chk_alerts_reviewer_not_author
    CHECK (reviewer_user_id IS NULL OR reviewer_user_id <> author_user_id),
  CONSTRAINT chk_alerts_authorizer_independent
    CHECK (
      authorizer_user_id IS NULL
      OR (authorizer_user_id <> author_user_id AND authorizer_user_id <> reviewer_user_id)
    ),
  CONSTRAINT chk_alerts_publisher_not_author
    CHECK (publisher_user_id IS NULL OR publisher_user_id <> author_user_id),
  CONSTRAINT chk_alerts_two_person_publish_complete
    CHECK (
      source_type NOT IN ('COORDINATOR', 'EXTERNAL_FEED')
      OR status NOT IN ('PUBLISHED', 'EXPIRED', 'WITHDRAWN', 'SUPERSEDED')
      OR (
        validator_user_id IS NOT NULL
        AND validated_at IS NOT NULL
        AND reviewer_user_id IS NOT NULL
        AND reviewed_at IS NOT NULL
        AND authorizer_user_id IS NOT NULL
        AND authorized_at IS NOT NULL
        AND publisher_user_id IS NOT NULL
        AND issued_at IS NOT NULL
      )
    ),
  CONSTRAINT chk_alerts_expiry_after_issue
    CHECK (expires_at IS NULL OR issued_at IS NULL OR expires_at > issued_at)
);
CREATE INDEX idx_alerts_region_status_sim_exp
  ON alerts (region_id, status, is_simulated, expires_at);

CREATE TABLE alert_geographies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id UUID NOT NULL,
  region_id UUID NOT NULL,
  district_id UUID NOT NULL,
  locality_id UUID NULL,
  is_simulated BOOLEAN NOT NULL,
  target_polygon GEOMETRY(MultiPolygon, 4326) NULL,
  CONSTRAINT fk_alert_geographies_alert_match
    FOREIGN KEY (alert_id, region_id, is_simulated) REFERENCES alerts(id, region_id, is_simulated) ON DELETE CASCADE,
  CONSTRAINT fk_alert_geographies_district_match
    FOREIGN KEY (district_id, region_id) REFERENCES districts(id, region_id) ON DELETE RESTRICT,
  CONSTRAINT fk_alert_geographies_locality_match
    FOREIGN KEY (locality_id, district_id, region_id) REFERENCES localities(id, district_id, region_id) MATCH SIMPLE ON DELETE RESTRICT
);
CREATE INDEX idx_alert_geographies_polygon_gist ON alert_geographies USING GIST (target_polygon);

CREATE TABLE alert_translations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  language_code VARCHAR(10) NOT NULL,
  content_tier alert_translation_tier NOT NULL,
  translated_title TEXT NOT NULL,
  translated_body TEXT NOT NULL,
  safety_instructions TEXT NOT NULL,
  provenance alert_translation_provenance NOT NULL,
  is_reviewed BOOLEAN NOT NULL DEFAULT FALSE,
  reviewer_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  content_version INT NOT NULL DEFAULT 1 CHECK (content_version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_alert_translations_alert_sim
    FOREIGN KEY (alert_id, is_simulated) REFERENCES alerts(id, is_simulated) ON DELETE CASCADE,
  CONSTRAINT chk_alert_translations_reviewer
    CHECK (is_reviewed = FALSE OR reviewer_user_id IS NOT NULL),
  CONSTRAINT chk_alert_translations_provenance_tier
    CHECK (
      (provenance IN ('BHASHINI_MT', 'GEMINI_AI') AND content_tier IN ('TRANSLATED', 'AI_ASSISTED'))
      OR provenance IN ('HUMAN_AUTHORED', 'HUMAN_TRANSLATED')
    ),
  CONSTRAINT uq_alert_translations_lang_tier_ver
    UNIQUE (alert_id, language_code, content_tier, content_version)
);

CREATE TABLE alert_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id UUID NOT NULL,
  is_simulated BOOLEAN NOT NULL,
  from_status VARCHAR(30) NULL,
  to_status VARCHAR(30) NOT NULL,
  actor_type alert_history_actor_type NOT NULL,
  actor_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_alert_status_history_alert_sim
    FOREIGN KEY (alert_id, is_simulated) REFERENCES alerts(id, is_simulated) ON DELETE CASCADE,
  CONSTRAINT chk_alert_status_history_actor
    CHECK (
      (actor_type = 'STAFF_USER' AND actor_user_id IS NOT NULL)
      OR (actor_type = 'SYSTEM_WORKER' AND actor_user_id IS NULL)
    )
);

CREATE TABLE audio_clips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type audio_clip_target_type NOT NULL,
  preparedness_guide_id UUID NULL REFERENCES preparedness_guides(id) ON DELETE CASCADE,
  alert_id UUID NULL,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  language_code VARCHAR(10) NOT NULL,
  clip_url TEXT NOT NULL,
  mime_type VARCHAR(40) NOT NULL,
  duration_seconds INT NOT NULL CHECK (duration_seconds > 0 AND duration_seconds <= 300),
  byte_size INT NOT NULL CHECK (byte_size > 0),
  is_reviewed BOOLEAN NOT NULL DEFAULT FALSE,
  reviewed_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  content_version INT NOT NULL DEFAULT 1 CHECK (content_version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_audio_clips_exclusive_arc
    CHECK (num_nonnulls(preparedness_guide_id, alert_id) = 1),
  CONSTRAINT chk_audio_clips_target_sim_match
    CHECK (
      (target_type = 'PREPAREDNESS_GUIDE' AND preparedness_guide_id IS NOT NULL AND is_simulated = FALSE)
      OR (target_type = 'ALERT' AND alert_id IS NOT NULL)
    ),
  CONSTRAINT fk_audio_clips_alert_sim
    FOREIGN KEY (alert_id, is_simulated) REFERENCES alerts(id, is_simulated) MATCH SIMPLE ON DELETE CASCADE
);
CREATE UNIQUE INDEX uq_audio_clips_guide_lang_ver
  ON audio_clips (preparedness_guide_id, language_code, content_version)
  WHERE preparedness_guide_id IS NOT NULL;
CREATE UNIQUE INDEX uq_audio_clips_alert_lang_ver
  ON audio_clips (alert_id, language_code, content_version)
  WHERE alert_id IS NOT NULL;
