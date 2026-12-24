/**
 * Pure, framework-agnostic failover, 24-hour expiration, and sync queue logic
 * shared by src/lib/dataService.ts and unit tests.
 */

export const UPDATE_TTL_MS = 24 * 60 * 60 * 1000;

export type BackendId = 'firebase' | 'supabase';
export type HybridTable = 'users' | 'chats' | 'messages' | 'updates';

export interface SyncQueueItem {
  id: string;
  target: BackendId;
  action: 'upsert' | 'delete';
  table: HybridTable;
  recordId: string;
  chatId?: string;
  payload?: Record<string, unknown>;
  createdAt: number;
  attempts: number;
}

export interface DualWriteResult {
  ok: boolean;
  firebaseOk: boolean;
  supabaseOk: boolean;
  usedFailover: boolean;
  primarySource: BackendId | 'none';
  errors: string[];
}

export interface FailoverReadResult<T> {
  data: T;
  source: BackendId | 'none';
  usedFailover: boolean;
  errors: string[];
}

/**
 * Detects whether an error indicates outage, network drop, timeout, or quota limit
 * and should trigger automatic failover to the healthy peer database.
 */
export function isFailoverError(err: unknown): boolean {
  if (!err) return false;
  const text =
    err instanceof Error
      ? `${err.name} ${err.message}`
      : typeof err === 'object'
        ? JSON.stringify(err)
        : String(err);

  return /network|failed to fetch|offline|timeout|aborted|quota|resource-exhausted|unavailable|503|502|504|500|429|rate limit|econnrefused|enotfound|disconnected|too many/i.test(
    text,
  );
}

/**
 * Computes normalized ISO timestamps enforcing created_at + 24 hours expiration.
 */
export function computeUpdateTimestamps(createdAtInput?: string | number | Date): {
  created_at: string;
  expires_at: string;
} {
  const createdMs =
    createdAtInput instanceof Date
      ? createdAtInput.getTime()
      : typeof createdAtInput === 'number' && Number.isFinite(createdAtInput)
        ? createdAtInput
        : typeof createdAtInput === 'string' && Number.isFinite(Date.parse(createdAtInput))
          ? Date.parse(createdAtInput)
          : Date.now();

  return {
    created_at: new Date(createdMs).toISOString(),
    expires_at: new Date(createdMs + UPDATE_TTL_MS).toISOString(),
  };
}

/**
 * Strictly filters update/story records so only entries with expires_at > now() are returned.
 */
export function filterActiveUpdates<T extends { expires_at?: string | number | null }>(
  items: T[],
  nowMs = Date.now(),
): T[] {
  return items.filter((item) => {
    if (!item || item.expires_at === undefined || item.expires_at === null) return false;
    const expMs =
      typeof item.expires_at === 'number'
        ? item.expires_at
        : Date.parse(String(item.expires_at));
    return Number.isFinite(expMs) && expMs > nowMs;
  });
}

/**
 * Validates and normalizes Supabase Storage object paths to prevent traversal.
 */
export function sanitizeMediaPath(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().replace(/^\/+/, '');
  if (!clean || clean.length > 512) return null;
  if (clean.includes('..') || clean.includes('\\') || clean.includes('\0')) return null;
  if (!/^[a-zA-Z0-9._\-\/]+$/.test(clean)) return null;
  return clean;
}

/**
 * Executes a dual write across Firebase and Supabase simultaneously.
 * If one fails, the healthy backend still commits the write and enqueue() saves
 * the missed operation so it reconciles automatically when the failed DB recovers.
 */
export async function executeDualWrite(options: {
  table: HybridTable;
  recordId: string;
  chatId?: string;
  payload: Record<string, unknown>;
  firebaseConfigured: boolean;
  supabaseConfigured: boolean;
  writeFirebase: () => Promise<void>;
  writeSupabase: () => Promise<void>;
  enqueueSync: (item: SyncQueueItem) => void;
  now?: number;
}): Promise<DualWriteResult> {
  const now = options.now ?? Date.now();
  const errors: string[] = [];
  let firebaseOk = false;
  let supabaseOk = false;

  const tasks: Array<Promise<void>> = [];

  if (options.firebaseConfigured) {
    tasks.push(
      options
        .writeFirebase()
        .then(() => {
          firebaseOk = true;
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`firebase: ${msg}`);
          options.enqueueSync({
            id: `fb_${options.table}_${options.recordId}_${now}`,
            target: 'firebase',
            action: 'upsert',
            table: options.table,
            recordId: options.recordId,
            chatId: options.chatId,
            payload: options.payload,
            createdAt: now,
            attempts: 0,
          });
        }),
    );
  }

  if (options.supabaseConfigured) {
    tasks.push(
      options
        .writeSupabase()
        .then(() => {
          supabaseOk = true;
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`supabase: ${msg}`);
          options.enqueueSync({
            id: `sb_${options.table}_${options.recordId}_${now}`,
            target: 'supabase',
            action: 'upsert',
            table: options.table,
            recordId: options.recordId,
            chatId: options.chatId,
            payload: options.payload,
            createdAt: now,
            attempts: 0,
          });
        }),
    );
  }

  await Promise.all(tasks);

  const ok = firebaseOk || supabaseOk;
  const usedFailover =
    (options.firebaseConfigured && !firebaseOk && supabaseOk) ||
    (options.supabaseConfigured && !supabaseOk && firebaseOk);

  return {
    ok,
    firebaseOk,
    supabaseOk,
    usedFailover,
    primarySource: firebaseOk ? 'firebase' : supabaseOk ? 'supabase' : 'none',
    errors,
  };
}

/**
 * Reads from the preferred backend (default: Firebase) and automatically fails over
 * to the secondary backend (Supabase, or reverse) on outage/network/quota error.
 */
export async function executeFailoverRead<T>(options: {
  preferred: BackendId;
  firebaseConfigured: boolean;
  supabaseConfigured: boolean;
  readFirebase: () => Promise<T>;
  readSupabase: () => Promise<T>;
  fallbackValue: T;
}): Promise<FailoverReadResult<T>> {
  const order: BackendId[] =
    options.preferred === 'firebase' ? ['firebase', 'supabase'] : ['supabase', 'firebase'];
  const errors: string[] = [];

  for (let i = 0; i < order.length; i++) {
    const backend = order[i];
    if (backend === 'firebase' && !options.firebaseConfigured) continue;
    if (backend === 'supabase' && !options.supabaseConfigured) continue;
    try {
      const data = backend === 'firebase' ? await options.readFirebase() : await options.readSupabase();
      return {
        data,
        source: backend,
        usedFailover: i > 0,
        errors,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${backend}: ${msg}`);
      // Continue automatically to failover backend
    }
  }

  return {
    data: options.fallbackValue,
    source: 'none',
    usedFailover: errors.length > 0,
    errors,
  };
}
