import {
  ADMIN_BOOTSTRAP_EMAILS,
  adminStatusLimiter,
  checkRateLimitOrReject,
  extractClientIp,
  getFirebaseProjectId,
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

  const smtp = await resolveSmtpConfig();
  sendJson(res, 200, {
    configured: smtp.configured,
    source: smtp.source,
    checks: {
      SMTP_HOST: Boolean(smtp.host),
      SMTP_PORT: Boolean(smtp.port),
      SMTP_USER: Boolean(smtp.user),
      SMTP_APP_PASSWORD: Boolean(smtp.pass),
      EMAIL_FROM: Boolean(smtp.from),
      OTP_HMAC_SECRET: Boolean(process.env.OTP_HMAC_SECRET?.trim()),
      GEMINI_API_KEY: Boolean(process.env.GEMINI_API_KEY?.trim()),
      GEMINI_MODEL: Boolean(process.env.GEMINI_MODEL?.trim()),
      TURN_URLS: Boolean(process.env.TURN_URLS?.trim()),
      TURN_USERNAME: Boolean(process.env.TURN_USERNAME?.trim()),
      TURN_CREDENTIAL: Boolean(process.env.TURN_CREDENTIAL?.trim()),
      VAPID_PUBLIC_KEY: Boolean(process.env.VAPID_PUBLIC_KEY?.trim()),
    },
    storageMode: smtp.source === 'database' ? 'encrypted-db' : 'serverless',
    rateLimiting: 'active',
    adminBootstrapEmails: ADMIN_BOOTSTRAP_EMAILS,
    firebaseProjectId: getFirebaseProjectId(),
  });
}
