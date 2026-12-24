/**
 * HAXCHAT Hybrid Data Service
 * ----------------------------------------------------------------------------
 * Dual-Database Architecture:
 *   - Firebase Realtime Database (real-time primary when VITE_FIREBASE_DATABASE_URL is set)
 *   - Supabase PostgreSQL (secondary/failover + relational mirror)
 *   - Supabase Storage (`haxchat-media` bucket ONLY — Firebase Storage is NEVER used)
 *
 * Security guarantee:
 *   - SUPABASE_SECRET_KEY is NEVER referenced or bundled in frontend code.
 *   - Only public VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY are read here.
 *   - Privileged Supabase writes, signed upload URLs, and 3-way hard deletes go through
 *     server routes (`/api/hybrid/sync`, `/api/media/upload`, `/api/hybrid/hard-delete`)
 *     authenticated with the user's Firebase ID Token.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getApp, getApps } from 'firebase/app';
import {
  get as rtdbGet,
  getDatabase,
  ref as rtdbRef,
  remove as rtdbRemove,
  set as rtdbSet,
  type Database,
} from 'firebase/database';
import { auth } from './firebase';
import {
  computeUpdateTimestamps,
  executeDualWrite,
  executeFailoverRead,
  filterActiveUpdates,
  sanitizeMediaPath,
  type BackendId,
  type DualWriteResult,
  type FailoverReadResult,
  type HybridTable,
  type SyncQueueItem,
} from './hybridCore';

const SYNC_QUEUE_STORAGE_KEY = 'haxchat_hybrid_sync_queue_v1';
const MAX_QUEUE_SIZE = 200;

export const SUPABASE_MEDIA_BUCKET = (
  import.meta.env.VITE_SUPABASE_MEDIA_BUCKET ||
  import.meta.env.VITE_SUPABASE_BUCKET ||
  'haxchat-media'
).trim();

const RTDB_URL = (import.meta.env.VITE_FIREBASE_DATABASE_URL || '').trim();
const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const SUPABASE_PUBLIC_KEY = (
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  ''
).trim();

let rtdbInstance: Database | null = null;
let supabaseInstance: SupabaseClient | null = null;
let preferredBackend: BackendId = 'firebase';

const healthState: Record<BackendId, { healthy: boolean; lastError?: string; updatedAt: number }> = {
  firebase: { healthy: Boolean(RTDB_URL), updatedAt: Date.now() },
  supabase: { healthy: Boolean(SUPABASE_URL), updatedAt: Date.now() },
};

function getRtdb(): Database | null {
  if (!RTDB_URL || getApps().length === 0) return null;
  if (!rtdbInstance) {
    rtdbInstance = getDatabase(getApp(), RTDB_URL);
  }
  return rtdbInstance;
}

function createSupabaseSafeFetch(apiKey: string): typeof fetch {
  const isOpaqueKey = apiKey.startsWith('sb_publishable_') || apiKey.startsWith('sb_secret_');
  return (input, init) => {
    if (!isOpaqueKey) return fetch(input, init);
    const headers = new Headers(init?.headers);
    if (!headers.has('apikey')) headers.set('apikey', apiKey);
    if (headers.get('Authorization') === `Bearer ${apiKey}`) {
      headers.delete('Authorization');
    }
    return fetch(input, { ...init, headers });
  };
}

function getSupabasePublicClient(): SupabaseClient | null {
  if (!SUPABASE_URL || !SUPABASE_PUBLIC_KEY) return null;
  if (!supabaseInstance) {
    supabaseInstance = createClient(SUPABASE_URL, SUPABASE_PUBLIC_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: createSupabaseSafeFetch(SUPABASE_PUBLIC_KEY),
      },
    });
  }
  return supabaseInstance;
}

export function isRtdbConfigured(): boolean {
  return Boolean(RTDB_URL);
}

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL);
}

export function getHybridHealth() {
  return {
    rtdbConfigured: isRtdbConfigured(),
    supabaseConfigured: isSupabaseConfigured(),
    bucket: SUPABASE_MEDIA_BUCKET,
    preferredBackend,
    firebase: { ...healthState.firebase },
    supabase: { ...healthState.supabase },
    pendingQueueCount: readSyncQueue().length,
  };
}

function markHealth(backend: BackendId, healthy: boolean, err?: unknown) {
  healthState[backend] = {
    healthy,
    lastError: healthy ? undefined : err instanceof Error ? err.message : String(err || 'Unavailable'),
    updatedAt: Date.now(),
  };
  if (!healthy && preferredBackend === backend) {
    preferredBackend = backend === 'firebase' ? 'supabase' : 'firebase';
  } else if (healthy && backend === 'firebase' && !healthState.supabase.healthy) {
    preferredBackend = 'firebase';
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in required to sync or manage cloud data.');
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

function readSyncQueue(): SyncQueueItem[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(SYNC_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SyncQueueItem[]) : [];
  } catch {
    return [];
  }
}

function writeSyncQueue(items: SyncQueueItem[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      SYNC_QUEUE_STORAGE_KEY,
      JSON.stringify(items.slice(-MAX_QUEUE_SIZE)),
    );
  } catch {
    // Ignore storage quota errors
  }
}

function enqueueSyncItem(item: SyncQueueItem): void {
  const existing = readSyncQueue().filter(
    (entry) => !(entry.target === item.target && entry.table === item.table && entry.recordId === item.recordId),
  );
  existing.push(item);
  writeSyncQueue(existing);
}

function buildRtdbPath(table: HybridTable, recordId: string, chatId?: string): string {
  if (table === 'messages') {
    if (!chatId) throw new Error('chatId is required for message RTDB path.');
    return `messages/${chatId}/${recordId}`;
  }
  return `${table}/${recordId}`;
}

async function writeToRtdb(
  table: HybridTable,
  recordId: string,
  payload: Record<string, unknown>,
  chatId?: string,
): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  try {
    await rtdbSet(rtdbRef(db, buildRtdbPath(table, recordId, chatId)), payload);
    markHealth('firebase', true);
  } catch (err) {
    markHealth('firebase', false, err);
    throw err;
  }
}

async function removeFromRtdb(table: HybridTable, recordId: string, chatId?: string): Promise<void> {
  const db = getRtdb();
  if (!db) throw new Error('Firebase Realtime Database is not configured.');
  try {
    await rtdbRemove(rtdbRef(db, buildRtdbPath(table, recordId, chatId)));
    markHealth('firebase', true);
  } catch (err) {
    markHealth('firebase', false, err);
    throw err;
  }
}

async function writeToSupabaseProxy(
  table: HybridTable,
  record: Record<string, unknown>,
): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/hybrid/sync', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'upsert', table, record }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    const err = new Error(errBody.error || `Supabase sync failed (HTTP ${res.status}).`);
    markHealth('supabase', false, err);
    throw err;
  }
  markHealth('supabase', true);
}

async function listFromSupabaseProxy<T>(
  table: HybridTable,
  extra: Record<string, unknown> = {},
): Promise<T[]> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/hybrid/sync', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'list', table, ...extra }),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    const err = new Error(errBody.error || `Supabase read failed (HTTP ${res.status}).`);
    markHealth('supabase', false, err);
    throw err;
  }
  const data = (await res.json()) as { records?: T[] };
  markHealth('supabase', true);
  return Array.isArray(data.records) ? data.records : [];
}

/**
 * Replays queued writes/deletes when a previously offline backend recovers.
 * Automatically called when the browser comes back online.
 */
