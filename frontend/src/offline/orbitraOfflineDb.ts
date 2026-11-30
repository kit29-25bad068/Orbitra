import {
  FamilyEmergencyCardSchema,
  type AssignmentSummary,
  type FamilyEmergencyCard,
  type FieldUpdateRequest,
  type PublicDistressCreateRequest
} from '@orbitra/shared';

const DB_NAME = 'orbitra_offline_v1';
const DB_VERSION = 3;
const STORE_PREPAREDNESS = 'preparedness_cache';
const STORE_FAMILY_CARD = 'family_emergency_card';
const STORE_DISTRESS_OUTBOX = 'distress_outbox';
const STORE_RESPONDER_TASKS = 'responder_active_tasks';
const STORE_RESPONDER_OUTBOX = 'responder_outbox';
const FAMILY_CARD_RECORD_KEY = 'primary_household_card';

export interface CachedSnapshotRecord<T = unknown> {
  key: string;
  data: T;
  syncedAtIso: string;
}

export interface QueuedDistressDraft {
  clientSubmissionId: string;
  payload: PublicDistressCreateRequest;
  replaySealKey: string;
  queuedAtIso: string;
  status: 'QUEUED' | 'RETRY_NEEDED';
}

export interface QueuedResponderOutboxItem {
  clientUpdateId: string;
  assignmentId: string;
  payload: FieldUpdateRequest;
  queuedAtIso: string;
  syncStatus: 'QUEUED' | 'SYNCHRONIZING' | 'CONFLICT_PRESERVED' | 'ACTION_REQUIRED';
  lastError?: string;
}

const memoryFallbackPreparedness = new Map<string, CachedSnapshotRecord<unknown>>();
let memoryFallbackFamilyCard: FamilyEmergencyCard | null = null;
const memoryFallbackOutbox = new Map<string, QueuedDistressDraft>();
let memoryFallbackResponderTasks: { userId: string; tasks: AssignmentSummary[]; syncedAtIso: string } | null = null;
const memoryFallbackResponderOutbox = new Map<string, QueuedResponderOutboxItem>();

export function generateClientSealKeyB64u(): string {
  const bytes = new Uint8Array(32);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let bin = '';
  for (const b of bytes) {
    bin += String.fromCharCode(b);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function';
}

function openOrbitraDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PREPAREDNESS)) {
        db.createObjectStore(STORE_PREPAREDNESS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_FAMILY_CARD)) {
        db.createObjectStore(STORE_FAMILY_CARD);
      }
      if (!db.objectStoreNames.contains(STORE_DISTRESS_OUTBOX)) {
        db.createObjectStore(STORE_DISTRESS_OUTBOX, { keyPath: 'clientSubmissionId' });
      }
      if (!db.objectStoreNames.contains(STORE_RESPONDER_TASKS)) {
        db.createObjectStore(STORE_RESPONDER_TASKS, { keyPath: 'userId' });
      }
      if (!db.objectStoreNames.contains(STORE_RESPONDER_OUTBOX)) {
        db.createObjectStore(STORE_RESPONDER_OUTBOX, { keyPath: 'clientUpdateId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed.'));
  });
}

export async function requestPersistentStorage(): Promise<
  'persisted' | 'not_persisted' | 'unsupported'
> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return 'unsupported';
  }
  try {
    const granted = await navigator.storage.persist();
    return granted ? 'persisted' : 'not_persisted';
  } catch {
    return 'not_persisted';
  }
}

export async function savePreparednessSnapshot<T>(key: string, data: T): Promise<string> {
  const syncedAtIso = new Date().toISOString();
  const record: CachedSnapshotRecord<T> = { key, data, syncedAtIso };
  memoryFallbackPreparedness.set(key, record);

  if (!hasIndexedDb()) {
    return syncedAtIso;
  }

  try {
    const db = await openOrbitraDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PREPAREDNESS, 'readwrite');
      tx.objectStore(STORE_PREPAREDNESS).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed writing preparedness snapshot.'));
      };
    });
  } catch {
    // Graceful storage fallback already populated in memoryFallbackPreparedness
  }
  return syncedAtIso;
}

export async function loadPreparednessSnapshot<T>(
  key: string
): Promise<CachedSnapshotRecord<T> | null> {
  if (hasIndexedDb()) {
    try {
      const db = await openOrbitraDb();
      const result = await new Promise<CachedSnapshotRecord<T> | null>((resolve, reject) => {
        const tx = db.transaction(STORE_PREPAREDNESS, 'readonly');
        const req = tx.objectStore(STORE_PREPAREDNESS).get(key);
        req.onsuccess = () => {
          db.close();
          resolve((req.result as CachedSnapshotRecord<T> | undefined) ?? null);
        };
        req.onerror = () => {
          db.close();
          reject(req.error ?? new Error('Failed reading preparedness snapshot.'));
        };
      });
      if (result) return result;
    } catch {
      // Fall through to memory fallback
    }
  }
  return (memoryFallbackPreparedness.get(key) as CachedSnapshotRecord<T> | undefined) ?? null;
}

