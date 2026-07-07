import { generateKeyPair } from '@terratrace/shared';
import { openDB, type IDBPDatabase } from 'idb';
import { api } from './api';

/**
 * Device signing key, one per (browser, user). Generated locally, private half
 * never leaves IndexedDB; the public half is registered with the server at
 * login (trust-on-first-use for the MVP).
 */
export interface DeviceKey {
  userId: string;
  privateKey: string;
  publicKey: string;
  deviceKeyId: string;
}

let dbPromise: Promise<IDBPDatabase> | null = null;

export function db(): Promise<IDBPDatabase> {
  dbPromise ??= openDB('terratrace', 2, {
    upgrade(d) {
      if (!d.objectStoreNames.contains('deviceKeys')) d.createObjectStore('deviceKeys');
      if (!d.objectStoreNames.contains('outbox')) d.createObjectStore('outbox', { keyPath: 'captureId' });
    },
  });
  return dbPromise;
}

export async function ensureDeviceKey(userId: string): Promise<DeviceKey> {
  const store = await db();
  const existing = (await store.get('deviceKeys', userId)) as DeviceKey | undefined;
  const pair = existing ?? { userId, ...generateKeyPair(), deviceKeyId: '' };
  // (Re-)register on every login: idempotent upsert, and it heals a reset server DB.
  const res = await api<{ id: string }>('/api/devices', {
    method: 'POST',
    body: { publicKey: pair.publicKey, label: `web PWA (${navigator.platform || 'browser'})` },
  });
  const key: DeviceKey = { ...pair, deviceKeyId: res.id };
  await store.put('deviceKeys', key, userId);
  return key;
}

export async function getDeviceKey(userId: string): Promise<DeviceKey | null> {
  const store = await db();
  return ((await store.get('deviceKeys', userId)) as DeviceKey | undefined) ?? null;
}