export async function flushPendingSyncQueue(): Promise<{
  flushed: number;
  remaining: number;
}> {
  if (!auth.currentUser) {
    return { flushed: 0, remaining: readSyncQueue().length };
  }
  const queue = readSyncQueue();
  if (queue.length === 0) return { flushed: 0, remaining: 0 };

  const remaining: SyncQueueItem[] = [];
  let flushed = 0;

  for (const item of queue) {
    try {
      if (item.target === 'firebase') {
        if (!isRtdbConfigured()) {
          remaining.push(item);
          continue;
        }
        if (item.action === 'delete') {
          await removeFromRtdb(item.table, item.recordId, item.chatId);
        } else if (item.payload) {
          await writeToRtdb(item.table, item.recordId, item.payload, item.chatId);
        }
      } else {
        if (!isSupabaseConfigured()) {
          remaining.push(item);
          continue;
        }
        if (item.action === 'delete') {
          const headers = await getAuthHeaders();
          const res = await fetch('/api/hybrid/hard-delete', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              targetType: item.table === 'updates' ? 'update' : item.table === 'messages' ? 'message' : 'account',
              id: item.recordId,
              chatId: item.chatId,
            }),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        } else if (item.payload) {
          await writeToSupabaseProxy(item.table, item.payload);
        }
      }
      flushed++;
    } catch {
      if (item.attempts < 10) {
        remaining.push({ ...item, attempts: item.attempts + 1 });
      }
    }
  }

  writeSyncQueue(remaining);
  return { flushed, remaining: remaining.length };
}

