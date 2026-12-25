import crypto from 'node:crypto';
import {
  checkRateLimitOrReject,
  extractClientIp,
  readJsonBody,
  sendJson,
  verifyBearerToken,
  type NodeLikeReq,
  type NodeLikeRes,
} from '../_shared.js';
import {
  deleteStorageObjects,
  formatSupabaseStorageError,
  getSupabaseAdminClient,
  getSupabaseServerConfig,
  isSafeMediaMime,
  mediaUploadLimiter,
  resolveWorkingSupabaseClient,
  sanitizeFileName,
  sanitizeStoragePath,
} from '../_supabaseAdmin.js';

// Allowed upload folders inside `haxchat-media` bucket
const ALLOWED_FOLDERS = new Set(['messages', 'updates', 'avatars', 'audio', 'documents']);

function isOwnerPath(storagePath: string, uid: string): boolean {
  const parts = storagePath.split('/');
  // Expected format: {folder}/{uid}/{fileName}
  return parts.length >= 3 && ALLOWED_FOLDERS.has(parts[0]) && parts[1] === uid;
}

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, mediaUploadLimiter, `media-upload:${ip}`, 'Too many media requests')) {
    return;
  }

  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }

  const cfg = getSupabaseServerConfig();
  if (!cfg.supabaseConfigured) {
    sendJson(res, 503, {
      error: 'Supabase Storage is not configured on the server (missing HAXCHAT_SUPABASE_URL/SUPABASE_URL or secret key).',
    });
    return;
  }

  // Parse JSON body safely (works with pre-parsed req.body, JSON strings, or raw Node streams)
  let body: Record<string, unknown> = {};
  if (req.method === 'POST' || req.method === 'DELETE') {
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 413, { error: 'Request payload is too large.' });
      return;
    }
  }

  // Delete an owned object from Supabase Storage (`haxchat-media`)
  if (req.method === 'DELETE' || body.action === 'delete') {
    const storagePath = sanitizeStoragePath(body.storagePath ?? body.media_path);
    if (!storagePath || !isOwnerPath(storagePath, decoded.uid)) {
      sendJson(res, 403, { error: 'You can only delete your own media files.' });
      return;
    }
    const delClient = getSupabaseAdminClient();
    if (!delClient) {
      sendJson(res, 503, { error: 'Supabase Storage is not configured.' });
      return;
    }
    const del = await deleteStorageObjects([storagePath]);
    if (del.errors.length > 0) {
      sendJson(res, 502, { error: del.errors[0] });
      return;
    }
    sendJson(res, 200, { deleted: true, storagePath, bucket: cfg.bucket });
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  // Generate a short-lived signed read URL (fallback when a bucket is private or CDN cached a 404)
  if (body.action === 'sign-read') {
    const storagePath = sanitizeStoragePath(body.storagePath ?? body.media_path);
    const isUpdatePath = Boolean(storagePath && storagePath.startsWith('updates/'));
    if (!storagePath || (!isOwnerPath(storagePath, decoded.uid) && !isUpdatePath)) {
      sendJson(res, 403, { error: 'Not authorized to read this media path.' });
      return;
    }
    const resolved = await resolveWorkingSupabaseClient(cfg.bucket);
    if (!resolved.ok || !resolved.client) {
      sendJson(res, 502, { error: resolved.error || 'Supabase Storage unavailable.' });
      return;
    }
    const { data, error } = await resolved.client.storage
      .from(cfg.bucket)
      .createSignedUrl(storagePath, 3600);
    if (error || !data?.signedUrl) {
      sendJson(res, 404, {
        error: formatSupabaseStorageError(error?.message, 'Unable to create signed media URL.'),
      });
      return;
    }
    sendJson(res, 200, { signedUrl: data.signedUrl, bucket: cfg.bucket, storagePath });
    return;
  }

  // Issue a short-lived signed upload URL for direct browser -> Supabase Storage upload.
  // Avoids hitting Vercel's 4.5 MB serverless body limit for videos and audio files.
  const folderRaw = typeof body.folder === 'string' ? body.folder.trim().toLowerCase() : 'messages';
  const folder = ALLOWED_FOLDERS.has(folderRaw) ? folderRaw : 'messages';
  const fileName = sanitizeFileName(typeof body.fileName === 'string' ? body.fileName : 'media.bin');
  const contentType = typeof body.contentType === 'string' ? body.contentType.trim() : 'application/octet-stream';
  const sizeBytes = typeof body.size === 'number' && Number.isFinite(body.size) ? body.size : 0;

  if (!isSafeMediaMime(contentType)) {
    sendJson(res, 400, { error: 'Unsupported media file type. Upload an image, video, audio, or PDF file.' });
    return;
  }
  if (sizeBytes < 0 || sizeBytes > 50 * 1024 * 1024) {
    sendJson(res, 413, { error: 'Media file must be 50 MB or smaller.' });
    return;
  }

  const uniqueId = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  const storagePath = `${folder}/${decoded.uid}/${uniqueId}_${fileName}`;

  const resolved = await resolveWorkingSupabaseClient(cfg.bucket);
  if (!resolved.ok || !resolved.client) {
    console.error('[SUPABASE BUCKET ENSURE ERROR]', resolved.keySource, resolved.error || 'UNKNOWN');
    sendJson(res, 502, {
      error: resolved.error || `Supabase Storage bucket "${cfg.bucket}" is missing and could not be created.`,
    });
    return;
  }
  const supabase = resolved.client;

  const { data: signedData, error: signErr } = await supabase.storage
    .from(cfg.bucket)
    .createSignedUploadUrl(storagePath);

  if (signErr || !signedData?.signedUrl) {
    console.error('[SUPABASE SIGNED UPLOAD ERROR]', signErr?.message || 'UNKNOWN');
    sendJson(res, 502, {
      error: formatSupabaseStorageError(signErr?.message, 'Unable to create Supabase Storage upload URL.'),
    });
    return;
  }

  const { data: pubData } = supabase.storage.from(cfg.bucket).getPublicUrl(storagePath);

  sendJson(res, 200, {
    bucket: cfg.bucket,
    storagePath,
    media_path: storagePath,
    uploadUrl: signedData.signedUrl,
    token: signedData.token,
    publicUrl: pubData.publicUrl,
    media_url: pubData.publicUrl,
    contentType,
  });
}
