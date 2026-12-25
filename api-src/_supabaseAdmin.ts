import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { SlidingWindowLimiter } from './_limiter.js';

export const HYBRID_MEDIA_BUCKET_DEFAULT = 'haxchat-media';

export const hybridSyncLimiter = new SlidingWindowLimiter(120, 60_000);
export const hybridDeleteLimiter = new SlidingWindowLimiter(30, 60_000);
export const mediaUploadLimiter = new SlidingWindowLimiter(40, 60_000);
export const cronCleanupLimiter = new SlidingWindowLimiter(10, 60_000);

export const ALLOWED_MEDIA_MIME_PREFIXES = ['image/', 'video/', 'audio/'] as const;
export const ALLOWED_EXACT_MEDIA_MIMES = new Set(['application/pdf']);
export const BLOCKED_MEDIA_MIMES = new Set(['image/svg+xml', 'text/html', 'application/javascript']);

function cleanEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  let val = raw.trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1).trim();
  }
  return val.replace(/[\r\n]+/g, '');
}

export function formatSupabaseStorageError(rawMessage: string | undefined, fallback: string): string {
  const msg = (rawMessage || '').trim();
  if (/forbidden use of secret api key in browser/i.test(msg)) {
    return 'Supabase blocked a secret API key used with a browser User-Agent. Ensure SUPABASE_SECRET_KEY is only used server-side and VITE_SUPABASE_PUBLISHABLE_KEY is used in the browser.';
  }
  if (/headers must have required property 'authorization'/i.test(msg)) {
    return `Supabase Storage requires an Authorization header (${msg}). Verify SUPABASE_SECRET_KEY in Vercel is a valid secret key (sb_secret_...) or legacy service_role JWT (eyJ...) for this exact project, then redeploy.`;
  }
  if (/invalid compact jws|invalid jwt|jws|signature verification failed|unregistered api key|invalid api key/i.test(msg)) {
    return `Supabase rejected SUPABASE_SECRET_KEY (${msg}). The key in Vercel does not match this project or is invalid/revoked — copy the active Secret key (sb_secret_...) or Legacy service_role JWT (eyJ...) from Supabase Dashboard → Settings → API Keys for the exact same project as SUPABASE_URL (no quotes/spaces), then redeploy.`;
  }
  return msg || fallback;
}

export interface SupabaseKeyCandidate {
  name: string;
  value: string;
  format: SupabaseKeyFormat;
}

export function getSupabaseAdminKeyCandidates(): SupabaseKeyCandidate[] {
  const entries: Array<[string, string | undefined]> = [
    ['HAXCHAT_SUPABASE_SERVICE_ROLE_KEY', process.env.HAXCHAT_SUPABASE_SERVICE_ROLE_KEY],
    ['SUPABASE_SERVICE_ROLE_KEY', process.env.SUPABASE_SERVICE_ROLE_KEY],
    ['HAXCHAT_SUPABASE_SECRET_KEY', process.env.HAXCHAT_SUPABASE_SECRET_KEY],
    ['SUPABASE_SECRET_KEY', process.env.SUPABASE_SECRET_KEY],
  ];
  const seen = new Set<string>();
  const out: SupabaseKeyCandidate[] = [];
  for (const [name, raw] of entries) {
    const value = cleanEnvValue(raw);
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push({ name, value, format: detectSupabaseKeyFormat(value) });
  }
  return out;
}

export function getSupabaseServerConfig() {
  const url = cleanEnvValue(
    process.env.HAXCHAT_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL,
  ).replace(/\/+$/, '');
  const candidates = getSupabaseAdminKeyCandidates();
  const primary = candidates[0];
  const secretKey = primary?.value || '';
  const secretKeySource = primary?.name || 'missing';
  const bucket = cleanEnvValue(
    process.env.SUPABASE_MEDIA_BUCKET ||
    process.env.SUPABASE_BUCKET ||
    process.env.HAXCHAT_SUPABASE_MEDIA_BUCKET ||
    process.env.HAXCHAT_SUPABASE_BUCKET ||
    process.env.VITE_SUPABASE_MEDIA_BUCKET ||
    process.env.VITE_SUPABASE_BUCKET ||
    HYBRID_MEDIA_BUCKET_DEFAULT,
  );
  const rtdbUrl = cleanEnvValue(process.env.FIREBASE_DATABASE_URL || process.env.VITE_FIREBASE_DATABASE_URL).replace(/\/+$/, '');
  const rtdbAuthSecret = cleanEnvValue(process.env.FIREBASE_DATABASE_AUTH_SECRET);

  return {
    supabaseConfigured: Boolean(url && secretKey),
    supabaseUrl: url,
    supabaseSecretKey: secretKey,
    secretKeySource,
    bucket,
    rtdbConfigured: Boolean(rtdbUrl),
    rtdbUrl,
    rtdbAuthSecret,
  };
}

