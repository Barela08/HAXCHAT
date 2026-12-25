import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  isCallerAdmin,
  readJsonBody,
  sendJson,
  verifyBearerToken,
  type NodeLikeReq,
  type NodeLikeRes,
} from '../_shared.js';
import {
  getSupabaseAdminKeyCandidates,
  getSupabaseServerConfig,
  isSupabaseKeyRejectedError,
} from '../_supabaseAdmin.js';

type SpaceKind = 'community' | 'group' | 'channel';
type JoinMode = 'open' | 'approval';

interface InvitePreviewPayload {
  communityId: string;
  name: string;
  description: string;
  kind: SpaceKind;
  iconColor: string;
  photoURL?: string;
  ownerUid: string;
  isPublic: boolean;
  joinMode: JoinMode;
  inviteCode: string;
  memberCount: number;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;
const VALID_CODE_RE = /^[A-Z0-9]{4,24}$/;

function getCandidateClients(): SupabaseClient[] {
  const cfg = getSupabaseServerConfig();
  if (!cfg.supabaseUrl) return [];
  const candidates = getSupabaseAdminKeyCandidates().filter((c) => c.format !== 'sb_publishable');
  return candidates.map((c) =>
    createClient(cfg.supabaseUrl, c.value, {
      auth: { autoRefreshToken: false, persistSession: false },
    }),
  );
}

function getQueryParam(req: NodeLikeReq, key: string): string {
  const fromQuery = req.query?.[key];
  if (typeof fromQuery === 'string') return fromQuery.trim();
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === 'string') return fromQuery[0].trim();
  try {
    const parsed = new URL(req.url || '/', 'http://localhost');
    return (parsed.searchParams.get(key) || '').trim();
  } catch {
    return '';
  }
}

function sanitizePhotoUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^https?:\/\//i.test(trimmed)) return trimmed.slice(0, 1024);
  if (trimmed.startsWith('data:image/') && trimmed.length <= 24_000) return trimmed;
  return undefined;
}

function normalizeKind(raw: unknown): SpaceKind {
  return raw === 'channel' ? 'channel' : raw === 'community' ? 'community' : 'group';
}

function normalizeJoinMode(raw: unknown): JoinMode {
  return raw === 'approval' ? 'approval' : 'open';
}

