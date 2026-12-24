import { resolveBrandConfig } from '../_secretStore.js';
import {
  ADMIN_EMAIL_CATEGORIES,
  ALLOWED_EMAIL_CATEGORIES,
  buildEmailPayload,
  checkRateLimitOrReject,
  deliverEmailViaSmtp,
  emailCooldownLimiter,
  emailSendAdminLimiter,
  emailSendIpLimiter,
  emailSendUserLimiter,
  extractClientIp,
  isCallerAdmin,
  isValidEmailAddress,
  readJsonBody,
  resolveSmtpConfig,
  sendJson,
  verifyBearerToken,
  type AllowedEmailCategory,
  type NodeLikeReq,
  type NodeLikeRes,
} from '../_shared.js';

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, emailSendIpLimiter, `email-send-ip:${ip}`, 'Too many email requests from this network')) {
    return;
  }

  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }

  const callerIsAdmin = isCallerAdmin(decoded);
  if (!checkRateLimitOrReject(res, emailCooldownLimiter, `email-cd:${decoded.uid}`, 'Please wait a moment before sending another email')) {
    return;
  }
  const userLimiter = callerIsAdmin ? emailSendAdminLimiter : emailSendUserLimiter;
  if (!checkRateLimitOrReject(res, userLimiter, `email-send-uid:${decoded.uid}`, 'Email rate limit reached for your account')) {
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 413, { error: 'Request payload is too large.' });
    return;
  }

  const rawCategory = typeof body.category === 'string' ? body.category.trim() : '';
  if (!ALLOWED_EMAIL_CATEGORIES.includes(rawCategory as AllowedEmailCategory)) {
    sendJson(res, 400, { error: 'Invalid email category.' });
    return;
  }
  const category = rawCategory as AllowedEmailCategory;

  if (ADMIN_EMAIL_CATEGORIES.includes(category) && !callerIsAdmin) {
    sendJson(res, 403, { error: 'Administrator privileges required to send this email.' });
    return;
  }

  const callerEmail = (decoded.email || '').trim().toLowerCase();
  const requestedTo = typeof body.toEmail === 'string' ? body.toEmail.trim() : '';
  const toEmail = ADMIN_EMAIL_CATEGORIES.includes(category)
    ? (requestedTo || callerEmail).slice(0, 254)
    : callerEmail.slice(0, 254);

  if (!isValidEmailAddress(toEmail)) {
    sendJson(res, 400, { error: 'Valid recipient email address is required.' });
    return;
  }

  const recipientName =
    typeof body.recipientName === 'string' && body.recipientName.trim()
      ? body.recipientName.trim().slice(0, 80)
      : 'there';
  const customSubject =
    typeof body.subject === 'string' ? body.subject.trim().slice(0, 180) : '';
  const messageBody =
    typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
  const referenceId =
    typeof body.referenceId === 'string' ? body.referenceId.trim().slice(0, 64) : '';
  const statusLabel =
    typeof body.statusLabel === 'string' ? body.statusLabel.trim().slice(0, 60) : '';
  const rating =
    typeof body.rating === 'number' && Number.isFinite(body.rating)
      ? Math.max(1, Math.min(5, Math.round(body.rating)))
      : undefined;

  const [brand, smtp] = await Promise.all([resolveBrandConfig(), resolveSmtpConfig()]);
  const built = buildEmailPayload({
    category,
    recipientName,
    customSubject,
    messageBody,
    referenceId,
    statusLabel,
    rating,
    brand,
  });

  const result = await deliverEmailViaSmtp({
    smtp,
    toEmail,
    subject: built.subject,
    text: built.text,
    html: built.html,
    bodyPreview: built.bodyPreview,
  });

  sendJson(res, 200, result);
}