export type SupabaseKeyFormat = 'missing' | 'legacy_jwt' | 'sb_secret' | 'sb_publishable' | 'other';

export function detectSupabaseKeyFormat(key: string): SupabaseKeyFormat {
  if (!key) return 'missing';
  if (key.startsWith('sb_secret_')) return 'sb_secret';
  if (key.startsWith('sb_publishable_')) return 'sb_publishable';
  if (/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)) return 'legacy_jwt';
  return 'other';
}

export function isSupabaseKeyRejectedError(rawMessage: string | undefined): boolean {
  const msg = (rawMessage || '').trim();
  return /invalid compact jws|invalid jwt|jws|signature verification failed|unregistered api key|invalid api key|must have required property 'authorization'/i.test(msg);
}

let cachedClient: SupabaseClient | null = null;
let cachedKey = '';
let verifiedKeyValue = '';
let verifiedKeySource = '';

function buildAdminClient(url: string, key: string): SupabaseClient {
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Server-only Supabase Admin Client.
 * Prefers Vercel Marketplace integration vars (`HAXCHAT_SUPABASE_SERVICE_ROLE_KEY`,
 * `HAXCHAT_SUPABASE_SECRET_KEY`) over manual fallbacks (`SUPABASE_SECRET_KEY`).
 * NEVER import this module from frontend src/ code.
 */
export function getSupabaseAdminClient(): SupabaseClient | null {
  const cfg = getSupabaseServerConfig();
  if (!cfg.supabaseConfigured) return null;
  const activeKey =
    verifiedKeyValue && getSupabaseAdminKeyCandidates().some((c) => c.value === verifiedKeyValue)
      ? verifiedKeyValue
      : cfg.supabaseSecretKey;
  const cacheSignature = `${cfg.supabaseUrl}|${activeKey.slice(0, 12)}|${activeKey.length}`;
  if (!cachedClient || cachedKey !== cacheSignature) {
    cachedClient = buildAdminClient(cfg.supabaseUrl, activeKey);
    cachedKey = cacheSignature;
  }
  return cachedClient;
}

export function getActiveSupabaseKeyMeta(): { source: string; format: SupabaseKeyFormat } {
  const cfg = getSupabaseServerConfig();
  if (verifiedKeyValue && verifiedKeySource) {
    return { source: verifiedKeySource, format: detectSupabaseKeyFormat(verifiedKeyValue) };
  }
  return { source: cfg.secretKeySource, format: detectSupabaseKeyFormat(cfg.supabaseSecretKey) };
}

/**
 * Verifies bucket access and automatically tries fallback server key env vars
 * (e.g. HAXCHAT_SUPABASE_SERVICE_ROLE_KEY -> HAXCHAT_SUPABASE_SECRET_KEY -> SUPABASE_SECRET_KEY)
 * if the primary key is rejected by Supabase.
 */
export async function resolveWorkingSupabaseClient(
  bucketName: string,
): Promise<{
  ok: boolean;
  client: SupabaseClient | null;
  keySource: string;
  keyFormat: SupabaseKeyFormat;
  created: boolean;
  error?: string;
}> {
  const cfg = getSupabaseServerConfig();
  const candidates = getSupabaseAdminKeyCandidates();
  if (!cfg.supabaseUrl || candidates.length === 0) {
    return {
      ok: false,
      client: null,
      keySource: 'missing',
      keyFormat: 'missing',
      created: false,
      error: 'Missing SUPABASE_URL / HAXCHAT_SUPABASE_URL or server secret key.',
    };
  }

  // Try previously verified key first when still present in env
  const ordered = verifiedKeyValue
    ? [
        ...candidates.filter((c) => c.value === verifiedKeyValue),
        ...candidates.filter((c) => c.value !== verifiedKeyValue),
      ]
    : candidates;

  let lastError = 'Unable to verify or create storage bucket.';
  let lastCandidate = ordered[0];

  for (const cand of ordered) {
    lastCandidate = cand;
    if (cand.format === 'sb_publishable') {
      lastError = `${cand.name} is a publishable key (sb_publishable_...). Use a service_role JWT (eyJ...) or secret key (sb_secret_...).`;
      continue;
    }
    const client = buildAdminClient(cfg.supabaseUrl, cand.value);
    const check = await ensureStorageBucketExists(client, bucketName);
    if (check.ok) {
      verifiedKeyValue = cand.value;
      verifiedKeySource = cand.name;
      cachedClient = client;
      cachedKey = `${cfg.supabaseUrl}|${cand.value.slice(0, 12)}|${cand.value.length}`;
      return {
        ok: true,
        client,
        keySource: cand.name,
        keyFormat: cand.format,
        created: check.created,
      };
    }
    lastError = check.error || lastError;
    if (!isSupabaseKeyRejectedError(check.error)) {
      // Non-auth failure (e.g., network/quota) — still cache this client and return error
      return {
        ok: false,
        client,
        keySource: cand.name,
        keyFormat: cand.format,
        created: false,
        error: lastError,
      };
    }
  }

  return {
    ok: false,
    client: null,
    keySource: lastCandidate.name,
    keyFormat: lastCandidate.format,
    created: false,
    error: lastError,
  };
}

const HYBRID_MEDIA_ALLOWED_MIMES = [
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif',
  'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp',
  'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'audio/wav',
  'application/pdf',
];

/**
 * Ensures the configured Supabase Storage bucket (default: `haxchat-media`) exists.
 * Safe & idempotent: returns ok:true if it already exists or creates it automatically
 * using the server-only secret/service_role key.
 */
export async function ensureStorageBucketExists(
  supabase: SupabaseClient,
  bucketName: string,
): Promise<{ ok: boolean; created: boolean; error?: string }> {
  try {
    const { data: buckets, error: listErr } = await supabase.storage.listBuckets();
    if (listErr) {
      return {
        ok: false,
        created: false,
        error: formatSupabaseStorageError(listErr.message, 'Unable to list Supabase Storage buckets.'),
      };
    }
    const existingBucket = Array.isArray(buckets)
      ? buckets.find((b) => b.name === bucketName || b.id === bucketName)
      : undefined;
    if (existingBucket) {
      const mimes = Array.isArray(existingBucket.allowed_mime_types) ? existingBucket.allowed_mime_types : null;
      const missingVideoMime = Boolean(mimes && !mimes.includes('video/quicktime'));
      if (existingBucket.public !== true || missingVideoMime) {
        const { error: updateErr } = await supabase.storage.updateBucket(bucketName, {
          public: true,
          fileSizeLimit: 52428800,
          allowedMimeTypes: HYBRID_MEDIA_ALLOWED_MIMES,
        });
        if (updateErr) {
          console.warn('[SUPABASE BUCKET UPDATE WARN]', bucketName, updateErr.message);
        }
      }
      return { ok: true, created: false };
    }
    const { error: createErr } = await supabase.storage.createBucket(bucketName, {
      public: true,
      fileSizeLimit: 52428800,
      allowedMimeTypes: HYBRID_MEDIA_ALLOWED_MIMES,
    });
    if (createErr) {
      if (/already exists|duplicate/i.test(createErr.message)) {
        return { ok: true, created: false };
      }
      return {
        ok: false,
        created: false,
        error: formatSupabaseStorageError(createErr.message, `Unable to create bucket "${bucketName}".`),
      };
    }
    return { ok: true, created: true };
  } catch (err) {
    const raw = err instanceof Error ? err.message : '';
    return {
      ok: false,
      created: false,
      error: formatSupabaseStorageError(raw, 'Unable to verify or create storage bucket.'),
    };
  }
}

export function sanitizeStoragePath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/^\/+/, '');
  if (!trimmed || trimmed.length > 512) return null;
  if (trimmed.includes('..') || trimmed.includes('\\') || trimmed.includes('\0')) return null;
  // Block unsafe characters outside standard path segments
  if (!/^[a-zA-Z0-9._\-\/]+$/.test(trimmed)) return null;
  return trimmed;
}

