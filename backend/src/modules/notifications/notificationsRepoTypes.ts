import type {
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationItem,
  NotificationReadResponse
} from '@orbitra/shared';

export interface CreateNotificationInput {
  regionId: string | null;
  recipientUserId: string | null;
  distressRequestId: string | null;
  alertId: string | null;
  channel: NotificationChannel;
  eventType: string;
  isSimulated: boolean;
  payload: Record<string, unknown>;
  deliveryStatus: NotificationDeliveryStatus;
  providerResponseCode?: string | null;
  errorMessage?: string | null;
}

export interface ListNotificationsFilter {
  userId: string;
  allowedRegionIds: readonly string[];
  allowGlobal: boolean;
  includeSimulated: boolean;
  unreadOnly: boolean;
  limit: number;
}

export interface NotificationsRepository {
  createNotificationWithDeliveryLog(input: CreateNotificationInput): Promise<NotificationItem>;
  listNotificationsForActor(filter: ListNotificationsFilter): Promise<{
    items: NotificationItem[];
    nextCursor: string | null;
  }>;
  markNotificationRead(params: {
    notificationId: string;
    userId: string;
    allowedRegionIds: readonly string[];
    allowGlobal: boolean;
  }): Promise<NotificationReadResponse | null>;
}
