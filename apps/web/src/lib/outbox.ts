import type { EventEnvelope } from '@terratrace/shared';
import { api, ApiError, isOffline, OfflineError } from './api';
import { db } from './keys';

/**
 * Offline-first capture queue. Every capture (online or off) is signed, written
 * here, then drained in capture order: photos first (content-addressed PUT),
 * then the event. The server dedupes on captureId, so retries can never
 * duplicate a chain entry; permanent 4xx rejections park the item as an error
 * for the user to inspect and discard.
 */

export interface OutboxPhoto {
  sha256: string;
  mime: string;
  blob: Blob;
}

export interface OutboxItem {
  captureId: string;
  createdAt: string;
  envelope: EventEnvelope;
  photos: OutboxPhoto[];
  /** display info for the sync UI */
  label: string;
  lotDisplay: string;
  status: 'pending' | 'error';
  error?: string;
}

export interface SyncState {
  items: OutboxItem[];
  syncing: boolean;
  lastResult: string | null;
}

const listeners = new Set<() => void>();
let syncing = false;
let lastResult: string | null = null;

export function subscribeOutbox(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function notify(): void {
  for (const fn of listeners) fn();
}

export async function listOutbox(): Promise<OutboxItem[]> {
  const store = await db();
  const items = (await store.getAll('outbox')) as OutboxItem[];
  return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function getSyncMeta(): { syncing: boolean; lastResult: string | null } {
  return { syncing, lastResult };
}

export async function enqueue(item: Omit<OutboxItem, 'status' | 'createdAt'>): Promise<void> {
  const store = await db();
  await store.put('outbox', { ...item, status: 'pending', createdAt: new Date().toISOString() });
  notify();
  if (!isOffline()) void syncNow();
}

export async function discard(captureId: string): Promise<void> {
  const store = await db();
  await store.delete('outbox', captureId);
  notify();
}

export async function retry(captureId: string): Promise<void> {
  const store = await db();
  const item = (await store.get('outbox', captureId)) as OutboxItem | undefined;
  if (item) {
    await store.put('outbox', { ...item, status: 'pending', error: undefined });
    notify();
    void syncNow();
  }
}

/** Drain the outbox in capture order. Safe to call repeatedly. */
export async function syncNow(): Promise<void> {
  if (syncing || isOffline()) return;
  syncing = true;
  lastResult = null;
  notify();
  try {
    const items = await listOutbox();
    let synced = 0;
    for (const item of items) {
      if (item.status === 'error') continue;
      try {
        for (const photo of item.photos) {
          await api(`/api/photos/${photo.sha256}`, {
            method: 'PUT',
            rawBody: photo.blob,
            contentType: photo.mime,
          });
        }
        await api<{ deduplicated: boolean }>('/api/events', { method: 'POST', body: item.envelope });
        await discard(item.captureId);
        synced += 1;
      } catch (err) {
        if (err instanceof OfflineError) {
          lastResult = synced > 0 ? `synced ${synced}, connection lost` : 'connection lost';
          return;
        }
        if (err instanceof ApiError) {
          const store = await db();
          await store.put('outbox', { ...item, status: 'error', error: `${err.code}: ${err.message}` });
          notify();
          continue;
        }
        throw err;
      }
    }
    lastResult = synced > 0 ? `synced ${synced} capture${synced === 1 ? '' : 's'}` : null;
  } finally {
    syncing = false;
    notify();
    window.dispatchEvent(new Event('tt-data-changed'));
  }
}

// Auto-sync when connectivity returns.
window.addEventListener('online', () => void syncNow());
window.addEventListener('tt-connectivity', () => void syncNow());
