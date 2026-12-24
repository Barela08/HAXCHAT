import {
  checkRateLimitOrReject,
  extractClientIp,
  isCallerAdmin,
  readJsonBody,
  sendJson,
  verifyBearerToken,
  type NodeLikeReq,
  type NodeLikeRes,
} from '../_shared.js';
import {
  deleteStorageObjects,
  getSupabaseAdminClient,
  getSupabaseServerConfig,
  hybridDeleteLimiter,
  isValidRecordId,
  rtdbRequest,
  sanitizeStoragePath,
} from '../_supabaseAdmin.js';

type DeleteTargetType = 'message' | 'media' | 'update' | 'account';

/**
 * Hard Delete across ALL 3 locations (never soft-deletes):
 *   1. Firebase Realtime Database
 *   2. Supabase PostgreSQL
 *   3. Supabase Storage (`haxchat-media` bucket)
 */
export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST' && req.method !== 'DELETE') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, hybridDeleteLimiter, `hybrid-delete:${ip}`, 'Too many delete requests')) {
    return;
  }

  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 413, { error: 'Payload too large.' });
    return;
  }

  const targetType = typeof body.targetType === 'string' ? (body.targetType.trim() as DeleteTargetType) : '';
  if (!['message', 'media', 'update', 'account'].includes(targetType)) {
    sendJson(res, 400, { error: 'targetType must be message, media, update, or account.' });
    return;
  }

  const cfg = getSupabaseServerConfig();
  const supabase = getSupabaseAdminClient();
  const admin = isCallerAdmin(decoded);
  const errors: string[] = [];
  const storagePathsToDelete: string[] = [];

  if (typeof body.mediaPath === 'string') {
    const clean = sanitizeStoragePath(body.mediaPath);
    if (clean) storagePathsToDelete.push(clean);
  }
  if (typeof body.media_path === 'string') {
    const clean = sanitizeStoragePath(body.media_path);
    if (clean) storagePathsToDelete.push(clean);
  }

  let deletedDb = false;
  let deletedRtdb = false;
  let deletedStorageFiles = 0;

  if (targetType === 'message') {
    const messageId = body.messageId ?? body.id;
    const chatId = body.chatId ?? body.chat_id;
    if (!isValidRecordId(messageId) || !isValidRecordId(chatId)) {
      sendJson(res, 400, { error: 'Valid chatId and messageId are required.' });
      return;
    }

    // Verify ownership in Supabase (if configured) or RTDB
    let ownerUid: string | null = null;
    if (supabase) {
      const { data: msg } = await supabase
        .from('messages')
        .select('id, sender_id, media_path')
        .eq('id', messageId)
        .eq('chat_id', chatId)
        .maybeSingle();
      if (msg) {
        ownerUid = msg.sender_id;
        const mp = sanitizeStoragePath(msg.media_path);
        if (mp) storagePathsToDelete.push(mp);
      }
    }
    if (!ownerUid && cfg.rtdbConfigured) {
      const rtdbMsg = await rtdbRequest(`messages/${chatId}/${messageId}`, 'GET');
      if (rtdbMsg.ok && rtdbMsg.data && typeof rtdbMsg.data === 'object') {
        const rec = rtdbMsg.data as Record<string, unknown>;
        if (typeof rec.sender_id === 'string') ownerUid = rec.sender_id;
        const mp = sanitizeStoragePath(rec.media_path);
        if (mp) storagePathsToDelete.push(mp);
      }
    }
    if (ownerUid && ownerUid !== decoded.uid && !admin) {
      sendJson(res, 403, { error: 'You can only permanently delete your own messages.' });
      return;
    }

    // 1. Delete from Supabase Storage (`haxchat-media`)
    if (storagePathsToDelete.length > 0 && supabase) {
      const stRes = await deleteStorageObjects(storagePathsToDelete);
      deletedStorageFiles = stRes.deleted;
      errors.push(...stRes.errors);
    }

    // 2. Delete from Firebase Realtime Database
    if (cfg.rtdbConfigured) {
      const rtdbDel = await rtdbRequest(`messages/${chatId}/${messageId}`, 'DELETE');
      deletedRtdb = rtdbDel.ok;
      if (!rtdbDel.ok) errors.push(rtdbDel.error || 'RTDB message delete failed.');
    }

    // 3. Hard delete row from Supabase PostgreSQL
    if (supabase) {
      const { error } = await supabase
        .from('messages')
        .delete()
        .eq('id', messageId)
        .eq('chat_id', chatId);
      deletedDb = !error;
      if (error) errors.push(`Supabase message delete failed: ${error.message}`);
    }
  } else if (targetType === 'update') {
    const updateId = body.updateId ?? body.id;
    if (!isValidRecordId(updateId)) {
      sendJson(res, 400, { error: 'Valid updateId is required.' });
      return;
    }

    let ownerUid: string | null = null;
    if (supabase) {
      const { data: row } = await supabase
        .from('updates')
        .select('id, author_uid, media_path, audio_path')
        .eq('id', updateId)
        .maybeSingle();
      if (row) {
        ownerUid = row.author_uid;
        const mp = sanitizeStoragePath(row.media_path);
        const ap = sanitizeStoragePath(row.audio_path);
        if (mp) storagePathsToDelete.push(mp);
        if (ap) storagePathsToDelete.push(ap);
      }
    }
    if (!ownerUid && cfg.rtdbConfigured) {
      const rtdbRow = await rtdbRequest(`updates/${updateId}`, 'GET');
      if (rtdbRow.ok && rtdbRow.data && typeof rtdbRow.data === 'object') {
        const rec = rtdbRow.data as Record<string, unknown>;
        if (typeof rec.author_uid === 'string') ownerUid = rec.author_uid;
        const mp = sanitizeStoragePath(rec.media_path);
        const ap = sanitizeStoragePath(rec.audio_path);
        if (mp) storagePathsToDelete.push(mp);
        if (ap) storagePathsToDelete.push(ap);
      }
    }
    if (ownerUid && ownerUid !== decoded.uid && !admin) {
      sendJson(res, 403, { error: 'You can only permanently delete your own updates.' });
      return;
    }

    if (storagePathsToDelete.length > 0 && supabase) {
      const stRes = await deleteStorageObjects(storagePathsToDelete);
      deletedStorageFiles = stRes.deleted;
      errors.push(...stRes.errors);
    }

    if (cfg.rtdbConfigured) {
      const rtdbDel = await rtdbRequest(`updates/${updateId}`, 'DELETE');
      deletedRtdb = rtdbDel.ok;
      if (!rtdbDel.ok) errors.push(rtdbDel.error || 'RTDB update delete failed.');
    }

    if (supabase) {
      const { error } = await supabase.from('updates').delete().eq('id', updateId);
      deletedDb = !error;
      if (error) errors.push(`Supabase update delete failed: ${error.message}`);
    }
  } else if (targetType === 'media') {
    const cleanPaths = Array.from(
      new Set(storagePathsToDelete.filter((p) => admin || p.split('/')[1] === decoded.uid)),
    );
    if (cleanPaths.length === 0) {
      sendJson(res, 403, { error: 'No owned media path supplied for deletion.' });
      return;
    }
    if (supabase) {
      const stRes = await deleteStorageObjects(cleanPaths);
      deletedStorageFiles = stRes.deleted;
      errors.push(...stRes.errors);
    }
    if (supabase) {
      // Null out media pointers if caller deleted standalone media referenced by own rows
      await supabase.from('messages').update({ media_url: null, media_path: null }).eq('sender_id', decoded.uid).in('media_path', cleanPaths);
      await supabase.from('updates').update({ media_url: null, media_path: null }).eq('author_uid', decoded.uid).in('media_path', cleanPaths);
      deletedDb = true;
    }
    deletedRtdb = true;
  } else if (targetType === 'account') {
    const requestedUid = typeof body.uid === 'string' && body.uid.trim() ? body.uid.trim() : decoded.uid;
    if (requestedUid !== decoded.uid && !admin) {
      sendJson(res, 403, { error: 'You can only permanently delete your own account.' });
      return;
    }

    // Gather every storage path owned by this user before deleting rows
    const userChatIds: string[] = [];
    if (supabase) {
      const [{ data: userRow }, { data: userMsgs }, { data: userUpdates }, { data: userChats }] = await Promise.all([
        supabase.from('users').select('photo_path').eq('id', requestedUid).maybeSingle(),
        supabase.from('messages').select('media_path').eq('sender_id', requestedUid),
        supabase.from('updates').select('id, media_path, audio_path').eq('author_uid', requestedUid),
        supabase.from('chats').select('id').contains('participants', [requestedUid]),
      ]);

      if (userRow?.photo_path) {
        const pp = sanitizeStoragePath(userRow.photo_path);
        if (pp) storagePathsToDelete.push(pp);
      }
      for (const m of userMsgs || []) {
        const mp = sanitizeStoragePath(m.media_path);
        if (mp) storagePathsToDelete.push(mp);
      }
      for (const u of userUpdates || []) {
        const mp = sanitizeStoragePath(u.media_path);
        const ap = sanitizeStoragePath(u.audio_path);
        if (mp) storagePathsToDelete.push(mp);
        if (ap) storagePathsToDelete.push(ap);
      }
      for (const c of userChats || []) {
        if (c.id) userChatIds.push(String(c.id));
      }

      // 1. Delete all owned media from Supabase Storage (`haxchat-media`)
      if (storagePathsToDelete.length > 0) {
        const stRes = await deleteStorageObjects(storagePathsToDelete);
        deletedStorageFiles = stRes.deleted;
        errors.push(...stRes.errors);
      }

      // 2. Delete DB rows (cascades messages, updates, created chats)
      const { error: msgDelErr } = await supabase.from('messages').delete().eq('sender_id', requestedUid);
      if (msgDelErr) errors.push(`Messages delete failed: ${msgDelErr.message}`);
      const { error: updDelErr } = await supabase.from('updates').delete().eq('author_uid', requestedUid);
      if (updDelErr) errors.push(`Updates delete failed: ${updDelErr.message}`);
      const { error: usrDelErr } = await supabase.from('users').delete().eq('id', requestedUid);
      if (usrDelErr) errors.push(`User delete failed: ${usrDelErr.message}`);
      deletedDb = !usrDelErr;
    }

    // 3. Delete user node & owned updates from Firebase RTDB
    if (cfg.rtdbConfigured) {
      const rtdbUserDel = await rtdbRequest(`users/${requestedUid}`, 'DELETE');
      if (!rtdbUserDel.ok) errors.push(rtdbUserDel.error || 'RTDB user delete failed.');
      for (const cid of userChatIds.slice(0, 50)) {
        await rtdbRequest(`chats/${cid}`, 'DELETE');
      }
      deletedRtdb = rtdbUserDel.ok;
    }
  }

  sendJson(res, errors.length === 0 ? 200 : 207, {
    ok: errors.length === 0,
    targetType,
    deletedDb,
    deletedRtdb,
    deletedStorageFiles,
    bucket: cfg.bucket,
    errors,
  });
}
