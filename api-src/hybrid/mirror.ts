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
  formatSupabaseStorageError,
  getSupabaseAdminClient,
  getSupabaseServerConfig,
  hybridSyncLimiter,
} from '../_supabaseAdmin.js';

const TABLE_CONFLICT_KEYS: Record<string, string> = {
  users: 'id',
  user_private_info: 'uid',
  usernames: 'username_lowercase',
  user_chats: 'id',
  blocks: 'id',
  linked_devices: 'device_id',
  device_pairing_sessions: 'code',
  chats: 'id',
  conversation_participants: 'id',
  messages: 'id',
  updates: 'id',
  calls: 'id',
  communities: 'id',
  community_members: 'id',
  community_channels: 'id',
  channel_messages: 'id',
  reports: 'id',
  admins: 'uid',
  admin_audit_logs: 'id',
  app_config: 'id',
  support_chats: 'owner_uid',
  support_messages: 'id',
  user_consent: 'id',
  data_rights_requests: 'id',
  grievances: 'id',
  phone_index: 'phone_hash',
  feedback: 'id',
  email_logs: 'id',
};

const OWNER_SCOPED_COLUMNS: Record<string, string> = {
  users: 'id',
  user_private_info: 'uid',
  user_chats: 'owner_uid',
  blocks: 'blocker_uid',
  linked_devices: 'owner_uid',
  messages: 'sender_id',
  updates: 'author_uid',
  feedback: 'uid',
  grievances: 'uid',
  data_rights_requests: 'uid',
  user_consent: 'uid',
  support_chats: 'owner_uid',
  support_messages: 'sender_uid',
  email_logs: 'triggered_by_uid',
};

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, hybridSyncLimiter, `hybrid-mirror:${ip}`, 'Too many mirror requests')) {
    return;
  }

  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }

  const cfg = getSupabaseServerConfig();
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    // Graceful no-op so dual-sync never causes user-facing errors when Supabase env vars are pending
    sendJson(res, 200, {
      ok: false,
      configured: false,
      bucket: cfg.bucket,
      syncedCount: 0,
      message: 'Supabase server credentials are not configured yet.',
    });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req, 2 * 1024 * 1024);
  } catch {
    sendJson(res, 413, { error: 'Mirror batch payload is too large.' });
    return;
  }

  const table = typeof body.table === 'string' ? body.table.trim() : '';
  const conflictKey = TABLE_CONFLICT_KEYS[table];
  if (!conflictKey) {
    sendJson(res, 400, { error: `Unsupported mirror table: ${table}` });
    return;
  }

  const rawRecords = Array.isArray(body.records)
    ? body.records
    : body.record && typeof body.record === 'object'
      ? [body.record]
      : [];

  if (rawRecords.length === 0) {
    sendJson(res, 200, { ok: true, configured: true, table, syncedCount: 0 });
    return;
  }
  if (rawRecords.length > 200) {
    sendJson(res, 400, { error: 'Maximum 200 records per mirror batch.' });
    return;
  }

  const admin = isCallerAdmin(decoded);
  const ownerCol = OWNER_SCOPED_COLUMNS[table];

  // Non-admins can only mirror their own rows in owner-scoped tables
  if (!admin && !ownerCol) {
    sendJson(res, 403, { error: 'Administrator privileges required to mirror this table.' });
    return;
  }

  const sanitized: Record<string, unknown>[] = [];
  for (const raw of rawRecords) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const row = { ...(raw as Record<string, unknown>) };
    if (row[conflictKey] === undefined || row[conflictKey] === null || String(row[conflictKey]).trim() === '') {
      continue;
    }
    if (!admin && ownerCol) {
      if (row[ownerCol] !== decoded.uid) {
        continue;
      }
    }
    sanitized.push(row);
  }

  if (sanitized.length === 0) {
    sendJson(res, 200, { ok: true, configured: true, table, syncedCount: 0 });
    return;
  }

  const { error } = await supabase
    .from(table)
    .upsert(sanitized, { onConflict: conflictKey });

  if (error) {
    const rawErr = [error.message, error.details, error.hint, error.code]
      .filter((v) => typeof v === 'string' && v.trim().length > 0)
      .join(' — ');
    sendJson(res, 200, {
      ok: false,
      configured: true,
      table,
      syncedCount: 0,
      error: formatSupabaseStorageError(rawErr, 'Supabase mirror failed.'),
    });
    return;
  }

  sendJson(res, 200, {
    ok: true,
    configured: true,
    table,
    syncedCount: sanitized.length,
  });
}
