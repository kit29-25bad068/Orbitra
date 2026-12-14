import { sql, type Kysely } from 'kysely';
import {
  NotificationDetailResponseSchema,
  NotificationItemSchema,
  PERMISSION_CODES,
  type NotificationItem,
  type NotificationReadResponse
} from '@orbitra/shared';
import type { Phase2Database } from '../../db/types.js';
import type {
  CreateNotificationInput,
  ListNotificationsFilter,
  NotificationsRepository
} from './notificationsRepoTypes.js';

export function createKyselyNotificationsRepo(db: Kysely<Phase2Database>): NotificationsRepository {
  return {
    async createNotificationWithDeliveryLog(input: CreateNotificationInput): Promise<NotificationItem> {
      return db.transaction().execute(async (trx) => {
        const inserted = await trx
          .insertInto('notifications')
          .values({
            region_id: input.regionId,
            recipient_user_id: input.recipientUserId,
            distress_request_id: input.distressRequestId,
            alert_id: input.alertId,
            channel: input.channel,
            event_type: input.eventType,
            is_simulated: input.isSimulated,
            payload_json: input.payload,
            read_at: null
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        const deliveryLog = await trx
          .insertInto('notification_delivery_logs')
          .values({
            notification_id: inserted.id,
            is_simulated: inserted.is_simulated,
            channel: input.channel,
            delivery_status: input.deliveryStatus,
            attempt_count: 1,
            provider_response_code: input.providerResponseCode ?? null,
            error_message: input.errorMessage ?? null
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        return NotificationItemSchema.parse({
          id: inserted.id,
          eventSeq: Number(inserted.event_seq),
          regionId: inserted.region_id,
          recipientUserId: inserted.recipient_user_id,
          distressRequestId: inserted.distress_request_id,
          alertId: inserted.alert_id,
          channel: inserted.channel,
          eventType: inserted.event_type,
          isSimulated: inserted.is_simulated,
          payload: inserted.payload_json,
          deliveryStatus: deliveryLog.delivery_status,
          readAt: inserted.read_at ? new Date(inserted.read_at).toISOString() : null,
          createdAt: new Date(inserted.created_at).toISOString()
        });
      });
    },

    async listNotificationsForActor(filter: ListNotificationsFilter): Promise<{
      items: NotificationItem[];
      nextCursor: string | null;
    }> {
      let query = db
        .selectFrom('notifications as n')
        .leftJoin('notification_delivery_logs as l', 'l.notification_id', 'n.id')
        .select([
          'n.id',
          'n.event_seq',
          'n.region_id',
          'n.recipient_user_id',
          'n.distress_request_id',
          'n.alert_id',
          'n.channel',
          'n.event_type',
          'n.is_simulated',
          'n.payload_json',
          'n.read_at',
          'n.created_at',
          'l.delivery_status'
        ])
        .orderBy('n.event_seq', 'desc')
        .limit(filter.limit + 1);

      if (!filter.includeSimulated) {
        query = query.where('n.is_simulated', '=', false);
      }
      if (filter.unreadOnly) {
        query = query.where('n.read_at', 'is', null);
      }
      if (!filter.allowGlobal) {
        query = query.where((eb) =>
          filter.allowedRegionIds.length > 0
            ? eb.or([
                eb('n.recipient_user_id', '=', filter.userId),
                eb('n.region_id', 'in', [...filter.allowedRegionIds])
              ])
            : eb('n.recipient_user_id', '=', filter.userId)
        );
      }

      const rows = await query.execute();
      const hasMore = rows.length > filter.limit;
      const sliced = rows.slice(0, filter.limit);
      return {
        items: sliced.map((r) =>
          NotificationItemSchema.parse({
            id: r.id,
            eventSeq: Number(r.event_seq),
            regionId: r.region_id,
            recipientUserId: r.recipient_user_id,
            distressRequestId: r.distress_request_id,
            alertId: r.alert_id,
            channel: r.channel,
            eventType: r.event_type,
            isSimulated: r.is_simulated,
            payload: r.payload_json,
            ...(r.delivery_status ? { deliveryStatus: r.delivery_status } : {}),
            readAt: r.read_at ? new Date(r.read_at).toISOString() : null,
            createdAt: new Date(r.created_at).toISOString()
          })
        ),
        nextCursor: hasMore && sliced.at(-1) ? sliced.at(-1)!.id : null
      };
    },

    async markNotificationRead(params: {
      notificationId: string;
      userId: string;
      allowedRegionIds: readonly string[];
      allowGlobal: boolean;
    }): Promise<NotificationReadResponse | null> {
      const existing = await db
        .selectFrom('notifications')
        .select(['id', 'recipient_user_id', 'region_id', 'read_at'])
        .where('id', '=', params.notificationId)
        .executeTakeFirst();

      if (!existing) return null;

      if (!params.allowGlobal) {
        const isRecipient = existing.recipient_user_id === params.userId;
        const isRegion =
          existing.region_id !== null && params.allowedRegionIds.includes(existing.region_id);
        if (!isRecipient && !isRegion) {
          return null;
        }
      }

      const now = existing.read_at ? new Date(existing.read_at) : new Date();
      if (!existing.read_at) {
        await db
          .updateTable('notifications')
          .set({ read_at: now })
          .where('id', '=', params.notificationId)
          .execute();
      }
      return {
        id: existing.id,
        readAt: now.toISOString()
      };
    },

    async getNotificationDetailForActor(params: {
      notificationId: string;
      userId: string;
      role: string;
      permissions: readonly string[];
      allowedRegionIds: readonly string[];
      allowGlobal: boolean;
      volunteerVerificationStatus: string | null;
      includeSimulated: boolean;
    }) {
      const row = await db
        .selectFrom('notifications as n')
        .leftJoin('notification_delivery_logs as l', 'l.notification_id', 'n.id')
        .select([
          'n.id',
          'n.event_seq',
          'n.region_id',
          'n.recipient_user_id',
          'n.distress_request_id',
          'n.alert_id',
          'n.channel',
          'n.event_type',
          'n.is_simulated',
          'n.payload_json',
          'n.read_at',
          'n.created_at',
          'l.delivery_status'
        ])
        .where('n.id', '=', params.notificationId)
        .executeTakeFirst();

      if (!row) {
        return { status: 'NOT_FOUND' as const };
      }

      if (!params.allowGlobal) {
        const isRecipient = row.recipient_user_id === params.userId;
        const isRegion =
          row.region_id !== null && params.allowedRegionIds.includes(row.region_id);
        if (!isRecipient && !isRegion) {
          return { status: 'NOT_FOUND' as const };
        }
      }

      if (row.is_simulated) {
        if (
          !params.includeSimulated ||
          !params.permissions.includes(PERMISSION_CODES.SIMULATION_READ)
        ) {
          return { status: 'NOT_FOUND' as const };
        }
      }

      const notification = NotificationItemSchema.parse({
        id: row.id,
        eventSeq: Number(row.event_seq),
        regionId: row.region_id,
        recipientUserId: row.recipient_user_id,
        distressRequestId: row.distress_request_id,
        alertId: row.alert_id,
        channel: row.channel,
        eventType: row.event_type,
        isSimulated: row.is_simulated,
        payload: row.payload_json,
        ...(row.delivery_status ? { deliveryStatus: row.delivery_status } : {}),
        readAt: row.read_at ? new Date(row.read_at).toISOString() : null,
        createdAt: new Date(row.created_at).toISOString()
      });

      let distressSummary = null;
      if (row.distress_request_id) {
        const dr = await db
          .selectFrom('distress_requests as dr')
          .leftJoin('districts as d', 'd.id', 'dr.district_id')
          .leftJoin('localities as loc', 'loc.id', 'dr.locality_id')
          .select([
            'dr.id',
            'dr.region_id',
            'dr.reference_code',
            'dr.category_code',
            'dr.effective_urgency_level',
            'dr.status',
            'dr.effective_affected_count',
            'dr.has_medical_need',
            'dr.has_infant',
            'dr.has_elderly',
            'dr.has_mobility_need',
            'dr.location_source',
            'dr.created_at',
            'dr.anonymized_at',
            'dr.contact_name',
            'dr.contact_phone',
            'dr.address_text',
            'dr.landmark_text',
            'dr.notes',
            'd.name_en as district_name',
            'loc.name_en as locality_name',
            sql<number | null>`CASE WHEN dr.location_point IS NOT NULL THEN ST_X(dr.location_point) ELSE NULL END`.as(
              'lng'
            ),
            sql<number | null>`CASE WHEN dr.location_point IS NOT NULL THEN ST_Y(dr.location_point) ELSE NULL END`.as(
              'lat'
            )
          ])
          .where('dr.id', '=', row.distress_request_id)
          .where('dr.is_simulated', '=', row.is_simulated)
          .executeTakeFirst();

        if (dr) {
          let piiAccessGranted = false;
          if (
            params.role === 'COORDINATOR' &&
            params.permissions.includes(PERMISSION_CODES.DISTRESS_READ_REGION) &&
            params.allowedRegionIds.includes(dr.region_id)
          ) {
            piiAccessGranted = true;
          } else if (
            params.role === 'FIELD_RESPONDER' ||
            (params.role === 'VOLUNTEER' && params.volunteerVerificationStatus === 'VERIFIED')
          ) {
            const activeAssignment = await db
              .selectFrom('assignment_members as am')
              .innerJoin('assignments as a', 'a.id', 'am.assignment_id')
              .innerJoin('incident_requests as ir', 'ir.incident_id', 'a.incident_id')
              .select(['a.id'])
              .where('am.user_id', '=', params.userId)
              .where('am.is_active', '=', true)
              .where('am.revoked_at', 'is', null)
              .where('a.status', 'in', ['ASSIGNED', 'ACCEPTED', 'IN_PROGRESS'])
              .where('ir.distress_request_id', '=', dr.id)
              .where('ir.link_status', '=', 'ACTIVE')
              .limit(1)
              .executeTakeFirst();
            piiAccessGranted = Boolean(activeAssignment);
          }

          const anonymized = dr.anonymized_at !== null;
          let piiRestrictionReason: string | null = null;
          if (!piiAccessGranted) {
            piiRestrictionReason =
              'Caller name, contact phone, exact street address, GPS coordinates, and situation notes are restricted to Regional Coordinators and VERIFIED responders actively assigned to this incident.';
          } else if (anonymized) {
            piiRestrictionReason =
              'Caller contact and street details were anonymized per data retention policy.';
          }

          const canShowPii = piiAccessGranted && !anonymized;
          distressSummary = {
            id: dr.id,
            referenceCode: dr.reference_code,
            categoryCode: dr.category_code,
            urgencyLevel: dr.effective_urgency_level,
            status: dr.status,
            affectedCount: dr.effective_affected_count,
            hasMedicalNeed: dr.has_medical_need,
            hasInfant: dr.has_infant,
            hasElderly: dr.has_elderly,
            hasMobilityNeed: dr.has_mobility_need,
            locationSource: dr.location_source,
            districtName: dr.district_name ?? null,
            localityName: dr.locality_name ?? null,
            submittedAt: new Date(dr.created_at).toISOString(),
            anonymized,
            piiAccessGranted,
            piiRestrictionReason,
            contactName: canShowPii ? dr.contact_name : null,
            contactPhone: canShowPii ? dr.contact_phone : null,
            addressText: canShowPii ? dr.address_text : null,
            landmarkText: canShowPii ? dr.landmark_text : null,
            notes: canShowPii ? dr.notes : null,
            location:
              canShowPii && dr.lat !== null && dr.lng !== null
                ? { lat: Number(dr.lat), lng: Number(dr.lng) }
                : null
          };
        }
      }

      let alertSummary = null;
      if (row.alert_id) {
        const alertRow = await db
          .selectFrom('alerts')
          .select([
            'id',
            'hazard_category',
            'severity',
            'status',
            'official_title',
            'official_body',
            'issued_at'
          ])
          .where('id', '=', row.alert_id)
          .where('is_simulated', '=', row.is_simulated)
          .executeTakeFirst();
        if (alertRow) {
          alertSummary = {
            id: alertRow.id,
            hazardCategory: alertRow.hazard_category,
            severity: alertRow.severity,
            status: alertRow.status,
            officialTitle: alertRow.official_title,
            officialBody: alertRow.official_body,
            issuedAt: alertRow.issued_at ? new Date(alertRow.issued_at).toISOString() : null
          };
        }
      }

      return {
        status: 'OK' as const,
        detail: NotificationDetailResponseSchema.parse({
          notification,
          distressSummary,
          alertSummary
        })
      };
    }
  };
}