// ---------- Media Upload (EXCLUSIVELY Supabase Storage: `haxchat-media`) ----------
export interface SupabaseUploadResult {
  bucket: string;
  media_url: string;
  media_path: string;
  media_mime: string;
  media_size: number;
}

/**
 * Uploads any image, video, audio, or PDF EXCLUSIVELY to Supabase Storage (`haxchat-media`).
 * Firebase Storage is NEVER used. Uses a short-lived signed upload URL issued by the server
 * so large videos bypass Vercel serverless body limits while keeping SUPABASE_SECRET_KEY secret.
 */
export async function uploadMediaToSupabase(params: {
  file: Blob;
  fileName: string;
  contentType: string;
  folder: 'messages' | 'updates' | 'avatars' | 'audio' | 'documents';
  onProgress?: (pct: number) => void;
}): Promise<SupabaseUploadResult> {
  const headers = await getAuthHeaders();
  params.onProgress?.(8);
  const signRes = await fetch('/api/media/upload', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      folder: params.folder,
      fileName: params.fileName,
      contentType: params.contentType,
      size: params.file.size,
    }),
  });

  if (!signRes.ok) {
    const errBody = (await signRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Could not initialize Supabase Storage upload.');
  }

  const signed = (await signRes.json()) as {
    bucket: string;
    storagePath: string;
    uploadUrl: string;
    token: string;
    publicUrl: string;
    contentType: string;
  };
  params.onProgress?.(18);

  const mime = signed.contentType || params.contentType || 'application/octet-stream';

  // Use XMLHttpRequest directly against Supabase's signed upload URL so we get real-time
  // upload progress AND fast single-shot binary streaming (bypasses base64 & serverless limits).
  let uploadedViaXhr = false;
  let xhrErrorMsg = '';
  if (signed.uploadUrl) {
    try {
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', signed.uploadUrl, true);
        xhr.setRequestHeader('Content-Type', mime);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            const pct = 18 + Math.round((ev.loaded / ev.total) * 78);
            params.onProgress?.(Math.min(96, pct));
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve();
          } else {
            let detail = `HTTP ${xhr.status}`;
            try {
              const parsed = JSON.parse(xhr.responseText || '{}') as { message?: string; error?: string };
              if (parsed.message || parsed.error) detail = `${parsed.message || parsed.error} (HTTP ${xhr.status})`;
            } catch {
              // ignore non-JSON body
            }
            reject(new Error(detail));
          }
        };
        xhr.onerror = () => reject(new Error('network_error'));
        xhr.onabort = () => reject(new Error('aborted'));
        xhr.send(params.file);
      });
      uploadedViaXhr = true;
    } catch (err) {
      xhrErrorMsg = err instanceof Error ? err.message : 'network_error';
      uploadedViaXhr = false;
    }
  }

  if (!uploadedViaXhr) {
    const publicClient = getSupabasePublicClient();
    if (publicClient && signed.token) {
      const { error } = await publicClient.storage
        .from(signed.bucket)
        .uploadToSignedUrl(signed.storagePath, signed.token, params.file, {
          contentType: mime,
          upsert: false,
        });
      if (error) {
        const msg = /invalid compact jws/i.test(error.message)
          ? `Supabase Storage rejected upload ('Invalid Compact JWS'). Verify VITE_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY in Vercel Settings, then redeploy.${xhrErrorMsg ? ` [PUT: ${xhrErrorMsg}]` : ''}`
          : `Supabase Storage upload failed: ${error.message}${xhrErrorMsg ? ` [PUT: ${xhrErrorMsg}]` : ''}`;
        throw new Error(msg);
      }
    } else {
      const putRes = await fetch(signed.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': mime },
        body: params.file,
      });
      if (!putRes.ok) {
        throw new Error(`Supabase Storage upload failed (HTTP ${putRes.status}).`);
      }
    }
  }
  params.onProgress?.(98);

  return {
    bucket: signed.bucket,
    media_url: signed.publicUrl,
    media_path: signed.storagePath,
    media_mime: mime,
    media_size: params.file.size,
  };
}

// ---------- Normalized Dual-DB Write Helpers ----------
export async function saveUser(userRecord: Record<string, unknown> & { id: string }): Promise<DualWriteResult> {
  const nowIso = new Date().toISOString();
  const payload = { ...userRecord, updated_at: nowIso, created_at: userRecord.created_at || nowIso };
  return executeDualWrite({
    table: 'users',
    recordId: userRecord.id,
    payload,
    firebaseConfigured: isRtdbConfigured(),
    supabaseConfigured: isSupabaseConfigured(),
    writeFirebase: () => writeToRtdb('users', userRecord.id, payload),
    writeSupabase: () => writeToSupabaseProxy('users', payload),
    enqueueSync: enqueueSyncItem,
  });
}

