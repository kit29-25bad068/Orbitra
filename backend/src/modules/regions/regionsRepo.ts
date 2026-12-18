import type {
  DistrictSummary,
  LocalitySummary,
  RegionCreateRequest,
  RegionPatchRequest,
  RegionSummary
} from '@orbitra/shared';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { STANDARD_ERROR_CODES } from '@orbitra/shared';
import type { Phase2Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { createKyselyAuditOutboxRepo, recordTransactionalAuditEvent } from '../audit/index.js';

export interface SpatialContainmentMatch {
  regionId: string;
  districtId: string;
}

export interface RegionsRepository {
  listActiveRegions(): Promise<RegionSummary[]>;
  getRegionById(regionId: string): Promise<RegionSummary | null>;
  listDistrictsByRegion(regionId: string): Promise<DistrictSummary[] | null>;
  listLocalitiesByDistrict(regionId: string, districtId: string): Promise<LocalitySummary[] | null>;
  createRegion(input: {
    data: RegionCreateRequest;
    actorUserId: string;
    actorRole: string;
    correlationId: string;
  }): Promise<RegionSummary>;
  patchRegion(input: {
    regionId: string;
    data: RegionPatchRequest;
    actorUserId: string;
    actorRole: string;
    correlationId: string;
  }): Promise<RegionSummary | null>;
  findContainingJurisdiction(
    lat: number,
    lng: number,
    opts?: { allowUnlicensedDemo?: boolean }
  ): Promise<SpatialContainmentMatch | null>;
}

export function createKyselyRegionsRepo(db: Kysely<Phase2Database>): RegionsRepository {
  return {
    async listActiveRegions() {
      const rows = await db
        .selectFrom('regions')
        .select(['id', 'code', 'name_en', 'name_translations', 'is_active'])
        .where('is_active', '=', true)
        .orderBy('name_en', 'asc')
        .execute();

      return rows.map((r) => ({
        id: r.id,
        code: r.code,
        nameEn: r.name_en,
        nameTranslations: r.name_translations,
        isActive: r.is_active
      }));
    },

    async getRegionById(regionId) {
      const r = await db
        .selectFrom('regions')
        .select(['id', 'code', 'name_en', 'name_translations', 'is_active'])
        .where('id', '=', regionId)
        .executeTakeFirst();

      if (!r) return null;
      return {
        id: r.id,
        code: r.code,
        nameEn: r.name_en,
        nameTranslations: r.name_translations,
        isActive: r.is_active
      };
    },

    async listDistrictsByRegion(regionId) {
      const regionExists = await db
        .selectFrom('regions')
        .select('id')
        .where('id', '=', regionId)
        .executeTakeFirst();
      if (!regionExists) return null;

      const rows = await db
        .selectFrom('districts')
        .select(['id', 'region_id', 'code', 'name_en', 'is_active'])
        .where('region_id', '=', regionId)
        .where('is_active', '=', true)
        .orderBy('name_en', 'asc')
        .execute();

      return rows.map((d) => ({
        id: d.id,
        regionId: d.region_id,
        code: d.code,
        nameEn: d.name_en,
        isActive: d.is_active
      }));
    },

    async listLocalitiesByDistrict(regionId, districtId) {
      const districtExists = await db
        .selectFrom('districts')
        .select('id')
        .where('id', '=', districtId)
        .where('region_id', '=', regionId)
        .executeTakeFirst();
      if (!districtExists) return null;

      const rows = await db
        .selectFrom('localities')
        .select(['id', 'region_id', 'district_id', 'code', 'name_en', 'is_active'])
        .where('region_id', '=', regionId)
        .where('district_id', '=', districtId)
        .where('is_active', '=', true)
        .orderBy('name_en', 'asc')
        .execute();

      return rows.map((l) => ({
        id: l.id,
        regionId: l.region_id,
        districtId: l.district_id,
        code: l.code,
        nameEn: l.name_en,
        isActive: l.is_active
      }));
    },

    async createRegion({ data, actorUserId, actorRole, correlationId }) {
      return db.transaction().execute(async (trx) => {
        const dup = await trx
          .selectFrom('regions')
          .select('id')
          .where('code', '=', data.code)
          .executeTakeFirst();
        if (dup) {
          throw AppError.conflict(`Region code "${data.code}" already exists.`);
        }

        const inserted = await trx
          .insertInto('regions')
          .values({
            code: data.code,
            name_en: data.nameEn,
            name_translations: data.nameTranslations,
            is_active: true
          })
          .returning(['id', 'code', 'name_en', 'name_translations', 'is_active'])
          .executeTakeFirstOrThrow();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'region',
          aggregateId: inserted.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: inserted.id,
          actionCode: 'REGION_CREATED',
          metadata: { code: inserted.code },
          correlationId
        });

        return {
          id: inserted.id,
          code: inserted.code,
          nameEn: inserted.name_en,
          nameTranslations: inserted.name_translations,
          isActive: inserted.is_active
        };
      });
    },

    async patchRegion({ regionId, data, actorUserId, actorRole, correlationId }) {
      return db.transaction().execute(async (trx) => {
        const existing = await trx
          .selectFrom('regions')
          .select('id')
          .where('id', '=', regionId)
          .executeTakeFirst();
        if (!existing) return null;

        const updates: Partial<{
          name_en: string;
          name_translations: Record<string, string>;
          is_active: boolean;
          updated_at: Date;
        }> = { updated_at: new Date() };
        if (data.nameEn !== undefined) updates.name_en = data.nameEn;
        if (data.nameTranslations !== undefined) updates.name_translations = data.nameTranslations;
        if (data.isActive !== undefined) updates.is_active = data.isActive;

        const updated = await trx
          .updateTable('regions')
          .set(updates)
          .where('id', '=', regionId)
          .returning(['id', 'code', 'name_en', 'name_translations', 'is_active'])
          .executeTakeFirstOrThrow();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'region',
          aggregateId: updated.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: updated.id,
          actionCode: 'REGION_UPDATED',
          metadata: { isActive: updated.is_active },
          correlationId
        });

        return {
          id: updated.id,
          code: updated.code,
          nameEn: updated.name_en,
          nameTranslations: updated.name_translations,
          isActive: updated.is_active
        };
      });
    },

    async findContainingJurisdiction(lat, lng, opts) {
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        throw AppError.unprocessable(
          'Coordinates out of WGS84 EPSG:4326 bounds.',
          STANDARD_ERROR_CODES.VALIDATION_ERROR
        );
      }

      const allowUnlicensed = opts?.allowUnlicensedDemo === true;
      const result = allowUnlicensed
        ? await sql<{ region_id: string; district_id: string }>`
            SELECT d.region_id, d.id AS district_id
            FROM geographic_boundaries gb
            INNER JOIN districts d ON d.id = gb.district_id
            WHERE gb.entity_type = 'DISTRICT'
              AND d.is_active = TRUE
              AND ST_Contains(gb.boundary_geom, ST_SetSRID(ST_Point(${lng}, ${lat}), 4326))
            LIMIT 1
          `.execute(db)
        : await sql<{ region_id: string; district_id: string }>`
            SELECT d.region_id, d.id AS district_id
            FROM geographic_boundaries gb
            INNER JOIN districts d ON d.id = gb.district_id
            WHERE gb.entity_type = 'DISTRICT'
              AND d.is_active = TRUE
              AND gb.license_type IN ('ODBL', 'CC-BY-4.0', 'GODL-INDIA', 'PUBLIC_DOMAIN')
              AND gb.license_type <> 'PENDING_LICENSING_DO_NOT_USE_PROD'
              AND gb.source_name <> 'ORBITRA_SYNTHETIC_BBOX_DEV_ONLY'
              AND ST_Contains(gb.boundary_geom, ST_SetSRID(ST_Point(${lng}, ${lat}), 4326))
            LIMIT 1
          `.execute(db);

      const row = result.rows[0];
      return row ? { regionId: row.region_id, districtId: row.district_id } : null;
    }
  };
}