export function sanitizeFileName(raw: string): string {
  const base = raw
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 96);
  return base || `file_${Date.now()}`;
}

export function isSafeMediaMime(mime: string): boolean {
  const clean = (mime || '').toLowerCase().split(';')[0].trim();
  if (!clean || BLOCKED_MEDIA_MIMES.has(clean)) return false;
  if (ALLOWED_EXACT_MEDIA_MIMES.has(clean)) return true;
  return ALLOWED_MEDIA_MIME_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

export function isValidRecordId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{3,128}$/.test(id);
}

export function timingSafeSecretMatch(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function rtdbRequest(
  path: string,
  method: 'GET' | 'PUT' | 'PATCH' | 'DELETE',
  body?: unknown,
): Promise<{ ok: boolean; status: number; data: unknown; error?: string }> {
  const cfg = getSupabaseServerConfig();
  if (!cfg.rtdbConfigured) {
    return { ok: false, status: 503, data: null, error: 'FIREBASE_DATABASE_URL is not configured.' };
  }
  const cleanPath = path.replace(/^\/+/, '').replace(/\.json$/, '');
  const authQs = cfg.rtdbAuthSecret ? `?auth=${encodeURIComponent(cfg.rtdbAuthSecret)}` : '';
  const url = `${cfg.rtdbUrl}/${cleanPath}.json${authQs}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return {
      ok: res.ok,
      status: res.status,
      data: parsed,
      error: res.ok ? undefined : `RTDB HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err instanceof Error ? err.message : 'RTDB request failed.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function deleteStorageObjects(paths: string[]): Promise<{ deleted: number; errors: string[] }> {
  const cleanPaths = Array.from(
    new Set(paths.map((p) => sanitizeStoragePath(p)).filter((p): p is string => Boolean(p))),
  );
  if (cleanPaths.length === 0) return { deleted: 0, errors: [] };

  const cfg = getSupabaseServerConfig();
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return { deleted: 0, errors: ['Supabase Storage admin client is not configured.'] };
  }

  const { data, error } = await supabase.storage.from(cfg.bucket).remove(cleanPaths);
  if (error) {
    return { deleted: 0, errors: [`Storage remove failed: ${error.message}`] };
  }
  return { deleted: data?.length ?? cleanPaths.length, errors: [] };
}

