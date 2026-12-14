import { describe, expect, it } from 'vitest';
import {
  loadMigrations,
  migrateDownLast,
  migrateUp,
  type SqlExecutorClient
} from '../src/db/migrate.js';
import {
  seedAlertSources,
  seedPreparednessAndShelters,
  seedRbacAndPlatformConfig,
  seedRequestCategories,
  seedResourceCategories,
  seedTamilNaduDemoGeography
} from '../src/db/seed.js';

function createMockSqlClient() {
  const executedSql: string[] = [];
  const applied = new Map<string, string>();

  const client: SqlExecutorClient = {
    async query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: R[] }> {
      executedSql.push(sql);
      if (sql.includes('SELECT id, checksum_sha256 FROM schema_migrations')) {
        const rows = Array.from(applied.entries()).map(([id, checksum_sha256]) => ({
          id,
          checksum_sha256
        }));
        return { rows: rows as R[] };
      }
      if (sql.includes('SELECT id FROM schema_migrations ORDER BY id DESC LIMIT 1')) {
        const ids = Array.from(applied.keys()).sort();
        const latest = ids.at(-1);
        return { rows: (latest ? [{ id: latest }] : []) as R[] };
      }
      if (sql.startsWith('INSERT INTO schema_migrations')) {
        applied.set(String(params?.[0]), String(params?.[1]));
      }
      if (sql.startsWith('DELETE FROM schema_migrations')) {
        applied.delete(String(params?.[0]));
      }
      return { rows: [] };
    }
  };

  return { client, executedSql, applied };
}

