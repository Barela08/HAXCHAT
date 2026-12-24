import {
  checkRateLimitOrReject,
  extractClientIp,
  healthLimiter,
  sendJson,
  type NodeLikeReq,
  type NodeLikeRes,
} from './_shared.js';

export default function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }
  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, healthLimiter, `health:${ip}`, 'Too many health check requests')) {
    return;
  }
  sendJson(res, 200, {
    ok: true,
    service: 'HAXCHAT by HackifyPro',
    runtime: 'vercel-serverless',
    rateLimiting: 'active',
  });
}
