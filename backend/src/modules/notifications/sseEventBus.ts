import { NotificationRedactedPayloadSchema, type SseEventItem } from '@orbitra/shared';

const MAX_RETAINED_EVENTS = 1000;
const RETENTION_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface StreamFilterScope {
  allowAllRegions: boolean;
  allowedRegionIds: readonly string[];
  allowSimulated: boolean;
  guestDistressRequestId?: string;
}

export function isEventAuthorizedForScope(
  event: SseEventItem,
  scope: StreamFilterScope
): boolean {
  if (scope.guestDistressRequestId) {
    return (
      event.payload.entityType === 'DISTRESS_REQUEST' &&
      event.payload.entityId === scope.guestDistressRequestId
    );
  }
  if (event.isSimulated && !scope.allowSimulated) {
    return false;
  }
  if (scope.allowAllRegions) {
    return true;
  }
  return scope.allowedRegionIds.includes(event.regionId);
}

export class SseEventBus {
  private nextSeq = 1;
  private evictedBeforeSeq = 0;
  private buffer: Array<{ seq: number; expiresMs: number; event: SseEventItem }> = [];
  private listeners = new Set<(event: SseEventItem) => void>();

  publish(input: {
    eventType: string;
    regionId: string;
    isSimulated: boolean;
    entityType: 'ALERT' | 'DISTRESS_REQUEST' | 'INCIDENT' | 'ASSIGNMENT' | 'VOLUNTEER';
    entityId: string;
    newStatus: string;
    summaryText: string;
  }): SseEventItem {
    const nowMs = Date.now();
    this.pruneExpired(nowMs);

    const payload = NotificationRedactedPayloadSchema.parse({
      entityType: input.entityType,
      entityId: input.entityId,
      newStatus: input.newStatus,
      summaryText: input.summaryText.slice(0, 300)
    });

    const item: SseEventItem = {
      eventSeq: this.nextSeq,
      eventType: input.eventType,
      regionId: input.regionId,
      isSimulated: input.isSimulated,
      payload,
      createdAt: new Date(nowMs).toISOString()
    };
    this.nextSeq += 1;

    this.buffer.push({
      seq: item.eventSeq,
      expiresMs: nowMs + RETENTION_WINDOW_MS,
      event: item
    });
    if (this.buffer.length > MAX_RETAINED_EVENTS) {
      const removed = this.buffer.shift();
      if (removed) {
        this.evictedBeforeSeq = Math.max(this.evictedBeforeSeq, removed.seq);
      }
    }

    for (const listener of this.listeners) {
      listener(item);
    }
    return item;
  }

  pollSince(sinceEventId: number, scope: StreamFilterScope): {
    events: SseEventItem[];
    latestEventSeq: number;
    resyncRequired: boolean;
  } {
    this.pruneExpired(Date.now());
    const latestEventSeq = this.nextSeq - 1;

    // Trigger resync when requested cursor is older than evicted events (TTL or capacity)
    // OR strictly newer than latestEventSeq (e.g. server restart reset counter)
    const resyncRequired =
      sinceEventId > 0 &&
      (sinceEventId > latestEventSeq || sinceEventId < this.evictedBeforeSeq);

    const events = resyncRequired
      ? []
      : this.buffer
          .filter((entry) => entry.seq > sinceEventId && isEventAuthorizedForScope(entry.event, scope))
          .map((entry) => entry.event);

    return { events, latestEventSeq, resyncRequired };
  }

  subscribe(listener: (event: SseEventItem) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private pruneExpired(nowMs: number): void {
    const kept: typeof this.buffer = [];
    for (const entry of this.buffer) {
      if (entry.expiresMs > nowMs) {
        kept.push(entry);
      } else {
        this.evictedBeforeSeq = Math.max(this.evictedBeforeSeq, entry.seq);
      }
    }
    this.buffer = kept;
  }
}