export async function saveChat(chatRecord: Record<string, unknown> & { id: string }): Promise<DualWriteResult> {
  const nowIso = new Date().toISOString();
  const payload = { ...chatRecord, updated_at: nowIso, created_at: chatRecord.created_at || nowIso };
  return executeDualWrite({
    table: 'chats',
    recordId: chatRecord.id,
    payload,
    firebaseConfigured: isRtdbConfigured(),
    supabaseConfigured: isSupabaseConfigured(),
    writeFirebase: () => writeToRtdb('chats', chatRecord.id, payload),
    writeSupabase: () => writeToSupabaseProxy('chats', payload),
    enqueueSync: enqueueSyncItem,
  });
}

export async function saveMessage(
  messageRecord: Record<string, unknown> & { id: string; chat_id: string },
): Promise<DualWriteResult> {
  const nowIso = new Date().toISOString();
  const payload = { ...messageRecord, updated_at: nowIso, created_at: messageRecord.created_at || nowIso };
  return executeDualWrite({
    table: 'messages',
    recordId: messageRecord.id,
    chatId: messageRecord.chat_id,
    payload,
    firebaseConfigured: isRtdbConfigured(),
    supabaseConfigured: isSupabaseConfigured(),
    writeFirebase: () => writeToRtdb('messages', messageRecord.id, payload, messageRecord.chat_id),
    writeSupabase: () => writeToSupabaseProxy('messages', payload),
    enqueueSync: enqueueSyncItem,
  });
}

/**
 * Posts a 24-hour auto-expiring Update/Status to BOTH Firebase RTDB and Supabase PostgreSQL.
 * Automatically stamps created_at and expires_at (created_at + 24 hours).
 */
export async function saveUpdate(
  updateRecord: Record<string, unknown> & { id: string },
): Promise<DualWriteResult & { created_at: string; expires_at: string }> {
  const { created_at, expires_at } = computeUpdateTimestamps(
    typeof updateRecord.created_at === 'string' ? updateRecord.created_at : undefined,
  );
  const payload = {
    ...updateRecord,
    created_at,
    expires_at,
    updated_at: created_at,
  };
  const result = await executeDualWrite({
    table: 'updates',
    recordId: updateRecord.id,
    payload,
    firebaseConfigured: isRtdbConfigured(),
    supabaseConfigured: isSupabaseConfigured(),
    writeFirebase: () => writeToRtdb('updates', updateRecord.id, payload),
    writeSupabase: () => writeToSupabaseProxy('updates', payload),
    enqueueSync: enqueueSyncItem,
  });
  return { ...result, created_at, expires_at };
}

// ---------- Normalized Failover Read Helpers ----------
export async function getMessages(chatId: string): Promise<FailoverReadResult<Array<Record<string, unknown>>>> {
  return executeFailoverRead({
    preferred: preferredBackend,
    firebaseConfigured: isRtdbConfigured(),
    supabaseConfigured: isSupabaseConfigured(),
    fallbackValue: [],
    readFirebase: async () => {
      const db = getRtdb();
      if (!db) throw new Error('RTDB unavailable');
      const snap = await rtdbGet(rtdbRef(db, `messages/${chatId}`));
      markHealth('firebase', true);
      if (!snap.exists()) return [];
      const val = snap.val() as Record<string, Record<string, unknown>>;
      return Object.values(val).sort((a, b) =>
        String(a.created_at || '').localeCompare(String(b.created_at || '')),
      );
    },
    readSupabase: () => listFromSupabaseProxy<Record<string, unknown>>('messages', { chat_id: chatId }),
  });
}

export async function getUserChats(): Promise<FailoverReadResult<Array<Record<string, unknown>>>> {
  const uid = auth.currentUser?.uid || '';
  return executeFailoverRead({
    preferred: preferredBackend,
    firebaseConfigured: isRtdbConfigured(),
    supabaseConfigured: isSupabaseConfigured(),
    fallbackValue: [],
    readFirebase: async () => {
      const db = getRtdb();
      if (!db) throw new Error('RTDB unavailable');
      const snap = await rtdbGet(rtdbRef(db, 'chats'));
      markHealth('firebase', true);
      if (!snap.exists()) return [];
      const val = snap.val() as Record<string, Record<string, unknown>>;
      return Object.values(val).filter(
        (c) => Array.isArray(c.participants) && c.participants.includes(uid),
      );
    },
    readSupabase: () => listFromSupabaseProxy<Record<string, unknown>>('chats'),
  });
}

