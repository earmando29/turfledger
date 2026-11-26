import { useCallback, useEffect, useState } from 'react';
import { ApiError } from './api';
import { getApiBaseUrl, getNativeBearerToken, isNativeCapacitor } from './platform';

export interface OutboxMutation {
  id: string;
  idempotencyKey: string;
  method: 'POST' | 'PATCH';
  path: string;
  body: string;
  label: string;
  createdAt: string;
  lastError?: string;
}

const DB_NAME = 'turfledger_outbox_v1';
const STORE_NAME = 'mutations';
const CHANGE_EVENT = 'turfledger:outbox-changed';
export const QUEUED_OFFLINE_EVENT = 'turfledger:queued-offline';

let memoryFallback: OutboxMutation[] = [];

function emitOutboxChange() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }
}

function emitQueuedOffline(label: string) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(QUEUED_OFFLINE_EVENT, { detail: { label } }));
  }
}

function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function openDB(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function listOutbox(): Promise<OutboxMutation[]> {
  const db = await openDB();
  if (!db) {
    return [...memoryFallback].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const items = (req.result as OutboxMutation[]) ?? [];
      items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      resolve(items);
    };
    req.onerror = () => resolve([]);
  });
}

async function putOutboxItem(item: OutboxMutation): Promise<void> {
  const db = await openDB();
  if (!db) {
    memoryFallback = [...memoryFallback.filter((m) => m.id !== item.id), item];
    emitOutboxChange();
    return;
  }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  emitOutboxChange();
}

async function deleteOutboxItem(id: string): Promise<void> {
  const db = await openDB();
  if (!db) {
    memoryFallback = memoryFallback.filter((m) => m.id !== id);
    emitOutboxChange();
    return;
  }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  emitOutboxChange();
}

async function sendWithIdempotency(item: OutboxMutation): Promise<Response> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'TurfLedger',
    'X-Idempotency-Key': item.idempotencyKey,
  };
  if (isNativeCapacitor()) {
    headers['X-Client-Platform'] = 'capacitor';
    const bearer = getNativeBearerToken();
    if (bearer) headers['Authorization'] = `Bearer ${bearer}`;
  }
  return fetch(`${getApiBaseUrl()}${item.path}`, {
    method: item.method,
    headers,
    credentials: 'include',
    body: item.body,
  });
}

/**
 * Executes a state-changing mutation immediately with an X-Idempotency-Key.
 * If the device is offline or cannot reach the server, persists it in IndexedDB
 * so it flushes automatically once signal returns without duplicating charges/payments.
 */
export async function executeOrQueueMutation<T>(opts: {
  method: 'POST' | 'PATCH';
  path: string;
  body: unknown;
  label: string;
}): Promise<{ queued: true; data: null } | { queued: false; data: T }> {
  const key = generateUUID();
  const item: OutboxMutation = {
    id: key,
    idempotencyKey: key,
    method: opts.method,
    path: opts.path,
    body: JSON.stringify(opts.body),
    label: opts.label,
    createdAt: new Date().toISOString(),
  };

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await putOutboxItem(item);
    emitQueuedOffline(opts.label);
    return { queued: true, data: null };
  }

  try {
    const res = await sendWithIdempotency(item);
    if (res.status >= 502 && res.status <= 504) {
      await putOutboxItem(item);
      emitQueuedOffline(opts.label);
      return { queued: true, data: null };
    }
    const text = await res.text();
    const parsed = text ? JSON.parse(text) : null;
    if (!res.ok) {
      throw new ApiError(
        parsed?.error || `Request failed (${res.status})`,
        res.status,
        parsed?.code,
      );
    }
    return { queued: false, data: parsed as T };
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    // Network drop / TypeError from fetch: queue safely in IndexedDB!
    await putOutboxItem(item);
    emitQueuedOffline(opts.label);
    return { queued: true, data: null };
  }
}

let flushInFlight: Promise<{ synced: number; remaining: number }> | null = null;

export async function flushOutbox(): Promise<{ synced: number; remaining: number }> {
  if (flushInFlight) return flushInFlight;
  flushInFlight = (async () => {
    const items = await listOutbox();
    if (items.length === 0) return { synced: 0, remaining: 0 };
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { synced: 0, remaining: items.length };
    }

    let synced = 0;
    for (const item of items) {
      try {
        const res = await sendWithIdempotency(item);
        if (res.status >= 200 && res.status < 300) {
          await deleteOutboxItem(item.id);
          synced++;
          continue;
        }
        if (res.status === 401 || res.status >= 500) {
          // Stop flushing until re-authenticated or server recovers
          break;
        }
        // Deterministic 4xx (e.g. already voided / validation error): remove so queue never blocks
        await deleteOutboxItem(item.id);
      } catch {
        // Offline again; stop and retry later
        break;
      }
    }
    const after = await listOutbox();
    return { synced, remaining: after.length };
  })().finally(() => {
    flushInFlight = null;
  });
  return flushInFlight;
}

export function useOutboxStatus(onSynced?: () => void) {
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);

  const refreshCount = useCallback(async () => {
    const items = await listOutbox();
    setPendingCount(items.length);
  }, []);

  const syncNow = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await flushOutbox();
      setPendingCount(res.remaining);
      if (res.synced > 0) {
        onSynced?.();
      }
    } finally {
      setSyncing(false);
    }
  }, [onSynced]);

  useEffect(() => {
    void refreshCount();

    const handleOnline = () => {
      setIsOnline(true);
      void syncNow();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    const handleChanged = () => {
      void refreshCount();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener(CHANGE_EVENT, handleChanged);

    // Periodic retry every 30s if anything is waiting in IndexedDB while online
    const timer = window.setInterval(() => {
      if (navigator.onLine) {
        void listOutbox().then((items) => {
          if (items.length > 0) void syncNow();
        });
      }
    }, 30_000);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener(CHANGE_EVENT, handleChanged);
      window.clearInterval(timer);
    };
  }, [refreshCount, syncNow]);

  return { isOnline, pendingCount, syncing, syncNow };
}
