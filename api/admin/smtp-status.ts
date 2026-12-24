import {
  ADMIN_BOOTSTRAP_EMAILS,
  adminStatusLimiter,
  checkRateLimitOrReject,
  extractClientIp,
  getFirebaseProjectId,
  getSmtpConfig,
  isCallerAdmin,
  sendJson,
  verifyBearerToken,
  type NodeLikeReq,
  type NodeLikeRes,
} from '../_shared';

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, adminStatusLimiter, `admin-smtp:${ip}`, 'Too many admin status checks')) {
    return;
  }

  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }
  if (!isCallerAdmin(decoded)) {
    sendJson(res, 403, { error: 'Administrator access with verified email is required.' });
    return;
  }

  const smtp = getSmtpConfig();
  sendJson(res, 200, {
    configured: smtp.configured,
    checks: {
      SMTP_HOST: Boolean(smtp.host),
      SMTP_PORT: Boolean(process.env.SMTP_PORT?.trim()),
      SMTP_USER: Boolean(process.env.SMTP_USER?.trim()),
      SMTP_APP_PASSWORD: Boolean(process.env.SMTP_APP_PASSWORD?.trim() || process.env.SMTP_PASS?.trim()),
      EMAIL_FROM: Boolean(smtp.from),
      OTP_HMAC_SECRET: Boolean(process.env.OTP_HMAC_SECRET?.trim()),
    },
    storageMode: 'serverless',
    rateLimiting: 'active',
    adminBootstrapEmails: ADMIN_BOOTSTRAP_EMAILS,
    firebaseProjectId: getFirebaseProjectId(),
  });
}
