/**
 * Lightweight L1 (memory) + L2 (localStorage) cache for instant UI paint
 * (stale-while-revalidate) across profile, updates feed, and chat lists.
 * Automatically ignores oversized payloads and never throws on quota errors.
 */

interface CacheEnvelope<T> {
  v: number;
  ts: number;
  data: T;
}

const CACHE_VERSION = 1;
const PREFIX = 'haxchat_cache_v1:';
const MAX_ENTRY_BYTES = 250_000;
const memoryCache = new Map<string, CacheEnvelope<unknown>>();

export function getCached<T>(key: string, maxAgeMs = 1000 * 60 * 10): T | null {
  const fullKey = `${PREFIX}${key}`;
  const now = Date.now();
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  const mem = memoryCache.get(fullKey);
  if (mem && mem.v === CACHE_VERSION && (isOffline || now - mem.ts <= maxAgeMs)) {
    return mem.data as T;
  }

  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(fullKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEnvelope<T>;
    if (!parsed || parsed.v !== CACHE_VERSION || typeof parsed.ts !== 'number') {
      return null;
    }
    if (!isOffline && now - parsed.ts > maxAgeMs) {
      localStorage.removeItem(fullKey);
      return null;
    }
    memoryCache.set(fullKey, parsed as CacheEnvelope<unknown>);
    return parsed.data;
  } catch {
    return null;
  }
}

export function setCached<T>(key: string, data: T): void {
  const fullKey = `${PREFIX}${key}`;
  const envelope: CacheEnvelope<T> = {
    v: CACHE_VERSION,
    ts: Date.now(),
    data,
  };
  memoryCache.set(fullKey, envelope as CacheEnvelope<unknown>);

  if (typeof localStorage === 'undefined') return;
  try {
    const serialized = JSON.stringify(envelope);
    if (serialized.length > MAX_ENTRY_BYTES) {
      return;
    }
    localStorage.setItem(fullKey, serialized);
  } catch {
    // Ignore quota / private-mode storage errors gracefully
  }
}

export function removeCached(key: string): void {
  const fullKey = `${PREFIX}${key}`;
  memoryCache.delete(fullKey);
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(fullKey);
  } catch {
    // ignore
  }
}

export function clearAppDataCaches(): void {
  memoryCache.clear();
  if (typeof localStorage === 'undefined') return;
  try {
    const toDelete: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREFIX)) toDelete.push(k);
    }
    for (const k of toDelete) {
      localStorage.removeItem(k);
    }
  } catch {
    // ignore
  }
}