describe('Phase 2 & 3 SQL Migrations, Runner & Seed Logic', () => {
  it('loads paired up/down SQL files adhering strictly to Batches 01-08 scope', async () => {
    const migrations = await loadMigrations();
    expect(migrations).toHaveLength(8);
    const m0001 = migrations[0]!;
    const m0002 = migrations[1]!;
    const m0003 = migrations[2]!;
    const m0004 = migrations[3]!;
    const m0005 = migrations[4]!;
    const m0006 = migrations[5]!;
    const m0007 = migrations[6]!;
    const m0008 = migrations[7]!;
    expect(m0001.id).toBe('0001_batch01_core_geography_and_infrastructure');
    expect(m0002.id).toBe('0002_batch02_identity_rbac_and_config');
    expect(m0003.id).toBe('0003_batch03_preparedness_and_shelters');
    expect(m0004.id).toBe('0004_batch04_alerts_and_localization');
    expect(m0005.id).toBe('0005_batch05_distress_and_incidents');
    expect(m0006.id).toBe('0006_batch06_prioritization_resources_assignments');
    expect(m0007.id).toBe('0007_batch07_sync_notifications_and_analytics');
    expect(m0008.id).toBe('0008_batch08_citizen_profiles_and_quick_emergency');

    const batch01Tables = [
      'regions',
      'districts',
      'localities',
      'geographic_boundaries',
      'audit_outbox',
      'audit_logs',
      'idempotency_records',
      'background_jobs'
    ];
    for (const tbl of batch01Tables) {
      expect(m0001.upSql).toContain(`CREATE TABLE ${tbl}`);
      expect(m0001.downSql).toContain(`DROP TABLE IF EXISTS ${tbl}`);
    }

    const batch02Tables = [
      'roles',
      'permissions',
      'role_permissions',
      'users',
      'user_roles',
      'sessions',
      'staff_profiles',
      'volunteer_profiles',
      'user_region_assignments',
      'system_configurations',
      'language_resources'
    ];
    for (const tbl of batch02Tables) {
      expect(m0002.upSql).toContain(`CREATE TABLE ${tbl}`);
      expect(m0002.downSql).toContain(`DROP TABLE IF EXISTS ${tbl}`);
    }

    const batch03Tables = [
      'preparedness_guides',
      'emergency_checklists',
      'emergency_contacts',
      'shelters'
    ];
    for (const tbl of batch03Tables) {
      expect(m0003.upSql).toContain(`CREATE TABLE ${tbl}`);
      expect(m0003.downSql).toContain(`DROP TABLE IF EXISTS ${tbl}`);
    }

    const batch04Tables = [
      'alert_sources',
      'alerts',
      'alert_geographies',
      'alert_translations',
      'alert_status_history',
      'audio_clips'
    ];
    for (const tbl of batch04Tables) {
      expect(m0004.upSql).toContain(`CREATE TABLE ${tbl}`);
      expect(m0004.downSql).toContain(`DROP TABLE IF EXISTS ${tbl}`);
    }

    const batch05Tables = [
      'request_categories',
      'distress_requests',
      'request_access_tokens',
      'distress_request_updates',
      'request_status_history',
      'request_location_history',
      'incidents',
      'incident_requests',
      'incident_relationships',
      'incident_verifications',
      'incident_status_history'
    ];
    for (const tbl of batch05Tables) {
      expect(m0005.upSql).toContain(`CREATE TABLE ${tbl}`);
      expect(m0005.downSql).toContain(`DROP TABLE IF EXISTS ${tbl}`);
    }

    const batch05Enums = [
      'distress_request_status',
      'distress_urgency_level',
      'distress_update_actor_type',
      'distress_history_actor_type',
      'incident_status',
      'priority_band',
      'incident_request_link_status',
      'incident_relationship_type',
      'suggestion_review_status',
      'incident_history_actor_type'
    ];
    for (const enumType of batch05Enums) {
      expect(m0005.upSql).toContain(`CREATE TYPE ${enumType}`);
      expect(m0005.downSql).toContain(`DROP TYPE IF EXISTS ${enumType}`);
    }

    // Enforce Blocker 3, DEC-06 & Phase boundaries: zero Batch 06+ / deferred tables in 0001-0005
    expect(m0001.upSql).toContain('num_nonnulls(response_body_json, sealed_response_ciphertext) = 1');
    expect(m0004.upSql).toContain("source_type <> 'EXTERNAL_FEED' OR auto_publish_allowed = FALSE");
    expect(m0005.upSql).toContain('chk_incidents_hazard_category');
    expect(m0005.upSql).toContain('chk_distress_closed_timestamp');
    expect(m0005.upSql).toContain('chk_distress_usable_location_and_anonymization');
    expect(m0001.upSql).not.toMatch(/CREATE TABLE\s+(users|sessions|alerts|distress_requests|shelters|system_configurations)\b/);
    expect(m0002.upSql).not.toMatch(/CREATE TABLE\s+(alerts|distress_requests|shelters|emergency_checklists|incidents|resources|assignments)\b/);
    expect(m0003.upSql).not.toMatch(/CREATE TABLE\s+(alerts|audio_clips|distress_requests|incidents|resources|assignments|notifications)\b/);
    expect(m0004.upSql).not.toMatch(/CREATE TABLE\s+(distress_requests|request_access_tokens|incidents|resources|assignments|notifications)\b/);
    expect(m0005.upSql).not.toMatch(/CREATE TABLE\s+(incident_priority_history|resources|assignments|assignment_household_outcomes|field_updates|synchronization_records|notifications|citizen_profiles|request_attachments)\b/);

    const batch06Tables = [
      'incident_priority_history',
      'resource_categories',
      'resources',
      'resource_availability',
      'response_teams',
      'team_members',
      'assignments',
      'assignment_members',
      'assignment_status_history',
      'assignment_household_outcomes',
      'field_updates',
      'resolution_reports',
      'resource_inventory_items',
      'resource_inventory_movements'
    ];
    for (const tbl of batch06Tables) {
      expect(m0006.upSql).toContain(`CREATE TABLE ${tbl}`);
      expect(m0006.downSql).toContain(`DROP TABLE IF EXISTS ${tbl}`);
    }
    expect(m0006.upSql).not.toMatch(/CREATE TABLE\s+(synchronization_records|notifications|notification_delivery_logs|citizen_profiles|request_attachments)\b/);

    const batch07Tables = [
      'synchronization_records',
      'notifications',
      'notification_delivery_logs'
    ];
    for (const tbl of batch07Tables) {
      expect(m0007.upSql).toContain(`CREATE TABLE ${tbl}`);
      expect(m0007.downSql).toContain(`DROP TABLE IF EXISTS ${tbl}`);
    }
    expect(m0007.upSql).toContain('CREATE OR REPLACE VIEW v_regional_operational_analytics');
    expect(m0007.upSql).toContain('CREATE OR REPLACE FUNCTION orbitra_purge_simulated_data');
    expect(m0007.downSql).toContain('DROP FUNCTION IF EXISTS orbitra_purge_simulated_data');
    expect(m0007.downSql).toContain('DROP VIEW IF EXISTS v_regional_operational_analytics');

    const batch08Tables = [
      'citizen_profiles',
      'citizen_saved_locations',
      'citizen_consent_records',
      'citizen_recovery_events'
    ];
    for (const tbl of batch08Tables) {
      expect(m0008.upSql).toContain(`CREATE TABLE ${tbl}`);
      expect(m0008.downSql).toContain(`DROP TABLE IF EXISTS ${tbl}`);
    }
    expect(m0008.upSql).toContain('ADD COLUMN must_change_password');
    expect(m0008.upSql).toContain('ADD COLUMN location_source');
  });

  it('supports idempotent up-migration, Batch 01-08 seed invocation, and clean down rollback in runner', async () => {
    const mock = createMockSqlClient();
    const firstUp = await migrateUp(mock.client);
    expect(firstUp.applied).toEqual([
      '0001_batch01_core_geography_and_infrastructure',
      '0002_batch02_identity_rbac_and_config',
      '0003_batch03_preparedness_and_shelters',
      '0004_batch04_alerts_and_localization',
      '0005_batch05_distress_and_incidents',
      '0006_batch06_prioritization_resources_assignments',
      '0007_batch07_sync_notifications_and_analytics',
      '0008_batch08_citizen_profiles_and_quick_emergency'
    ]);
    expect(firstUp.skipped).toEqual([]);

    const secondUp = await migrateUp(mock.client);
    expect(secondUp.applied).toEqual([]);
    expect(secondUp.skipped).toEqual([
      '0001_batch01_core_geography_and_infrastructure',
      '0002_batch02_identity_rbac_and_config',
      '0003_batch03_preparedness_and_shelters',
      '0004_batch04_alerts_and_localization',
      '0005_batch05_distress_and_incidents',
      '0006_batch06_prioritization_resources_assignments',
      '0007_batch07_sync_notifications_and_analytics',
      '0008_batch08_citizen_profiles_and_quick_emergency'
    ]);

    const seedGeo = await seedTamilNaduDemoGeography(mock.client);
    expect(seedGeo.regionCode).toBe('TN');

    const seedRbac = await seedRbacAndPlatformConfig(mock.client);
    expect(seedRbac.rolesSeeded).toBe(5);
    expect(seedRbac.permissionsSeeded).toBe(36);

    const seedPhase4 = await seedPreparednessAndShelters(mock.client);
    expect(seedPhase4.guidesSeeded).toBe(2);
    expect(seedPhase4.contactsSeeded).toBe(3);
    expect(seedPhase4.sheltersSeeded).toBe(2);
    const shelterInsertSql = mock.executedSql.find((s) => s.includes('INSERT INTO shelters'));
    expect(shelterInsertSql).toBeDefined();
    expect(shelterInsertSql).not.toContain("'OPEN'");
    expect(shelterInsertSql).toContain("'UNVERIFIED'");

    const seedPhase5 = await seedAlertSources(mock.client);
    expect(seedPhase5.sourcesSeeded).toBe(3);

    const seedPhase6 = await seedRequestCategories(mock.client);
    expect(seedPhase6.categoriesSeeded).toBe(8);

    const seedPhase7 = await seedResourceCategories(mock.client);
    expect(seedPhase7.categoriesSeeded).toBe(8);

    const down8 = await migrateDownLast(mock.client);
    expect(down8.rolledBack).toBe('0008_batch08_citizen_profiles_and_quick_emergency');
    const down7 = await migrateDownLast(mock.client);
    expect(down7.rolledBack).toBe('0007_batch07_sync_notifications_and_analytics');
    const down6 = await migrateDownLast(mock.client);
    expect(down6.rolledBack).toBe('0006_batch06_prioritization_resources_assignments');
    const down5 = await migrateDownLast(mock.client);
    expect(down5.rolledBack).toBe('0005_batch05_distress_and_incidents');
    const down4 = await migrateDownLast(mock.client);
    expect(down4.rolledBack).toBe('0004_batch04_alerts_and_localization');
    const down3 = await migrateDownLast(mock.client);
    expect(down3.rolledBack).toBe('0003_batch03_preparedness_and_shelters');
    const down2 = await migrateDownLast(mock.client);
    expect(down2.rolledBack).toBe('0002_batch02_identity_rbac_and_config');
    const down1 = await migrateDownLast(mock.client);
    expect(down1.rolledBack).toBe('0001_batch01_core_geography_and_infrastructure');
    expect(mock.applied.size).toBe(0);
  });
});
