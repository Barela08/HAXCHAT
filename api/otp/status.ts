import {
  checkRateLimitOrReject,
  extractClientIp,
  otpStatusLimiter,
  resolveSmtpConfig,
  sendJson,
  type NodeLikeReq,
  type NodeLikeRes,
} from '../_shared.js';

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, otpStatusLimiter, `otp-status:${ip}`, 'Too many status requests')) {
    return;
  }

  const smtp = await resolveSmtpConfig();
  sendJson(res, 200, {
    configured: smtp.configured,
    host: smtp.configured ? smtp.host : null,
    ttlMinutes: 10,
    resendCooldownSeconds: 60,
    storageMode: smtp.source === 'database' ? 'encrypted-db' : 'serverless',
    hasPersistentHmacSecret: Boolean(process.env.OTP_HMAC_SECRET?.trim()),
    rateLimiting: 'active',
  });
}
