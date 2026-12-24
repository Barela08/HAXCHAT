import {
  checkRateLimitOrReject,
  extractClientIp,
  isCallerAdmin,
  sendJson,
  verifyBearerToken,
  type NodeLikeReq,
  type NodeLikeRes,
} from '../_shared.js';
import {
  formatSupabaseStorageError,
  getSupabaseServerConfig,
  hybridSyncLimiter,
  resolveWorkingSupabaseClient,
} from '../_supabaseAdmin.js';

export const MIRRORED_TABLES = [
  'users',
  'user_private_info',
  'usernames',
  'user_chats',
  'blocks',
  'linked_devices',
  'device_pairing_sessions',
  'chats',
  'conversation_participants',
  'messages',
  'updates',
  'calls',
  'communities',
  'community_members',
  'community_channels',
  'channel_messages',
  'reports',
  'admins',
  'admin_audit_logs',
  'app_config',
  'support_chats',
  'support_messages',
  'user_consent',
  'data_rights_requests',
  'grievances',
  'phone_index',
  'feedback',
  'email_logs',
] as const;

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, hybridSyncLimiter, `hybrid-status:${ip}`, 'Too many status checks')) {
    return;
  }

  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }

  const cfg = getSupabaseServerConfig();
  const admin = isCallerAdmin(decoded);
  const missingEnv: string[] = [];
  if (!cfg.supabaseUrl) missingEnv.push('SUPABASE_URL (or HAXCHAT_SUPABASE_URL)');
  if (!cfg.supabaseSecretKey) missingEnv.push('SUPABASE_SECRET_KEY (or HAXCHAT_SUPABASE_SERVICE_ROLE_KEY)');

  const counts: Record<string, number | null> = {};
  const tableErrors: Record<string, string> = {};
  let storageAccessible = false;
  let storageError: string | null = null;
  let activeKeySource = cfg.secretKeySource;
  let activeKeyFormat: string = cfg.supabaseSecretKey ? 'unknown' : 'missing';

  if (admin && cfg.supabaseConfigured) {
    const resolved = await resolveWorkingSupabaseClient(cfg.bucket);
    storageAccessible = resolved.ok;
    storageError = resolved.ok ? null : resolved.error || 'Bucket check failed';
    activeKeySource = resolved.keySource;
    activeKeyFormat = resolved.keyFormat;
    const supabase = resolved.client;

    if (supabase) {
      await Promise.all(
        MIRRORED_TABLES.map(async (table) => {
          try {
            const { count, error } = await supabase
              .from(table)
              .select('*', { count: 'exact', head: false })
              .limit(0);
            if (error) {
              counts[table] = null;
              const rawErr = [error.message, error.details, error.hint, error.code]
                .filter((v) => typeof v === 'string' && v.trim().length > 0)
                .join(' — ');
              tableErrors[table] = formatSupabaseStorageError(rawErr, 'Table query failed');
            } else {
              counts[table] = count ?? 0;
            }
          } catch (err) {
            counts[table] = null;
            tableErrors[table] = err instanceof Error ? err.message : 'Table query failed';
          }
        }),
      );
    }
  }

  sendJson(res, 200, {
    supabaseConfigured: cfg.supabaseConfigured,
    secretKeySource: admin ? activeKeySource : undefined,
    secretKeyFormat: admin ? activeKeyFormat : undefined,
    rtdbConfigured: cfg.rtdbConfigured,
    cronConfigured: Boolean(process.env.CRON_SECRET?.trim()),
    bucket: cfg.bucket,
    storageAccessible,
    storageError: admin ? storageError : null,
    missingEnv: admin ? missingEnv : [],
    counts: admin ? counts : {},
    tableErrors: admin ? tableErrors : {},
  });
}
