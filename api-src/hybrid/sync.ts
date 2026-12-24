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
  getSupabaseAdminClient,
  getSupabaseServerConfig,
  hybridSyncLimiter,
  isValidRecordId,
} from '../_supabaseAdmin.js';

type HybridTable = 'users' | 'chats' | 'messages' | 'updates';
const ALLOWED_TABLES = new Set<HybridTable>(['users', 'chats', 'messages', 'updates']);

function pickAllowedFields(
  table: HybridTable,
  raw: Record<string, unknown>,
  uid: string,
): Record<string, unknown> {
  const nowIso = new Date().toISOString();
  if (table === 'users') {
    const out: Record<string, unknown> = {
      id: uid,
      updated_at: nowIso,
    };
    if (typeof raw.username === 'string') out.username = raw.username.trim().slice(0, 40);
    if (typeof raw.display_name === 'string') out.display_name = raw.display_name.trim().slice(0, 80);
    if (typeof raw.email === 'string') out.email = raw.email.trim().slice(0, 254);
    if (typeof raw.photo_url === 'string' || raw.photo_url === null) out.photo_url = raw.photo_url;
    if (typeof raw.photo_path === 'string' || raw.photo_path === null) out.photo_path = raw.photo_path;
    if (typeof raw.bio === 'string') out.bio = raw.bio.slice(0, 500);
    if (typeof raw.fcm_token === 'string' || raw.fcm_token === null) out.fcm_token = raw.fcm_token;
    if (typeof raw.is_online === 'boolean') out.is_online = raw.is_online;
    if (typeof raw.last_seen_at === 'string') out.last_seen_at = raw.last_seen_at;
    if (typeof raw.created_at === 'string') out.created_at = raw.created_at;
    return out;
  }

  if (table === 'chats') {
    const participants = Array.isArray(raw.participants)
      ? Array.from(new Set(raw.participants.filter((p): p is string => typeof p === 'string' && p.length > 0)))
      : [uid];
    if (!participants.includes(uid)) participants.push(uid);
    return {
      id: raw.id,
      participants,
      created_by: typeof raw.created_by === 'string' && raw.created_by ? raw.created_by : uid,
      is_group: Boolean(raw.is_group),
      title: typeof raw.title === 'string' ? raw.title.slice(0, 120) : null,
      photo_url: typeof raw.photo_url === 'string' ? raw.photo_url : null,
      photo_path: typeof raw.photo_path === 'string' ? raw.photo_path : null,
      last_message_text: typeof raw.last_message_text === 'string' ? raw.last_message_text.slice(0, 500) : null,
      last_message_sender_id: typeof raw.last_message_sender_id === 'string' ? raw.last_message_sender_id : null,
      last_message_type: typeof raw.last_message_type === 'string' ? raw.last_message_type : 'text',
      last_message_at: typeof raw.last_message_at === 'string' ? raw.last_message_at : nowIso,
      created_at: typeof raw.created_at === 'string' ? raw.created_at : nowIso,
      updated_at: nowIso,
    };
  }

  if (table === 'messages') {
    const allowedTypes = new Set(['text', 'image', 'video', 'audio', 'voice', 'gif', 'document', 'system']);
    const msgType = typeof raw.message_type === 'string' && allowedTypes.has(raw.message_type)
      ? raw.message_type
      : 'text';
    return {
      id: raw.id,
      chat_id: raw.chat_id,
      sender_id: uid,
      message_type: msgType,
      text: typeof raw.text === 'string' ? raw.text.slice(0, 5000) : '',
      media_url: typeof raw.media_url === 'string' ? raw.media_url : null,
      media_path: typeof raw.media_path === 'string' ? raw.media_path : null,
      media_mime: typeof raw.media_mime === 'string' ? raw.media_mime.slice(0, 120) : null,
      media_size: typeof raw.media_size === 'number' && Number.isFinite(raw.media_size) ? raw.media_size : null,
      reply_to: raw.reply_to && typeof raw.reply_to === 'object' ? raw.reply_to : null,
      reactions: raw.reactions && typeof raw.reactions === 'object' ? raw.reactions : {},
      edited: Boolean(raw.edited),
      created_at: typeof raw.created_at === 'string' ? raw.created_at : nowIso,
      updated_at: nowIso,
    };
  }

  // Updates (Stories/Status): strictly enforce 24-hour TTL
  const createdMs = typeof raw.created_at === 'string' && Number.isFinite(Date.parse(raw.created_at))
    ? Date.parse(raw.created_at)
    : Date.now();
  const createdAt = new Date(createdMs).toISOString();
  const maxExpiryMs = createdMs + 24 * 60 * 60 * 1000;
  const parsedExp = typeof raw.expires_at === 'string' ? Date.parse(raw.expires_at) : NaN;
  const expiresAt = new Date(
    Number.isFinite(parsedExp) && parsedExp > createdMs && parsedExp <= maxExpiryMs
      ? parsedExp
      : maxExpiryMs,
  ).toISOString();

  const allowedStoryTypes = new Set(['text', 'image', 'video', 'audio']);
  const storyType = typeof raw.story_type === 'string' && allowedStoryTypes.has(raw.story_type)
    ? raw.story_type
    : 'text';
  const allowedAudiences = new Set(['everyone', 'contacts', 'only_share_with', 'except']);
  const audience = typeof raw.audience === 'string' && allowedAudiences.has(raw.audience)
    ? raw.audience
    : 'everyone';

  return {
    id: raw.id,
    author_uid: uid,
    author_username: typeof raw.author_username === 'string' ? raw.author_username.slice(0, 40) : '',
    author_display_name: typeof raw.author_display_name === 'string' ? raw.author_display_name.slice(0, 80) : '',
    author_photo_url: typeof raw.author_photo_url === 'string' ? raw.author_photo_url : null,
    story_type: storyType,
    text: typeof raw.text === 'string' ? raw.text.slice(0, 2000) : '',
    background_color: typeof raw.background_color === 'string' ? raw.background_color.slice(0, 40) : null,
    media_url: typeof raw.media_url === 'string' ? raw.media_url : null,
    media_path: typeof raw.media_path === 'string' ? raw.media_path : null,
    media_mime: typeof raw.media_mime === 'string' ? raw.media_mime.slice(0, 120) : null,
    media_size: typeof raw.media_size === 'number' && Number.isFinite(raw.media_size) ? raw.media_size : null,
    audio_url: typeof raw.audio_url === 'string' ? raw.audio_url : null,
    audio_path: typeof raw.audio_path === 'string' ? raw.audio_path : null,
    audience,
    allowed_uids: Array.isArray(raw.allowed_uids) ? raw.allowed_uids.filter((x): x is string => typeof x === 'string') : [],
    excluded_uids: Array.isArray(raw.excluded_uids) ? raw.excluded_uids.filter((x): x is string => typeof x === 'string') : [],
    duration_sec: typeof raw.duration_sec === 'number' && Number.isFinite(raw.duration_sec) ? raw.duration_sec : null,
    created_at: createdAt,
    expires_at: expiresAt,
    updated_at: nowIso,
  };
}

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, hybridSyncLimiter, `hybrid-sync:${ip}`, 'Too many sync requests')) {
    return;
  }

  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }

  const cfg = getSupabaseServerConfig();
  if (req.method === 'GET') {
    sendJson(res, 200, {
      supabaseConfigured: cfg.supabaseConfigured,
      rtdbConfigured: cfg.rtdbConfigured,
      bucket: cfg.bucket,
    });
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    sendJson(res, 503, { error: 'Supabase PostgreSQL is not configured on the server.' });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 413, { error: 'Payload too large.' });
    return;
  }

  const action = typeof body.action === 'string' ? body.action.trim() : '';
  const table = typeof body.table === 'string' ? (body.table.trim() as HybridTable) : ('' as HybridTable);
  if (!ALLOWED_TABLES.has(table)) {
    sendJson(res, 400, { error: 'Invalid table name.' });
    return;
  }

  const admin = isCallerAdmin(decoded);

  if (action === 'upsert') {
    const raw = (body.record && typeof body.record === 'object' ? body.record : {}) as Record<string, unknown>;
    if (table !== 'users' && !isValidRecordId(raw.id)) {
      sendJson(res, 400, { error: 'Valid record id is required.' });
      return;
    }
    if (table === 'messages') {
      if (!isValidRecordId(raw.chat_id)) {
        sendJson(res, 400, { error: 'Valid chat_id is required.' });
        return;
      }
      // Ensure caller is a participant of the chat before inserting a message
      const { data: chat } = await supabase
        .from('chats')
        .select('participants')
        .eq('id', raw.chat_id)
        .maybeSingle();
      if (chat && Array.isArray(chat.participants) && !chat.participants.includes(decoded.uid) && !admin) {
        sendJson(res, 403, { error: 'Not a participant in this chat.' });
        return;
      }
    }

    const sanitized = pickAllowedFields(table, raw, decoded.uid);
    const { data, error } = await supabase
      .from(table)
      .upsert(sanitized, { onConflict: 'id' })
      .select()
      .single();

    if (error) {
      sendJson(res, 502, { error: error.message });
      return;
    }
    sendJson(res, 200, { ok: true, table, record: data });
    return;
  }

  if (action === 'get') {
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!isValidRecordId(id)) {
      sendJson(res, 400, { error: 'Valid id is required.' });
      return;
    }
    const query = supabase.from(table).select('*').eq('id', id);
    if (table === 'updates') {
      query.gt('expires_at', new Date().toISOString());
    }
    const { data, error } = await query.maybeSingle();
    if (error) {
      sendJson(res, 502, { error: error.message });
      return;
    }
    if (!data) {
      sendJson(res, 404, { error: 'Record not found.' });
      return;
    }
    if (table === 'chats' && Array.isArray(data.participants) && !data.participants.includes(decoded.uid) && !admin) {
      sendJson(res, 403, { error: 'Access denied.' });
      return;
    }
    sendJson(res, 200, { ok: true, record: data });
    return;
  }

  if (action === 'list') {
    const limitNum = Math.min(200, Math.max(1, Number(body.limit || 50)));
    if (table === 'users') {
      const { data, error } = await supabase
        .from('users')
        .select('id, username, display_name, photo_url, bio, is_online, last_seen_at, created_at, updated_at')
        .order('updated_at', { ascending: false })
        .limit(limitNum);
      if (error) {
        sendJson(res, 502, { error: error.message });
        return;
      }
      sendJson(res, 200, { ok: true, records: data || [] });
      return;
    }

    if (table === 'chats') {
      const { data, error } = await supabase
        .from('chats')
        .select('*')
        .contains('participants', [decoded.uid])
        .order('updated_at', { ascending: false })
        .limit(limitNum);
      if (error) {
        sendJson(res, 502, { error: error.message });
        return;
      }
      sendJson(res, 200, { ok: true, records: data || [] });
      return;
    }

    if (table === 'messages') {
      const chatId = typeof body.chat_id === 'string' ? body.chat_id.trim() : '';
      if (!isValidRecordId(chatId)) {
        sendJson(res, 400, { error: 'Valid chat_id is required.' });
        return;
      }
      const { data: chat } = await supabase
        .from('chats')
        .select('participants')
        .eq('id', chatId)
        .maybeSingle();
      if (!chat || (!chat.participants?.includes(decoded.uid) && !admin)) {
        sendJson(res, 403, { error: 'Not a participant in this chat.' });
        return;
      }
      const { data, error } = await supabase
        .from('messages')
        .select('*')
        .eq('chat_id', chatId)
        .order('created_at', { ascending: true })
        .limit(limitNum);
      if (error) {
        sendJson(res, 502, { error: error.message });
        return;
      }
      sendJson(res, 200, { ok: true, records: data || [] });
      return;
    }

    // updates: strictly return ONLY active (non-expired) records where expires_at > now()
    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from('updates')
      .select('*')
      .gt('expires_at', nowIso)
      .order('created_at', { ascending: false })
      .limit(limitNum);
    if (error) {
      sendJson(res, 502, { error: error.message });
      return;
    }
    const visible = (data || []).filter((row) => {
      if (admin || row.author_uid === decoded.uid) return true;
      if (row.audience === 'everyone') return true;
      if (row.audience === 'only_share_with') {
        return Array.isArray(row.allowed_uids) && row.allowed_uids.includes(decoded.uid);
      }
      return !(Array.isArray(row.excluded_uids) && row.excluded_uids.includes(decoded.uid));
    });
    sendJson(res, 200, { ok: true, records: visible });
    return;
  }

  sendJson(res, 400, { error: 'Unsupported sync action.' });
}