function buildConfigId(communityId: string): string {
  return `group_invite:${communityId}`;
}

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');

  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }

  const clients = getCandidateClients();
  if (clients.length === 0) {
    if (req.method === 'GET') {
      sendJson(res, 200, { found: false, configured: false });
      return;
    }
    if (req.method === 'POST') {
      sendJson(res, 200, { ok: false, configured: false });
      return;
    }
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  if (req.method === 'GET') {
    const rawId = getQueryParam(req, 'id');
    const rawCode = getQueryParam(req, 'code').toUpperCase();
    const communityId = VALID_ID_RE.test(rawId) ? rawId : '';
    const inviteCode = VALID_CODE_RE.test(rawCode) ? rawCode : '';

    if (!communityId && !inviteCode) {
      sendJson(res, 400, { error: 'Provide a valid id or code parameter.' });
      return;
    }

    for (const client of clients) {
      try {
        let preview: InvitePreviewPayload | null = null;

        // 1. Query public.communities by invite_code or id
        if (inviteCode) {
          const { data, error } = await client
            .from('communities')
            .select(
              'id, name, description, kind, icon_color, photo_url, owner_uid, is_public, invite_code, member_count',
            )
            .eq('invite_code', inviteCode)
            .maybeSingle();

          if (error) {
            if (isSupabaseKeyRejectedError(error.message)) continue;
          } else if (data) {
            preview = {
              communityId: String(data.id),
              name: typeof data.name === 'string' && data.name.trim() ? data.name : 'HAXCHAT Space',
              description: typeof data.description === 'string' ? data.description : '',
              kind: normalizeKind(data.kind),
              iconColor: typeof data.icon_color === 'string' && data.icon_color ? data.icon_color : '#39E879',
              photoURL: sanitizePhotoUrl(data.photo_url),
              ownerUid: typeof data.owner_uid === 'string' ? data.owner_uid : '',
              isPublic: Boolean(data.is_public),
              joinMode: 'open',
              inviteCode: typeof data.invite_code === 'string' ? data.invite_code : inviteCode,
              memberCount: typeof data.member_count === 'number' ? data.member_count : 1,
            };
          }
        }

        if (!preview && communityId) {
          const { data, error } = await client
            .from('communities')
            .select(
              'id, name, description, kind, icon_color, photo_url, owner_uid, is_public, invite_code, member_count',
            )
            .eq('id', communityId)
            .maybeSingle();

          if (error) {
            if (isSupabaseKeyRejectedError(error.message)) continue;
          } else if (data) {
            preview = {
              communityId: String(data.id),
              name: typeof data.name === 'string' && data.name.trim() ? data.name : 'HAXCHAT Space',
              description: typeof data.description === 'string' ? data.description : '',
              kind: normalizeKind(data.kind),
              iconColor: typeof data.icon_color === 'string' && data.icon_color ? data.icon_color : '#39E879',
              photoURL: sanitizePhotoUrl(data.photo_url),
              ownerUid: typeof data.owner_uid === 'string' ? data.owner_uid : '',
              isPublic: Boolean(data.is_public),
              joinMode: 'open',
              inviteCode: typeof data.invite_code === 'string' ? data.invite_code : '',
              memberCount: typeof data.member_count === 'number' ? data.member_count : 1,
            };
          }
        }

        // 2. Merge joinMode (and full preview fallback) from app_config
        const lookupId = preview?.communityId || communityId;
        if (lookupId) {
          const { data: cfgRow, error: cfgErr } = await client
            .from('app_config')
            .select('payload')
            .eq('id', buildConfigId(lookupId))
            .maybeSingle();

          if (cfgErr && isSupabaseKeyRejectedError(cfgErr.message)) continue;

          if (cfgRow && cfgRow.payload && typeof cfgRow.payload === 'object') {
            const p = cfgRow.payload as Record<string, unknown>;
            const cfgCode = typeof p.inviteCode === 'string' ? p.inviteCode.toUpperCase() : '';
            if (preview) {
              preview = {
                ...preview,
                joinMode: normalizeJoinMode(p.joinMode),
                inviteCode: preview.inviteCode || cfgCode,
                photoURL: preview.photoURL || sanitizePhotoUrl(p.photoURL),
                memberCount:
                  typeof p.memberCount === 'number' && Number.isFinite(p.memberCount)
                    ? Math.max(1, p.memberCount)
                    : preview.memberCount,
              };
            } else {
              preview = {
                communityId: lookupId,
                name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'HAXCHAT Space',
                description: typeof p.description === 'string' ? p.description : '',
                kind: normalizeKind(p.kind),
                iconColor: typeof p.iconColor === 'string' && p.iconColor ? p.iconColor : '#39E879',
                photoURL: sanitizePhotoUrl(p.photoURL),
                ownerUid: typeof p.ownerUid === 'string' ? p.ownerUid : '',
                isPublic: Boolean(p.isPublic),
                joinMode: normalizeJoinMode(p.joinMode),
                inviteCode: cfgCode,
                memberCount:
                  typeof p.memberCount === 'number' && Number.isFinite(p.memberCount)
                    ? Math.max(1, p.memberCount)
                    : 1,
              };
            }
          }
        }

        if (preview) {
          sendJson(res, 200, { found: true, community: preview });
          return;
        }
        sendJson(res, 404, { found: false });
        return;
      } catch {
        continue;
      }
    }

    sendJson(res, 404, { found: false });
    return;
  }

  if (req.method === 'POST') {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req, 64 * 1024);
    } catch {
      sendJson(res, 413, { error: 'Payload too large.' });
      return;
    }

    const communityId = typeof body.communityId === 'string' ? body.communityId.trim() : '';
    if (!VALID_ID_RE.test(communityId)) {
      sendJson(res, 400, { error: 'Invalid communityId.' });
      return;
    }

    const bodyOwnerUid = typeof body.ownerUid === 'string' ? body.ownerUid.trim() : '';
    const admin = isCallerAdmin(decoded);
    if (!admin && bodyOwnerUid !== decoded.uid) {
      sendJson(res, 403, { error: 'Only the group owner or an admin can update invite metadata.' });
      return;
    }

    const rawCode = typeof body.inviteCode === 'string' ? body.inviteCode.trim().toUpperCase() : '';
    const inviteCode = VALID_CODE_RE.test(rawCode) ? rawCode : '';
    const name =
      typeof body.name === 'string' && body.name.trim()
        ? body.name.trim().slice(0, 80)
        : 'HAXCHAT Space';
    const description =
      typeof body.description === 'string' ? body.description.trim().slice(0, 500) : '';
    const kind = normalizeKind(body.kind);
    const iconColor =
      typeof body.iconColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(body.iconColor.trim())
        ? body.iconColor.trim()
        : '#39E879';
    const photoURL = sanitizePhotoUrl(body.photoURL);
    const isPublic = Boolean(body.isPublic);
    const joinMode = normalizeJoinMode(body.joinMode);
    const memberCount =
      typeof body.memberCount === 'number' && Number.isFinite(body.memberCount)
        ? Math.max(1, Math.min(1_000_000, Math.floor(body.memberCount)))
        : 1;
    const ownerUid = bodyOwnerUid || decoded.uid;
    const nowIso = new Date().toISOString();

    for (const client of clients) {
      try {
        // Prevent spoofing another owner's community metadata
        const { data: existing, error: exErr } = await client
          .from('communities')
          .select('owner_uid')
          .eq('id', communityId)
          .maybeSingle();

        if (exErr && isSupabaseKeyRejectedError(exErr.message)) continue;
        if (
          !admin &&
          existing &&
          typeof existing.owner_uid === 'string' &&
          existing.owner_uid &&
          existing.owner_uid !== decoded.uid
        ) {
          sendJson(res, 403, { error: 'You do not own this space.' });
          return;
        }

        const rowPayload: Record<string, unknown> = {
          id: communityId,
          name,
          description,
          kind,
          icon_color: iconColor,
          photo_url: photoURL || null,
          owner_uid: ownerUid,
          is_public: isPublic,
          invite_code: inviteCode || null,
          member_count: memberCount,
          updated_at: nowIso,
        };

        const { error: upsertErr } = await client
          .from('communities')
          .upsert(rowPayload, { onConflict: 'id' });
        if (upsertErr && isSupabaseKeyRejectedError(upsertErr.message)) continue;

        await client.from('app_config').upsert(
          {
            id: buildConfigId(communityId),
            payload: {
              communityId,
              name,
              description,
              kind,
              iconColor,
              ...(photoURL ? { photoURL } : {}),
              ownerUid,
              isPublic,
              joinMode,
              inviteCode,
              memberCount,
            },
            updated_by: decoded.uid,
            updated_at: nowIso,
          },
          { onConflict: 'id' },
        );

        sendJson(res, 200, { ok: true, communityId, joinMode });
        return;
      } catch {
        continue;
      }
    }

    sendJson(res, 200, { ok: false, communityId });
    return;
  }

  sendJson(res, 405, { error: 'Method not allowed.' });
}
