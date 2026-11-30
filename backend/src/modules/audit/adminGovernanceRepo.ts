import crypto from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import {
  AnalyticsOverviewResponseSchema,
  AuditLogItemSchema,
  DlqJobSummarySchema,
  redactOperationalErrorMessage,
  SimulationPurgeResponseSchema,
  SystemConfigResponseSchema,
  type AnalyticsOverviewResponse,
  type AuditLogItem,
  type DlqJobSummary,
  type SimulationPurgeResponse,
  type SystemConfigPatchRequest,
  type SystemConfigResponse
} from '@orbitra/shared';
import type { Phase2Database } from '../../db/types.js';
import { recordTransactionalAuditEvent, type AuditOutboxRepository } from './auditOutbox.js';

export interface AdminGovernanceRepository {
  queryRegionalAnalytics(input: {
    allowedRegionIds: readonly string[];
    allowGlobal: boolean;
    includeSimulated: boolean;
    simulationReadAuthorized: boolean;
  }): Promise<AnalyticsOverviewResponse>;

  queryAuditLogs(input: {
    allowedRegionIds: readonly string[];
    allowGlobal: boolean;
    regionId?: string | undefined;
    actionCode?: string | undefined;
    limit: number;
  }): Promise<AuditLogItem[]>;

  listDlqJobs(input: { status?: string | undefined; limit: number }): Promise<DlqJobSummary[]>;

  getSystemConfig(): Promise<SystemConfigResponse>;
  updateSystemConfig(input: {
    patch: SystemConfigPatchRequest;
    actorUserId: string;
    actorRole: string;
    correlationId: string;
  }): Promise<SystemConfigResponse>;

  executeSimulatedPurge(input: {
    dryRun: boolean;
    regionId: string | null;
    actorUserId: string;
    actorRole: string;
    correlationId: string;
  }): Promise<SimulationPurgeResponse>;
}

const SIMULATED_DRYRUN_TABLES = [
  'alerts',
  'distress_requests',
  'incidents',
  'resources',
  'assignments',
  'resource_inventory_items',
  'notifications',
  'synchronization_records'
] as const;