export interface CleanupSummary {
  ok: boolean;
  checkedAt: string;
  deletedDbCount: number;
  deletedRtdbCount: number;
  deletedStorageFiles: number;
  errors: string[];
}

/**
 * Finds all updates/stories with expires_at <= now() and permanently removes them from:
 *   1. Supabase Storage (`haxchat-media`)
 *   2. Firebase Realtime Database (`/updates/{id}`)
 *   3. Supabase PostgreSQL (`public.updates`)
 */
export async function cleanupExpiredUpdates(): Promise<CleanupSummary> {
  const cfg = getSupabaseServerConfig();
  const supabase = getSupabaseAdminClient();
  const checkedAt = new Date().toISOString();
  const nowMs = Date.now();

  const errors: string[] = [];
  const updateIds = new Set<string>();
  const storagePaths = new Set<string>();

  if (supabase) {
    const { data, error } = await supabase
      .from('updates')
      .select('id, media_path, audio_path, expires_at')
      .lte('expires_at', checkedAt)
      .limit(200);

    if (error) {
      errors.push(`Supabase expired query failed: ${error.message}`);
    } else {
      for (const row of data || []) {
        if (row.id) updateIds.add(String(row.id));
        const mp = sanitizeStoragePath(row.media_path);
        const ap = sanitizeStoragePath(row.audio_path);
        if (mp) storagePaths.add(mp);
        if (ap) storagePaths.add(ap);
      }
    }
  } else {
    errors.push('Supabase server credentials are not configured.');
  }

  if (cfg.rtdbConfigured) {
    const rtdbScan = await rtdbRequest('updates', 'GET');
    if (rtdbScan.ok && rtdbScan.data && typeof rtdbScan.data === 'object') {
      for (const [id, record] of Object.entries(rtdbScan.data as Record<string, Record<string, unknown>>)) {
        if (!record || typeof record !== 'object') continue;
        const expMs =
          typeof record.expires_at === 'string'
            ? Date.parse(record.expires_at)
            : typeof record.expires_at === 'number'
              ? record.expires_at
              : 0;
        if (expMs > 0 && expMs <= nowMs) {
          updateIds.add(id);
          const mp = sanitizeStoragePath(record.media_path);
          const ap = sanitizeStoragePath(record.audio_path);
          if (mp) storagePaths.add(mp);
          if (ap) storagePaths.add(ap);
        }
      }
    } else if (!rtdbScan.ok) {
      errors.push(rtdbScan.error || 'Firebase RTDB expired scan failed.');
    }
  }

  // 1. Delete files from Supabase Storage (`haxchat-media`)
  let deletedStorageFiles = 0;
  if (storagePaths.size > 0 && supabase) {
    const res = await deleteStorageObjects(Array.from(storagePaths));
    deletedStorageFiles = res.deleted;
    errors.push(...res.errors);
  }

  // 2. Delete records from Firebase Realtime Database
  let deletedRtdbCount = 0;
  const ids = Array.from(updateIds);
  if (ids.length > 0 && cfg.rtdbConfigured) {
    const patchBody: Record<string, null> = {};
    for (const id of ids) patchBody[id] = null;
    const rtdbDel = await rtdbRequest('updates', 'PATCH', patchBody);
    if (rtdbDel.ok) {
      deletedRtdbCount = ids.length;
    } else {
      errors.push(rtdbDel.error || 'Firebase RTDB update deletion failed.');
    }
  }

  // 3. Hard delete rows from Supabase PostgreSQL
  let deletedDbCount = 0;
  if (ids.length > 0 && supabase) {
    const { error } = await supabase.from('updates').delete().in('id', ids);
    if (error) {
      errors.push(`Supabase update delete failed: ${error.message}`);
    } else {
      deletedDbCount = ids.length;
    }
  }

  return {
    ok: errors.length === 0,
    checkedAt,
    deletedDbCount,
    deletedRtdbCount,
    deletedStorageFiles,
    errors,
  };
}