/**
 * Strictly Device-Only Family Emergency Card (DEC-08, 07_OFFLINE_AND_FALLBACK.md §2).
 * NEVER invokes fetch() or transmits household medical/contact notes over the network.
 */
export async function saveFamilyEmergencyCard(
  input: Omit<FamilyEmergencyCard, 'updatedAtIso'>
): Promise<FamilyEmergencyCard> {
  const validated = FamilyEmergencyCardSchema.parse({
    ...input,
    updatedAtIso: new Date().toISOString()
  });
  memoryFallbackFamilyCard = validated;

  if (hasIndexedDb()) {
    try {
      const db = await openOrbitraDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_FAMILY_CARD, 'readwrite');
        tx.objectStore(STORE_FAMILY_CARD).put(validated, FAMILY_CARD_RECORD_KEY);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('Failed saving Family Card to IndexedDB.'));
        };
      });
    } catch {
      // Non-fatal storage quota fallback
    }
  }
  return validated;
}

export async function loadFamilyEmergencyCard(): Promise<FamilyEmergencyCard | null> {
  if (hasIndexedDb()) {
    try {
      const db = await openOrbitraDb();
      const raw = await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction(STORE_FAMILY_CARD, 'readonly');
        const req = tx.objectStore(STORE_FAMILY_CARD).get(FAMILY_CARD_RECORD_KEY);
        req.onsuccess = () => {
          db.close();
          resolve(req.result ?? null);
        };
        req.onerror = () => {
          db.close();
          reject(req.error ?? new Error('Failed loading Family Card.'));
        };
      });
      const parsed = FamilyEmergencyCardSchema.safeParse(raw);
      if (parsed.success) return parsed.data;
    } catch {
      // Fallback
    }
  }
  return memoryFallbackFamilyCard;
}

export async function deleteFamilyEmergencyCard(): Promise<void> {
  memoryFallbackFamilyCard = null;
  if (!hasIndexedDb()) return;
  try {
    const db = await openOrbitraDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_FAMILY_CARD, 'readwrite');
      tx.objectStore(STORE_FAMILY_CARD).delete(FAMILY_CARD_RECORD_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed deleting Family Card.'));
      };
    });
  } catch {
    // Fallback already cleared
  }
}

export async function enqueueDistressDraft(draft: QueuedDistressDraft): Promise<void> {
  memoryFallbackOutbox.set(draft.clientSubmissionId, draft);
  if (!hasIndexedDb()) return;
  try {
    const db = await openOrbitraDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DISTRESS_OUTBOX, 'readwrite');
      tx.objectStore(STORE_DISTRESS_OUTBOX).put(draft);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed queuing distress draft.'));
      };
    });
  } catch {
    // Fallback already stored in memoryFallbackOutbox
  }
}

export async function listQueuedDistressDrafts(): Promise<QueuedDistressDraft[]> {
  if (hasIndexedDb()) {
    try {
      const db = await openOrbitraDb();
      const rows = await new Promise<QueuedDistressDraft[]>((resolve, reject) => {
        const tx = db.transaction(STORE_DISTRESS_OUTBOX, 'readonly');
        const req = tx.objectStore(STORE_DISTRESS_OUTBOX).getAll();
        req.onsuccess = () => {
          db.close();
          resolve((req.result as QueuedDistressDraft[] | undefined) ?? []);
        };
        req.onerror = () => {
          db.close();
          reject(req.error ?? new Error('Failed listing distress drafts.'));
        };
      });
      return rows.sort((a, b) => a.queuedAtIso.localeCompare(b.queuedAtIso));
    } catch {
      // Fallback
    }
  }
  return Array.from(memoryFallbackOutbox.values()).sort((a, b) =>
    a.queuedAtIso.localeCompare(b.queuedAtIso)
  );
}

export async function removeQueuedDistressDraft(clientSubmissionId: string): Promise<void> {
  memoryFallbackOutbox.delete(clientSubmissionId);
  if (!hasIndexedDb()) return;
  try {
    const db = await openOrbitraDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DISTRESS_OUTBOX, 'readwrite');
      tx.objectStore(STORE_DISTRESS_OUTBOX).delete(clientSubmissionId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed deleting queued distress draft.'));
      };
    });
  } catch {
    // Fallback already deleted
  }
}

export async function saveResponderActiveTasks(
  userId: string,
  tasks: AssignmentSummary[]
): Promise<string> {
  const syncedAtIso = new Date().toISOString();
  const record = { userId, tasks, syncedAtIso };
  memoryFallbackResponderTasks = record;
  if (!hasIndexedDb()) return syncedAtIso;
  try {
    const db = await openOrbitraDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_RESPONDER_TASKS, 'readwrite');
      tx.objectStore(STORE_RESPONDER_TASKS).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed caching active tasks.'));
      };
    });
  } catch {
    // Fallback already set
  }
  return syncedAtIso;
}

