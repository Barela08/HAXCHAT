import crypto from 'node:crypto';
import { readJsonBody, sendJson, verifyBearerToken, type NodeLikeReq, type NodeLikeRes } from '../_shared.js';
import { getSupabaseAdminClient } from '../_supabaseAdmin.js';
import { isValidPushSubscription } from './_webPush.js';

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST' && req.method !== 'DELETE') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }

  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    sendJson(res, 503, { error: 'Supabase server storage is not configured.' });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req, 16 * 1024);
  } catch {
    sendJson(res, 413, { error: 'Payload too large.' });
    return;
  }

  if (req.method === 'DELETE') {
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    if (!endpoint) {
      sendJson(res, 400, { error: 'endpoint is required.' });
      return;
    }
    const id = crypto.createHash('sha256').update(`${decoded.uid}:${endpoint}`).digest('hex').slice(0, 48);
    await supabase.from('push_subscriptions').delete().eq('id', id).eq('uid', decoded.uid);
    sendJson(res, 200, { ok: true, deleted: true });
    return;
  }

  const sub = body.subscription;
  if (!isValidPushSubscription(sub)) {
    sendJson(res, 400, { error: 'Valid PushSubscription object is required.' });
    return;
  }

  const id = crypto.createHash('sha256').update(`${decoded.uid}:${sub.endpoint}`).digest('hex').slice(0, 48);
  const userAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 240) : null;

  const { error } = await supabase.from('push_subscriptions').upsert(
    {
      id,
      uid: decoded.uid,
      endpoint: sub.endpoint,
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
      user_agent: userAgent,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' },
  );

  if (error) {
    sendJson(res, 502, {
      error: error.message.includes('push_subscriptions')
        ? 'Run the latest supabase/schema.sql to create the push_subscriptions table.'
        : error.message,
    });
    return;
  }

  sendJson(res, 200, { ok: true, id });
}
