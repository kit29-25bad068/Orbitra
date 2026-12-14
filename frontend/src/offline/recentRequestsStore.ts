export interface RecentDistressReceiptSummary {
  requestId: string;
  referenceCode: string;
  status: string;
  categoryCode: string;
  urgencyLevel: string;
  districtName: string;
  localityName?: string | null;
  affectedCount: number;
  serverReceivedAt: string;
}

const STORAGE_KEY = 'orbitra_citizen_recent_requests_v1';
const MAX_STORED_RECEIPTS = 15;

/**
 * Persists strictly non-secret distress receipt metadata for Citizen browser continuity.
 * Raw one-time trackingSecret values are NEVER stored here (DEC-04 / OA-01).
 */
export function listRecentDistressReceipts(): RecentDistressReceiptSummary[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentDistressReceiptSummary =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as RecentDistressReceiptSummary).referenceCode === 'string' &&
        typeof (item as RecentDistressReceiptSummary).requestId === 'string'
    );
  } catch {
    return [];
  }
}

export function saveRecentDistressReceipt(summary: RecentDistressReceiptSummary): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const current = listRecentDistressReceipts().filter(
      (item) => item.referenceCode !== summary.referenceCode && item.requestId !== summary.requestId
    );
    const next = [summary, ...current].slice(0, MAX_STORED_RECEIPTS);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearRecentDistressReceipts(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
