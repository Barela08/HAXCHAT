import { isCallerAdmin, readJsonBody, sendJson, verifyBearerToken, type NodeLikeReq, type NodeLikeRes } from '../_shared.js';
import { sendWebPushToRecipients, type WebPushPayload } from './_webPush.js';

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req, 32 * 1024);
  } catch {
    sendJson(res, 413, { error: 'Payload too large.' });
    return;
  }

  const broadcastAll = body.broadcastAll === true;
  if (broadcastAll && !isCallerAdmin(decoded)) {
    sendJson(res, 403, { error: 'Administrator privileges required to broadcast notifications.' });
    return;
  }

  const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 120) : 'HAXCHAT';
  const msgBody = typeof body.body === 'string' ? body.body.trim().slice(0, 220) : '';
  if (!msgBody) {
    sendJson(res, 400, { error: 'Notification body is required.' });
    return;
  }

  const recipientUids = Array.isArray(body.recipientUids)
    ? body.recipientUids.filter((u): u is string => typeof u === 'string' && u.trim().length > 0).slice(0, 50)
    : [];

  if (!broadcastAll && recipientUids.length === 0) {
    sendJson(res, 400, { error: 'Provide recipientUids or set broadcastAll: true.' });
    return;
  }

  const rawKind = typeof body.kind === 'string' ? body.kind : 'message';
  const kind: WebPushPayload['kind'] =
    rawKind === 'call' || rawKind === 'support' || rawKind === 'broadcast' ? rawKind : 'message';

  const result = await sendWebPushToRecipients({
    recipientUids,
    broadcastAll,
    excludeUid: broadcastAll ? undefined : decoded.uid,
    payload: {
      title,
      body: msgBody,
      url: typeof body.url === 'string' && body.url.startsWith('/') ? body.url.slice(0, 200) : '/app/chats',
      tag: typeof body.tag === 'string' ? body.tag.slice(0, 100) : kind === 'support' ? 'haxchat_support' : 'haxchat_msg',
      icon: typeof body.icon === 'string' ? body.icon.slice(0, 400) : undefined,
      kind,
      isCall: kind === 'call' || body.isCall === true,
      conversationId: typeof body.conversationId === 'string' ? body.conversationId.slice(0, 128) : undefined,
      callId: typeof body.callId === 'string' ? body.callId.slice(0, 128) : undefined,
      requireInteraction: kind === 'call' || body.requireInteraction === true,
    },
  });

  sendJson(res, 200, result);
}