export function createKyselyAdminGovernanceRepo(
  db: Kysely<Phase2Database>,
  auditRepo: AuditOutboxRepository
): AdminGovernanceRepository {
  async function readConfigValue<T>(key: string, fallback: T): Promise<T> {
    const row = await db
      .selectFrom('system_configurations')
      .select(['config_value_json'])
      .where('config_key', '=', key)
      .executeTakeFirst();
    if (!row) return fallback;
    const val = (row.config_value_json as { value?: unknown } | undefined)?.value;
    return (val !== undefined ? val : fallback) as T;
  }

  return {
    async queryRegionalAnalytics(input): Promise<AnalyticsOverviewResponse> {
      let query = db
        .selectFrom('v_regional_operational_analytics')
        .selectAll()
        .orderBy('region_code', 'asc')
        .orderBy('is_simulated', 'asc');

      if (!input.includeSimulated || !input.simulationReadAuthorized) {
        query = query.where('is_simulated', '=', false);
      }
      if (!input.allowGlobal) {
        if (input.allowedRegionIds.length === 0) {
          return AnalyticsOverviewResponseSchema.parse({
            generatedAt: new Date().toISOString(),
            includeSimulated: false,
            simulationReadAuthorized: input.simulationReadAuthorized,
            totals: {
              distressTotal: 0,
              distressOpen: 0,
              distressClosed: 0,
              affectedPeopleOpen: 0,
              incidentsTotal: 0,
              incidentsActive: 0,
              incidentsClosed: 0,
              p1CriticalActive: 0,
              p2HighActive: 0,
              resourcesAvailable: 0,
              resourcesAssigned: 0,
              assignmentsActive: 0,
              assignmentsCompleted: 0,
              preservedConflictsPending: 0,
              alertsPublished: 0
            },
            regions: []
          });
        }
        query = query.where('region_id', 'in', [...input.allowedRegionIds]);
      }

      const rows = await query.execute();
      const regions = rows.map((r) => ({
        regionId: r.region_id,
        regionCode: r.region_code,
        regionNameEn: r.region_name_en,
        isSimulated: r.is_simulated,
        distressTotal: Number(r.distress_total ?? 0),
        distressOpen: Number(r.distress_open ?? 0),
        distressClosed: Number(r.distress_closed ?? 0),
        affectedPeopleOpen: Number(r.affected_people_open ?? 0),
        incidentsTotal: Number(r.incidents_total ?? 0),
        incidentsActive: Number(r.incidents_active ?? 0),
        incidentsClosed: Number(r.incidents_closed ?? 0),
        p1CriticalActive: Number(r.p1_critical_active ?? 0),
        p2HighActive: Number(r.p2_high_active ?? 0),
        resourcesAvailable: Number(r.resources_available ?? 0),
        resourcesAssigned: Number(r.resources_assigned ?? 0),
        assignmentsActive: Number(r.assignments_active ?? 0),
        assignmentsCompleted: Number(r.assignments_completed ?? 0),
        preservedConflictsPending: Number(r.preserved_conflicts_pending ?? 0),
        alertsPublished: Number(r.alerts_published ?? 0)
      }));

      const totals = regions.reduce(
        (acc, b) => ({
          distressTotal: acc.distressTotal + b.distressTotal,
          distressOpen: acc.distressOpen + b.distressOpen,
          distressClosed: acc.distressClosed + b.distressClosed,
          affectedPeopleOpen: acc.affectedPeopleOpen + b.affectedPeopleOpen,
          incidentsTotal: acc.incidentsTotal + b.incidentsTotal,
          incidentsActive: acc.incidentsActive + b.incidentsActive,
          incidentsClosed: acc.incidentsClosed + b.incidentsClosed,
          p1CriticalActive: acc.p1CriticalActive + b.p1CriticalActive,
          p2HighActive: acc.p2HighActive + b.p2HighActive,
          resourcesAvailable: acc.resourcesAvailable + b.resourcesAvailable,
          resourcesAssigned: acc.resourcesAssigned + b.resourcesAssigned,
          assignmentsActive: acc.assignmentsActive + b.assignmentsActive,
          assignmentsCompleted: acc.assignmentsCompleted + b.assignmentsCompleted,
          preservedConflictsPending: acc.preservedConflictsPending + b.preservedConflictsPending,
          alertsPublished: acc.alertsPublished + b.alertsPublished
        }),
        {
          distressTotal: 0,
          distressOpen: 0,
          distressClosed: 0,
          affectedPeopleOpen: 0,
          incidentsTotal: 0,
          incidentsActive: 0,
          incidentsClosed: 0,
          p1CriticalActive: 0,
          p2HighActive: 0,
          resourcesAvailable: 0,
          resourcesAssigned: 0,
          assignmentsActive: 0,
          assignmentsCompleted: 0,
          preservedConflictsPending: 0,
          alertsPublished: 0
        }
      );

      return AnalyticsOverviewResponseSchema.parse({
        generatedAt: new Date().toISOString(),
        includeSimulated: input.includeSimulated && input.simulationReadAuthorized,
        simulationReadAuthorized: input.simulationReadAuthorized,
        totals,
        regions
      });
    },

    async queryAuditLogs(input): Promise<AuditLogItem[]> {
      let query = db
        .selectFrom('audit_logs')
        .selectAll()
        .orderBy('id', 'desc')
        .limit(input.limit);

      if (!input.allowGlobal) {
        if (input.allowedRegionIds.length === 0) return [];
        query = query.where('region_id', 'in', [...input.allowedRegionIds]);
      }
      if (input.regionId) {
        query = query.where('region_id', '=', input.regionId);
      }
      if (input.actionCode) {
        query = query.where('action_code', '=', input.actionCode);
      }

      const rows = await query.execute();
      return rows.map((r) =>
        AuditLogItemSchema.parse({
          id: Number(r.id),
          eventId: r.event_id,
          aggregateType: r.aggregate_type,
          aggregateId: r.aggregate_id,
          actorType: r.actor_type,
          actorUserId: r.actor_user_id,
          actorTokenId: r.actor_token_id,
          actorRole: r.actor_role,
          regionId: r.region_id,
          actionCode: r.action_code,
          metadata: r.metadata_json,
          correlationId: r.correlation_id,
          occurredAt: new Date(r.occurred_at).toISOString(),
          recordedAt: new Date(r.recorded_at).toISOString()
        })
      );
    },

    async listDlqJobs(input): Promise<DlqJobSummary[]> {
      let query = db
        .selectFrom('background_jobs')
        .selectAll()
        .orderBy('updated_at', 'desc')
        .limit(input.limit);

      if (input.status) {
        query = query.where('status', '=', input.status as DlqJobSummary['status']);
      } else {
        query = query.where('status', 'in', ['DEAD_LETTER', 'FAILED']);
      }

      const rows = await query.execute();
      return rows.map((r) =>
        DlqJobSummarySchema.parse({
          id: r.id,
          jobType: r.job_type,
          dedupKey: r.dedup_key,
          status: r.status,
          attempts: r.attempts,
          maxAttempts: r.max_attempts,
          runAfter: new Date(r.run_after).toISOString(),
          lastErrorRedacted: redactOperationalErrorMessage(r.last_error),
          createdAt: new Date(r.created_at).toISOString(),
          updatedAt: new Date(r.updated_at).toISOString()
        })
      );
    },

    async getSystemConfig(): Promise<SystemConfigResponse> {
      const [shelterStaleHours, piiRetentionDays, guestTokenTtlDays, maintenanceBanner] =
        await Promise.all([
          readConfigValue<number>('SHELTER_STALE_HOURS', 6),
          readConfigValue<number>('PII_RETENTION_DAYS', 90),
          readConfigValue<number>('GUEST_TOKEN_TTL_DAYS', 90),
          readConfigValue<string | null>('MAINTENANCE_BANNER', null)
        ]);
      return SystemConfigResponseSchema.parse({
        aiEnabled: false,
        smsEnabled: false,
        externalAlertAutoPublish: false,
        shelterStaleHours,
        piiRetentionDays,
        guestTokenTtlDays,
        maintenanceBanner,
        updatedAt: new Date().toISOString()
      });
    },

    async updateSystemConfig(input): Promise<SystemConfigResponse> {
      const updates: Array<{
        key: string;
        value: unknown;
        valueType: 'INTEGER' | 'STRING' | 'JSON';
      }> = [];
      if (input.patch.shelterStaleHours !== undefined) {
        updates.push({
          key: 'SHELTER_STALE_HOURS',
          value: { value: input.patch.shelterStaleHours },
          valueType: 'INTEGER'
        });
      }
      if (input.patch.piiRetentionDays !== undefined) {
        updates.push({
          key: 'PII_RETENTION_DAYS',
          value: { value: input.patch.piiRetentionDays },
          valueType: 'INTEGER'
        });
      }
      if (input.patch.guestTokenTtlDays !== undefined) {
        updates.push({
          key: 'GUEST_TOKEN_TTL_DAYS',
          value: { value: input.patch.guestTokenTtlDays },
          valueType: 'INTEGER'
        });
      }
      if (input.patch.maintenanceBanner !== undefined) {
        updates.push({
          key: 'MAINTENANCE_BANNER',
          value: { value: input.patch.maintenanceBanner },
          valueType: 'STRING'
        });
      }

      for (const u of updates) {
        await sql`
          INSERT INTO system_configurations (config_key, config_value_json, value_type, is_sensitive, updated_by, updated_at)
          VALUES (${u.key}, ${JSON.stringify(u.value)}::jsonb, ${u.valueType}::system_config_value_type, FALSE, ${input.actorUserId}::uuid, now())
          ON CONFLICT (config_key) DO UPDATE
          SET config_value_json = EXCLUDED.config_value_json,
              updated_by = EXCLUDED.updated_by,
              updated_at = now()
        `.execute(db);
      }

      await recordTransactionalAuditEvent(auditRepo, {
        aggregateType: 'system_configuration',
        aggregateId: crypto.randomUUID(),
        actorType: 'STAFF_USER',
        actorUserId: input.actorUserId,
        actorRole: input.actorRole,
        actionCode: 'ADMIN_CONFIG_UPDATED',
        metadata: { updatedKeys: updates.map((u) => u.key) },
        correlationId: input.correlationId
      });

      return this.getSystemConfig();
    },

    async executeSimulatedPurge(input): Promise<SimulationPurgeResponse> {
      if (input.dryRun) {
        const counts: Record<string, number> = {};
        let total = 0;
        for (const tbl of SIMULATED_DRYRUN_TABLES) {
          const hasRegion = tbl !== 'synchronization_records';
          const q =
            hasRegion && input.regionId
              ? await sql<{ c: number }>`SELECT COUNT(*)::int AS c FROM ${sql.table(tbl)} WHERE is_simulated = TRUE AND region_id = ${input.regionId}::uuid`.execute(
                  db
                )
              : await sql<{ c: number }>`SELECT COUNT(*)::int AS c FROM ${sql.table(tbl)} WHERE is_simulated = TRUE`.execute(
                  db
                );
          const countVal = Number(q.rows[0]?.c ?? 0);
          counts[tbl] = countVal;
          total += countVal;
        }
        return SimulationPurgeResponseSchema.parse({
          dryRun: true,
          regionId: input.regionId,
          deletedCountsByTable: counts,
          totalSimulatedRowsAffected: total,
          realOperationalRowsAffected: 0,
          auditEventId: null
        });
      }

      const res = await sql<{
        res: {
          deletedCountsByTable: Record<string, number>;
          totalSimulatedRowsDeleted: number;
          realOperationalRowsAffected: 0;
        };
      }>`SELECT orbitra_purge_simulated_data(${input.regionId}::uuid) AS res`.execute(db);

      const purgeResult = res.rows[0]?.res ?? {
        deletedCountsByTable: {},
        totalSimulatedRowsDeleted: 0,
        realOperationalRowsAffected: 0 as const
      };

      const auditRec = await recordTransactionalAuditEvent(auditRepo, {
        aggregateType: 'simulation_purge',
        aggregateId: input.regionId ?? '00000000-0000-4000-8000-000000000001',
        actorType: 'STAFF_USER',
        actorUserId: input.actorUserId,
        actorRole: input.actorRole,
        regionId: input.regionId,
        actionCode: 'SIMULATED_DATA_PURGED',
        metadata: {
          totalSimulatedRowsDeleted: purgeResult.totalSimulatedRowsDeleted,
          realOperationalRowsAffected: 0
        },
        correlationId: input.correlationId
      });

      return SimulationPurgeResponseSchema.parse({
        dryRun: false,
        regionId: input.regionId,
        deletedCountsByTable: purgeResult.deletedCountsByTable,
        totalSimulatedRowsAffected: purgeResult.totalSimulatedRowsDeleted,
        realOperationalRowsAffected: 0,
        auditEventId: auditRec.eventId
      });
    }
  };
}