/**
 * Fetches ONLY active updates/stories where expires_at > now() from either backend
 * with automatic failover.
 */
export async function getActiveUpdates(): Promise<
  FailoverReadResult<Array<Record<string, unknown> & { expires_at?: string }>>
> {
  const res = await executeFailoverRead<Array<Record<string, unknown> & { expires_at?: string }>>({
    preferred: preferredBackend,
    firebaseConfigured: isRtdbConfigured(),
    supabaseConfigured: isSupabaseConfigured(),
    fallbackValue: [],
    readFirebase: async () => {
      const db = getRtdb();
      if (!db) throw new Error('RTDB unavailable');
      const snap = await rtdbGet(rtdbRef(db, 'updates'));
      markHealth('firebase', true);
      if (!snap.exists()) return [];
      const val = snap.val() as Record<string, Record<string, unknown> & { expires_at?: string }>;
      return filterActiveUpdates(Object.values(val));
    },
    readSupabase: async () => {
      const rows = await listFromSupabaseProxy<Record<string, unknown> & { expires_at?: string }>('updates');
      return filterActiveUpdates(rows);
    },
  });

  return {
    ...res,
    data: filterActiveUpdates(res.data).sort((a, b) =>
      String(b.created_at || '').localeCompare(String(a.created_at || '')),
    ),
  };
}

// ---------- Hard Delete (Permanently Purges ALL 3 Locations) ----------
export interface HardDeleteResult {
  ok: boolean;
  targetType: 'message' | 'media' | 'update' | 'account';
  deletedDb: boolean;
  deletedRtdb: boolean;
  deletedStorageFiles: number;
  bucket: string;
  errors: string[];
}

async function performHardDelete(payload: Record<string, unknown>): Promise<HardDeleteResult> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/hybrid/hard-delete', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<HardDeleteResult> & { error?: string };
  if (!res.ok && res.status !== 207) {
    throw new Error(data.error || `Hard delete failed (HTTP ${res.status}).`);
  }
  return {
    ok: Boolean(data.ok),
    targetType: (data.targetType as HardDeleteResult['targetType']) || 'message',
    deletedDb: Boolean(data.deletedDb),
    deletedRtdb: Boolean(data.deletedRtdb),
    deletedStorageFiles: Number(data.deletedStorageFiles || 0),
    bucket: data.bucket || SUPABASE_MEDIA_BUCKET,
    errors: Array.isArray(data.errors) ? data.errors : [],
  };
}

export async function hardDeleteMessage(params: {
  chatId: string;
  messageId: string;
  mediaPath?: string | null;
}): Promise<HardDeleteResult> {
  const cleanMediaPath = params.mediaPath ? sanitizeMediaPath(params.mediaPath) : null;
  if (isRtdbConfigured()) {
    void removeFromRtdb('messages', params.messageId, params.chatId).catch(() => {});
  }
  return performHardDelete({
    targetType: 'message',
    chatId: params.chatId,
    messageId: params.messageId,
    mediaPath: cleanMediaPath,
  });
}

export async function hardDeleteUpdate(params: {
  updateId: string;
  mediaPath?: string | null;
}): Promise<HardDeleteResult> {
  const cleanMediaPath = params.mediaPath ? sanitizeMediaPath(params.mediaPath) : null;
  if (isRtdbConfigured()) {
    void removeFromRtdb('updates', params.updateId).catch(() => {});
  }
  return performHardDelete({
    targetType: 'update',
    updateId: params.updateId,
    mediaPath: cleanMediaPath,
  });
}

export async function hardDeleteMedia(mediaPath: string): Promise<HardDeleteResult> {
  const clean = sanitizeMediaPath(mediaPath);
  if (!clean) throw new Error('Invalid media path.');
  return performHardDelete({
    targetType: 'media',
    mediaPath: clean,
  });
}

export async function hardDeleteAccount(uid?: string): Promise<HardDeleteResult> {
  return performHardDelete({
    targetType: 'account',
    uid: uid || auth.currentUser?.uid,
  });
}

// Automatically flush queued failover writes whenever the browser reconnects
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    void flushPendingSyncQueue();
  });
}

export const dataService = {
  getHybridHealth,
  isRtdbConfigured,
  isSupabaseConfigured,
  uploadMediaToSupabase,
  saveUser,
  saveChat,
  saveMessage,
  saveUpdate,
  getMessages,
  getUserChats,
  getActiveUpdates,
  hardDeleteMessage,
  hardDeleteUpdate,
  hardDeleteMedia,
  hardDeleteAccount,
  flushPendingSyncQueue,
};
