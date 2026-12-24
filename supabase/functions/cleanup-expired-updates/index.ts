// Supabase Edge Function: cleanup-expired-updates
// Permanently deletes expired updates (expires_at <= now()) from ALL 3 places:
//   1. Supabase Storage (`haxchat-media` bucket)
//   2. Firebase Realtime Database (`/updates/{id}`)
//   3. Supabase PostgreSQL (`public.updates`)
//
// Required Edge Function Secrets (set via `supabase secrets set`):
//   SUPABASE_URL
//   SUPABASE_SECRET_KEY       (or SUPABASE_SERVICE_ROLE_KEY)
//   SUPABASE_MEDIA_BUCKET     (defaults to "haxchat-media")
//   FIREBASE_DATABASE_URL     (e.g. https://haxchat-855fb-default-rtdb.firebaseio.com)
//   FIREBASE_DATABASE_AUTH_SECRET (optional RTDB auth token / secret)
//   CRON_SECRET               (shared secret checked on Authorization header)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

function sanitizeStoragePath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/^\/+/, '');
  if (!trimmed || trimmed.length > 512) return null;
  if (trimmed.includes('..') || trimmed.includes('\\') || trimmed.includes('\0')) return null;
  return trimmed;
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const expectedSecret = (Deno.env.get('CRON_SECRET') || '').trim();
  const authHeader = req.headers.get('authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const headerSecret = (req.headers.get('x-cron-secret') || '').trim();
  const provided = bearer || headerSecret;

  if (!expectedSecret || !provided || !timingSafeEqual(expectedSecret, provided)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').trim();
  const supabaseKey = (
    Deno.env.get('SUPABASE_SECRET_KEY') ||
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ||
    ''
  ).trim();
  const bucket = (Deno.env.get('SUPABASE_MEDIA_BUCKET') || 'haxchat-media').trim();
  const rtdbUrl = (Deno.env.get('FIREBASE_DATABASE_URL') || '').trim().replace(/\/+$/, '');
  const rtdbSecret = (Deno.env.get('FIREBASE_DATABASE_AUTH_SECRET') || '').trim();

  if (!supabaseUrl || !supabaseKey) {
    return new Response(JSON.stringify({ error: 'Missing Supabase server credentials' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const nowIso = new Date().toISOString();
  const errors: string[] = [];
  const storagePathsToDelete = new Set<string>();
  const updateIdsToDelete = new Set<string>();

  // 1. Query expired updates from Supabase PostgreSQL
  const { data: expiredRows, error: queryErr } = await supabase
    .from('updates')
    .select('id, media_path, audio_path, expires_at')
    .lte('expires_at', nowIso)
    .limit(200);

  if (queryErr) {
    errors.push(`Supabase query failed: ${queryErr.message}`);
  } else {
    for (const row of expiredRows || []) {
      if (row.id) updateIdsToDelete.add(String(row.id));
      const mp = sanitizeStoragePath(row.media_path);
      const ap = sanitizeStoragePath(row.audio_path);
      if (mp) storagePathsToDelete.add(mp);
      if (ap) storagePathsToDelete.add(ap);
    }
  }

  // 2. Also scan Firebase RTDB for any updates that expired (in case of prior failover)
  if (rtdbUrl) {
    try {
      const qs = rtdbSecret ? `?auth=${encodeURIComponent(rtdbSecret)}` : '';
      const rtdbRes = await fetch(`${rtdbUrl}/updates.json${qs}`);
      if (rtdbRes.ok) {
        const allUpdates = (await rtdbRes.json()) as Record<string, Record<string, unknown>> | null;
        const nowMs = Date.now();
        if (allUpdates && typeof allUpdates === 'object') {
          for (const [id, item] of Object.entries(allUpdates)) {
            if (!item || typeof item !== 'object') continue;
            const expMs = typeof item.expires_at === 'string'
              ? Date.parse(item.expires_at)
              : typeof item.expires_at === 'number'
                ? item.expires_at
                : 0;
            if (expMs > 0 && expMs <= nowMs) {
              updateIdsToDelete.add(id);
              const mp = sanitizeStoragePath(item.media_path);
              const ap = sanitizeStoragePath(item.audio_path);
              if (mp) storagePathsToDelete.add(mp);
              if (ap) storagePathsToDelete.add(ap);
            }
          }
        }
      } else {
        errors.push(`Firebase RTDB scan returned HTTP ${rtdbRes.status}`);
      }
    } catch (err) {
      errors.push(`Firebase RTDB scan failed: ${String(err)}`);
    }
  }

  // 3. Permanently delete media files from Supabase Storage (`haxchat-media`)
  let deletedStorageFiles = 0;
  const pathList = Array.from(storagePathsToDelete);
  if (pathList.length > 0) {
    const { data: removed, error: storageErr } = await supabase.storage
      .from(bucket)
      .remove(pathList);
    if (storageErr) {
      errors.push(`Storage remove failed: ${storageErr.message}`);
    } else {
      deletedStorageFiles = removed?.length ?? pathList.length;
    }
  }

  // 4. Delete expired records from Firebase RTDB
  let deletedRtdbCount = 0;
  const idList = Array.from(updateIdsToDelete);
  if (rtdbUrl && idList.length > 0) {
    const qs = rtdbSecret ? `?auth=${encodeURIComponent(rtdbSecret)}` : '';
    const patchPayload: Record<string, null> = {};
    for (const id of idList) patchPayload[id] = null;
    try {
      const delRes = await fetch(`${rtdbUrl}/updates.json${qs}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patchPayload),
      });
      if (delRes.ok) {
        deletedRtdbCount = idList.length;
      } else {
        errors.push(`Firebase RTDB delete returned HTTP ${delRes.status}`);
      }
    } catch (err) {
      errors.push(`Firebase RTDB delete failed: ${String(err)}`);
    }
  }

  // 5. Hard delete rows from Supabase PostgreSQL
  let deletedDbCount = 0;
  if (idList.length > 0) {
    const { error: delErr } = await supabase
      .from('updates')
      .delete()
      .in('id', idList);
    if (delErr) {
      errors.push(`Supabase delete failed: ${delErr.message}`);
    } else {
      deletedDbCount = idList.length;
    }
  }

  return new Response(
    JSON.stringify({
      ok: errors.length === 0,
      checkedAt: nowIso,
      deletedDbCount,
      deletedRtdbCount,
      deletedStorageFiles,
      errors,
    }),
    {
      status: errors.length > 0 && deletedDbCount === 0 && deletedRtdbCount === 0 ? 500 : 200,
      headers: { 'Content-Type': 'application/json' },
    },
  );
});
