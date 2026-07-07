import { useEffect, useState } from 'react';
import { isOffline } from './api';
import { getSession, type Session } from './session';
import { getSyncMeta, listOutbox, subscribeOutbox, type OutboxItem } from './outbox';

export function useSession(): Session | null {
  const [session, set] = useState(getSession());
  useEffect(() => {
    const fn = () => set(getSession());
    window.addEventListener('tt-session', fn);
    return () => window.removeEventListener('tt-session', fn);
  }, []);
  return session;
}

export function useOnline(): boolean {
  const [online, set] = useState(!isOffline());
  useEffect(() => {
    const fn = () => set(!isOffline());
    window.addEventListener('online', fn);
    window.addEventListener('offline', fn);
    window.addEventListener('tt-connectivity', fn);
    return () => {
      window.removeEventListener('online', fn);
      window.removeEventListener('offline', fn);
      window.removeEventListener('tt-connectivity', fn);
    };
  }, []);
  return online;
}

export interface OutboxState {
  items: OutboxItem[];
  syncing: boolean;
  lastResult: string | null;
}

export function useOutbox(): OutboxState {
  const [state, set] = useState<OutboxState>({ items: [], syncing: false, lastResult: null });
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      const items = await listOutbox();
      if (alive) set({ items, ...getSyncMeta() });
    };
    void refresh();
    const unsub = subscribeOutbox(() => void refresh());
    return () => {
      alive = false;
      unsub();
    };
  }, []);
  return state;
}

/** Re-render trigger for data refetches after a sync completes. */
export function useDataVersion(): number {
  const [v, set] = useState(0);
  useEffect(() => {
    const fn = () => set((x) => x + 1);
    window.addEventListener('tt-data-changed', fn);
    return () => window.removeEventListener('tt-data-changed', fn);
  }, []);
  return v;
}