export async function loadResponderActiveTasks(
  userId: string
): Promise<{ tasks: AssignmentSummary[]; syncedAtIso: string } | null> {
  if (hasIndexedDb()) {
    try {
      const db = await openOrbitraDb();
      const row = await new Promise<{ userId: string; tasks: AssignmentSummary[]; syncedAtIso: string } | null>(
        (resolve, reject) => {
          const tx = db.transaction(STORE_RESPONDER_TASKS, 'readonly');
          const req = tx.objectStore(STORE_RESPONDER_TASKS).get(userId);
          req.onsuccess = () => {
            db.close();
            resolve((req.result as { userId: string; tasks: AssignmentSummary[]; syncedAtIso: string } | undefined) ?? null);
          };
          req.onerror = () => {
            db.close();
            reject(req.error ?? new Error('Failed loading cached responder tasks.'));
          };
        }
      );
      if (row) return { tasks: row.tasks, syncedAtIso: row.syncedAtIso };
    } catch {
      // Fallback
    }
  }
  if (memoryFallbackResponderTasks?.userId === userId) {
    return {
      tasks: memoryFallbackResponderTasks.tasks,
      syncedAtIso: memoryFallbackResponderTasks.syncedAtIso
    };
  }
  return null;
}

export async function enqueueResponderOutboxItem(item: QueuedResponderOutboxItem): Promise<void> {
  memoryFallbackResponderOutbox.set(item.clientUpdateId, item);
  if (!hasIndexedDb()) return;
  try {
    const db = await openOrbitraDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_RESPONDER_OUTBOX, 'readwrite');
      tx.objectStore(STORE_RESPONDER_OUTBOX).put(item);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed queuing responder update.'));
      };
    });
  } catch {
    // Fallback already stored
  }
}

export async function listResponderOutboxItems(): Promise<QueuedResponderOutboxItem[]> {
  if (hasIndexedDb()) {
    try {
      const db = await openOrbitraDb();
      const rows = await new Promise<QueuedResponderOutboxItem[]>((resolve, reject) => {
        const tx = db.transaction(STORE_RESPONDER_OUTBOX, 'readonly');
        const req = tx.objectStore(STORE_RESPONDER_OUTBOX).getAll();
        req.onsuccess = () => {
          db.close();
          resolve((req.result as QueuedResponderOutboxItem[] | undefined) ?? []);
        };
        req.onerror = () => {
          db.close();
          reject(req.error ?? new Error('Failed listing responder outbox.'));
        };
      });
      return rows.sort((a, b) => a.queuedAtIso.localeCompare(b.queuedAtIso));
    } catch {
      // Fallback
    }
  }
  return Array.from(memoryFallbackResponderOutbox.values()).sort((a, b) =>
    a.queuedAtIso.localeCompare(b.queuedAtIso)
  );
}

export async function removeResponderOutboxItem(clientUpdateId: string): Promise<void> {
  memoryFallbackResponderOutbox.delete(clientUpdateId);
  if (!hasIndexedDb()) return;
  try {
    const db = await openOrbitraDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_RESPONDER_OUTBOX, 'readwrite');
      tx.objectStore(STORE_RESPONDER_OUTBOX).delete(clientUpdateId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed removing responder outbox item.'));
      };
    });
  } catch {
    // Fallback already removed
  }
}

export async function purgeResponderTaskCache(assignmentId?: string): Promise<void> {
  if (assignmentId && memoryFallbackResponderTasks) {
    memoryFallbackResponderTasks = {
      ...memoryFallbackResponderTasks,
      tasks: memoryFallbackResponderTasks.tasks.filter((t) => t.id !== assignmentId)
    };
  } else {
    memoryFallbackResponderTasks = null;
  }
  if (!hasIndexedDb()) return;
  try {
    const db = await openOrbitraDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_RESPONDER_TASKS, 'readwrite');
      if (!assignmentId) {
        tx.objectStore(STORE_RESPONDER_TASKS).clear();
      } else if (memoryFallbackResponderTasks) {
        tx.objectStore(STORE_RESPONDER_TASKS).put(memoryFallbackResponderTasks);
      } else {
        tx.objectStore(STORE_RESPONDER_TASKS).clear();
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed purging responder task cache.'));
      };
    });
  } catch {
    // Fallback already purged
  }
}

export async function purgeAllResponderOfflineData(): Promise<void> {
  memoryFallbackResponderTasks = null;
  memoryFallbackResponderOutbox.clear();
  if (!hasIndexedDb()) return;
  try {
    const db = await openOrbitraDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_RESPONDER_TASKS, STORE_RESPONDER_OUTBOX], 'readwrite');
      tx.objectStore(STORE_RESPONDER_TASKS).clear();
      tx.objectStore(STORE_RESPONDER_OUTBOX).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed purging responder offline stores.'));
      };
    });
  } catch {
    // Fallback already purged
  }
}

export function resetOfflineTestMemoryStore(): void {
  memoryFallbackPreparedness.clear();
  memoryFallbackFamilyCard = null;
  memoryFallbackOutbox.clear();
  memoryFallbackResponderTasks = null;
  memoryFallbackResponderOutbox.clear();
}
