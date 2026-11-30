import type { Kysely } from 'kysely';
import { NotificationItemSchema, type NotificationItem, type NotificationReadResponse } from '@orbitra/shared';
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
    }
  };
}
