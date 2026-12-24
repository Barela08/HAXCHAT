import { sendJson, type NodeLikeReq, type NodeLikeRes } from '../_shared.js';
import { getVapidConfig } from './_webPush.js';

export default function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const cfg = getVapidConfig();
  sendJson(res, 200, {
    enabled: cfg.configured,
    publicKey: cfg.configured ? cfg.publicKey : null,
  });
}
