import type {
  EmergencyContactItem,
  PreparednessGuideCreateRequest,
  PreparednessGuideItem,
  PublicAudioClipItem,
  ShelterCreateRequest,
  ShelterStatusPatchRequest,
  ShelterSummary,
  SupportedLocale
} from '@orbitra/shared';
import { computeShelterIsStale } from '@orbitra/shared';
import { sql, type Kysely } from 'kysely';
import type { Phase2Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { createKyselyAuditOutboxRepo, recordTransactionalAuditEvent } from '../audit/index.js';

export interface PreparednessRepository {
  listReviewedGuides(lang?: SupportedLocale): Promise<PreparednessGuideItem[]>;
  createReviewedGuide(input: {
    data: PreparednessGuideCreateRequest;
    actorUserId: string;
    actorRole: string;
    regionId: string | null;
    correlationId: string;
  }): Promise<PreparednessGuideItem>;
  listActiveContacts(regionId?: string): Promise<EmergencyContactItem[]>;
  listPublicAudioClips(lang?: SupportedLocale): Promise<PublicAudioClipItem[]>;
  listShelters(input: {
    regionId: string;
    cursor?: string;
    limit: number;
    staleHours?: number;
  }): Promise<{ items: ShelterSummary[]; nextCursor: string | null; hasMore: boolean }>;
  getShelterRegionId(shelterId: string): Promise<string | null>;
  createShelter(input: {
    data: ShelterCreateRequest;
    actorUserId: string;
    actorRole: string;
    correlationId: string;
  }): Promise<ShelterSummary>;
  patchShelterStatus(input: {
    shelterId: string;
    data: ShelterStatusPatchRequest;
    actorUserId: string;
    actorRole: string;
    correlationId: string;
  }): Promise<ShelterSummary | null>;
}

export function createKyselyPreparednessRepo(db: Kysely<Phase2Database>): PreparednessRepository {
  return {
    async listReviewedGuides() {
      const guides = await db
        .selectFrom('preparedness_guides')
        .select([
          'id',
          'slug',
          'hazard_type',
          'title_translations',
          'body_translations',
          'content_version',
          'is_reviewed'
        ])
        .where('is_reviewed', '=', true)
        .orderBy('published_at', 'desc')
        .execute();

      if (guides.length === 0) return [];
      const guideIds = guides.map((g) => g.id);

      const checklists = await db
        .selectFrom('emergency_checklists')
        .select(['id', 'guide_id', 'sort_order', 'item_translations', 'is_critical'])
        .where('guide_id', 'in', guideIds)
        .orderBy('sort_order', 'asc')
        .execute();

      const itemsByGuide = new Map<string, PreparednessGuideItem['checklistItems']>();
      for (const item of checklists) {
        const list = itemsByGuide.get(item.guide_id) ?? [];
        list.push({
          id: item.id,
          sortOrder: item.sort_order,
          itemTranslations: item.item_translations,
          isCritical: item.is_critical
        });
        itemsByGuide.set(item.guide_id, list);
      }

      return guides.map((g) => ({
        id: g.id,
        slug: g.slug,
        hazardType: g.hazard_type,
        titleTranslations: g.title_translations,
        bodyTranslations: g.body_translations,
        contentVersion: g.content_version,
        isReviewed: true as const,
        checklistItems: itemsByGuide.get(g.id) ?? []
      }));
    },

    async createReviewedGuide({ data, actorUserId, actorRole, regionId, correlationId }) {
      return db.transaction().execute(async (trx) => {
        const existing = await trx
          .selectFrom('preparedness_guides')
          .select('id')
          .where('slug', '=', data.slug)
          .executeTakeFirst();
        if (existing) {
          throw AppError.conflict(`Preparedness guide slug "${data.slug}" already exists.`);
        }

        const now = new Date();
        const guide = await trx
          .insertInto('preparedness_guides')
          .values({
            slug: data.slug,
            hazard_type: data.hazardType,
            title_translations: data.titleTranslations,
            body_translations: data.bodyTranslations,
            content_version: 1,
            is_reviewed: true,
            reviewed_by: actorUserId,
            published_at: now
          })
          .returning([
            'id',
            'slug',
            'hazard_type',
            'title_translations',
            'body_translations',
            'content_version'
          ])
          .executeTakeFirstOrThrow();

        const sortedChecklist = [...data.checklistItems].sort((a, b) => a.sortOrder - b.sortOrder);
        const createdItems: PreparednessGuideItem['checklistItems'] = [];
        for (const item of sortedChecklist) {
          const insertedItem = await trx
            .insertInto('emergency_checklists')
            .values({
              guide_id: guide.id,
              sort_order: item.sortOrder,
              item_translations: item.itemTranslations,
              is_critical: item.isCritical
            })
            .returning(['id', 'sort_order', 'item_translations', 'is_critical'])
            .executeTakeFirstOrThrow();
          createdItems.push({
            id: insertedItem.id,
            sortOrder: insertedItem.sort_order,
            itemTranslations: insertedItem.item_translations,
            isCritical: insertedItem.is_critical
          });
        }

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'preparedness_guide',
          aggregateId: guide.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId,
          actionCode: 'PREPAREDNESS_GUIDE_CREATED',
          metadata: { slug: guide.slug, hazardType: guide.hazard_type },
          correlationId
        });

        return {
          id: guide.id,
          slug: guide.slug,
          hazardType: guide.hazard_type,
          titleTranslations: guide.title_translations,
          bodyTranslations: guide.body_translations,
          contentVersion: guide.content_version,
          isReviewed: true,
          checklistItems: createdItems
        };
      });
    },

    async listActiveContacts(regionId) {
      let query = db
        .selectFrom('emergency_contacts')
        .select([
          'id',
          'region_id',
          'district_id',
          'service_name_translations',
          'phone_number',
          'is_toll_free'
        ])
        .where('is_active', '=', true);

      if (regionId) {
        query = query.where((eb) =>
          eb.or([eb('region_id', 'is', null), eb('region_id', '=', regionId)])
        );
      }

      const rows = await query.orderBy('display_order', 'asc').execute();
      return rows.map((r) => ({
        id: r.id,
        regionId: r.region_id,
        districtId: r.district_id,
        serviceNameTranslations: r.service_name_translations,
        phoneNumber: r.phone_number,
        isTollFree: r.is_toll_free
      }));
    },

    async listPublicAudioClips(lang) {
      // Phase 5 Batch 04: Query real `audio_clips` strictly enforcing reviewed + non-simulated + published alerts (OA-05, DEC-07)
      const now = new Date();
      let query = db
        .selectFrom('audio_clips as ac')
        .leftJoin('preparedness_guides as pg', 'pg.id', 'ac.preparedness_guide_id')
        .leftJoin('alerts as a', 'a.id', 'ac.alert_id')
        .select([
          'ac.id',
          'ac.target_type',
          'ac.preparedness_guide_id',
          'ac.alert_id',
          'ac.is_simulated',
          'ac.language_code',
          'ac.clip_url',
          'ac.mime_type',
          'ac.duration_seconds',
          'ac.byte_size',
          'ac.is_reviewed',
          'ac.content_version'
        ])
        .where('ac.is_reviewed', '=', true)
        .where('ac.is_simulated', '=', false)
        .where((eb) =>
          eb.or([
            eb.and([
              eb('ac.target_type', '=', 'PREPAREDNESS_GUIDE'),
              eb('pg.is_reviewed', '=', true)
            ]),
            eb.and([
              eb('ac.target_type', '=', 'ALERT'),
              eb('a.status', '=', 'PUBLISHED'),
              eb('a.is_simulated', '=', false),
              eb.or([eb('a.expires_at', 'is', null), eb('a.expires_at', '>', now)])
            ])
          ])
        );

      if (lang) {
        query = query.where('ac.language_code', '=', lang);
      }

      const rows = await query.orderBy('ac.created_at', 'desc').limit(50).execute();
      return rows.map((r) => ({
        id: r.id,
        targetType: r.target_type,
        preparednessGuideId: r.preparedness_guide_id,
        alertId: r.alert_id,
        isSimulated: false as const,
        languageCode: r.language_code as SupportedLocale,
        clipUrl: r.clip_url,
        mimeType: r.mime_type,
        durationSeconds: r.duration_seconds,
        byteSize: r.byte_size,
        isReviewed: true as const,
        contentVersion: r.content_version
      }));
    },

    async listShelters({ regionId, cursor, limit, staleHours }) {
      const fetchLimit = Math.min(Math.max(limit, 1), 100);
      const rows = await sql<{
        id: string;
        region_id: string;
        district_id: string;
        locality_id: string | null;
        name_translations: Record<string, string>;
        address_text: string;
        lat: number;
        lng: number;
        operational_status: ShelterSummary['operationalStatus'];
        capacity_total: number | null;
        capacity_occupied: number | null;
        last_verified_at: Date | null;
      }>`
        SELECT
          id,
          region_id,
          district_id,
          locality_id,
          name_translations,
          address_text,
          ST_Y(location_point::geometry) AS lat,
          ST_X(location_point::geometry) AS lng,
          operational_status,
          capacity_total,
          capacity_occupied,
          last_verified_at
        FROM shelters
        WHERE region_id = ${regionId}
          ${cursor ? sql`AND id > ${cursor}` : sql``}
        ORDER BY id ASC
        LIMIT ${fetchLimit + 1}
      `.execute(db);

      const hasMore = rows.rows.length > fetchLimit;
      const sliced = hasMore ? rows.rows.slice(0, fetchLimit) : rows.rows;
      const items: ShelterSummary[] = sliced.map((s) => {
        const lastVerifiedIso = s.last_verified_at ? s.last_verified_at.toISOString() : null;
        return {
          id: s.id,
          regionId: s.region_id,
          districtId: s.district_id,
          localityId: s.locality_id,
          nameTranslations: s.name_translations,
          addressText: s.address_text,
          location: { lat: s.lat, lng: s.lng },
          operationalStatus: s.operational_status,
          capacityTotal: s.capacity_total,
          capacityOccupied: s.capacity_occupied,
          lastVerifiedAt: lastVerifiedIso,
          isStale:
            s.operational_status === 'UNVERIFIED' ||
            computeShelterIsStale(lastVerifiedIso, staleHours)
        };
      });

      const nextCursor = hasMore ? (items.at(-1)?.id ?? null) : null;
      return { items, nextCursor, hasMore };
    },

    async getShelterRegionId(shelterId) {
      const row = await db
        .selectFrom('shelters')
        .select('region_id')
        .where('id', '=', shelterId)
        .executeTakeFirst();
      return row?.region_id ?? null;
    },

    async createShelter({ data, actorUserId, actorRole, correlationId }) {
      return db.transaction().execute(async (trx) => {
        const districtRow = await trx
          .selectFrom('districts')
          .select(['id'])
          .where('id', '=', data.districtId)
          .where('region_id', '=', data.regionId)
          .executeTakeFirst();
        if (!districtRow) {
          throw AppError.badRequest('districtId does not belong to the specified regionId.');
        }
        if (data.localityId) {
          const locRow = await trx
            .selectFrom('localities')
            .select(['id'])
            .where('id', '=', data.localityId)
            .where('district_id', '=', data.districtId)
            .where('region_id', '=', data.regionId)
            .executeTakeFirst();
          if (!locRow) {
            throw AppError.badRequest('localityId does not belong to the specified districtId/regionId.');
          }
        }

        const verifiedAt = data.operationalStatus === 'UNVERIFIED' ? null : new Date();
        const verifiedBy = data.operationalStatus === 'UNVERIFIED' ? null : actorUserId;

        const inserted = await sql<{
          id: string;
          region_id: string;
          district_id: string;
          locality_id: string | null;
          name_translations: Record<string, string>;
          address_text: string;
          lat: number;
          lng: number;
          operational_status: ShelterSummary['operationalStatus'];
          capacity_total: number | null;
          capacity_occupied: number | null;
          last_verified_at: Date | null;
        }>`
          INSERT INTO shelters (
            region_id, district_id, locality_id, name_translations, address_text,
            location_point, operational_status, capacity_total, last_verified_at, verified_by_user_id
          )
          VALUES (
            ${data.regionId},
            ${data.districtId},
            ${data.localityId ?? null},
            ${JSON.stringify(data.nameTranslations)}::jsonb,
            ${data.addressText},
            ST_SetSRID(ST_Point(${data.location.lng}, ${data.location.lat}), 4326),
            ${data.operationalStatus}::shelter_operational_status,
            ${data.capacityTotal ?? null},
            ${verifiedAt},
            ${verifiedBy}
          )
          RETURNING
            id, region_id, district_id, locality_id, name_translations, address_text,
            ST_Y(location_point::geometry) AS lat,
            ST_X(location_point::geometry) AS lng,
            operational_status, capacity_total, capacity_occupied, last_verified_at
        `.execute(trx);

        const row = inserted.rows[0]!;
        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'shelter',
          aggregateId: row.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: row.region_id,
          actionCode: 'SHELTER_CREATED',
          metadata: { operationalStatus: row.operational_status },
          correlationId
        });

        const lastVerifiedIso = row.last_verified_at ? row.last_verified_at.toISOString() : null;
        return {
          id: row.id,
          regionId: row.region_id,
          districtId: row.district_id,
          localityId: row.locality_id,
          nameTranslations: row.name_translations,
          addressText: row.address_text,
          location: { lat: row.lat, lng: row.lng },
          operationalStatus: row.operational_status,
          capacityTotal: row.capacity_total,
          capacityOccupied: row.capacity_occupied,
          lastVerifiedAt: lastVerifiedIso,
          isStale:
            row.operational_status === 'UNVERIFIED' || computeShelterIsStale(lastVerifiedIso)
        };
      });
    },

    async patchShelterStatus({ shelterId, data, actorUserId, actorRole, correlationId }) {
      return db.transaction().execute(async (trx) => {
        const existing = await trx
          .selectFrom('shelters')
          .select(['id', 'region_id', 'capacity_total', 'capacity_occupied'])
          .where('id', '=', shelterId)
          .forUpdate()
          .executeTakeFirst();
        if (!existing) return null;

        const nextTotal =
          data.capacityTotal !== undefined ? data.capacityTotal : existing.capacity_total;
        const nextOccupied =
          data.capacityOccupied !== undefined ? data.capacityOccupied : existing.capacity_occupied;
        if (nextOccupied !== null && (nextTotal === null || nextOccupied > nextTotal)) {
          throw AppError.unprocessable('capacityOccupied cannot exceed capacityTotal.');
        }

        const now = new Date();
        const updatedRes = await sql<{
          id: string;
          region_id: string;
          district_id: string;
          locality_id: string | null;
          name_translations: Record<string, string>;
          address_text: string;
          lat: number;
          lng: number;
          operational_status: ShelterSummary['operationalStatus'];
          capacity_total: number | null;
          capacity_occupied: number | null;
          last_verified_at: Date | null;
        }>`
          UPDATE shelters
          SET operational_status = ${data.operationalStatus}::shelter_operational_status,
              capacity_total = ${nextTotal},
              capacity_occupied = ${nextOccupied},
              last_verified_at = ${now},
              verified_by_user_id = ${actorUserId},
              updated_at = ${now}
          WHERE id = ${shelterId}
          RETURNING
            id, region_id, district_id, locality_id, name_translations, address_text,
            ST_Y(location_point::geometry) AS lat,
            ST_X(location_point::geometry) AS lng,
            operational_status, capacity_total, capacity_occupied, last_verified_at
        `.execute(trx);

        const row = updatedRes.rows[0]!;
        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'shelter',
          aggregateId: row.id,
          actorType: 'STAFF_USER',
          actorUserId,
          actorRole,
          regionId: row.region_id,
          actionCode: 'SHELTER_STATUS_UPDATED',
          metadata: {
            operationalStatus: row.operational_status,
            capacityTotal: row.capacity_total,
            capacityOccupied: row.capacity_occupied
          },
          correlationId
        });

        const lastVerifiedIso = row.last_verified_at ? row.last_verified_at.toISOString() : null;
        return {
          id: row.id,
          regionId: row.region_id,
          districtId: row.district_id,
          localityId: row.locality_id,
          nameTranslations: row.name_translations,
          addressText: row.address_text,
          location: { lat: row.lat, lng: row.lng },
          operationalStatus: row.operational_status,
          capacityTotal: row.capacity_total,
          capacityOccupied: row.capacity_occupied,
          lastVerifiedAt: lastVerifiedIso,
          isStale: computeShelterIsStale(lastVerifiedIso)
        };
      });
    }
  };
}
