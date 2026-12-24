import {
  checkRateLimitOrReject,
  emailStatusLimiter,
  extractClientIp,
  isCallerAdmin,
  resolveSmtpConfig,
  sendJson,
  verifyBearerToken,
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
  if (!checkRateLimitOrReject(res, emailStatusLimiter, `email-status:${ip}`, 'Too many status checks')) {
    return;
  }

  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }

  const smtp = await resolveSmtpConfig();
  const admin = isCallerAdmin(decoded);

  sendJson(res, 200, {
    configured: smtp.configured,
    source: admin ? smtp.source : undefined,
    smtpHost: admin && smtp.configured ? smtp.host : null,
    smtpPort: admin && smtp.configured ? smtp.port : null,
    fromAddress: admin && smtp.configured ? smtp.from : null,
    host: admin && smtp.configured ? smtp.host : null,
    from: admin && smtp.configured ? smtp.from : null,
    missing: admin ? smtp.missing : [],
    missingCount: smtp.missing.length,
    rateLimiting: 'otp-only',
  });
}
