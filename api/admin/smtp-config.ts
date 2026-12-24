import {
  deleteSmtpSecretFromDb,
  isEncryptionReady,
  loadSmtpSecretFromDb,
  saveSmtpSecretToDb,
  validateSmtpInput,
} from '../_secretStore';
import {
  adminStatusLimiter,
  buildEmailPayload,
  checkRateLimitOrReject,
  deliverEmailViaSmtp,
  extractClientIp,
  getSmtpConfig,
  isCallerAdmin,
  isValidEmailAddress,
  readJsonBody,
  resolveSmtpConfig,
  sendJson,
  verifyBearerToken,
  type NodeLikeReq,
  type NodeLikeRes,
} from '../_shared';

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');

  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, adminStatusLimiter, `admin-smtp-cfg:${ip}`, 'Too many SMTP configuration requests')) {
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

  if (req.method === 'GET') {
    const { secret, meta, dbReady } = await loadSmtpSecretFromDb(true);
    const envCfg = getSmtpConfig();
    const resolved = await resolveSmtpConfig();

    sendJson(res, 200, {
      configured: resolved.configured,
      source: resolved.source,
      dbStorageReady: dbReady,
      encryptionReady: isEncryptionReady(),
      host: meta?.host || envCfg.host || '',
      port: meta?.port || envCfg.port || 465,
      user: meta?.user || envCfg.user || '',
      from: meta?.from || envCfg.from || '',
      hasPassword: Boolean(secret?.pass || envCfg.pass),
      updatedBy: meta?.updatedBy ?? null,
      updatedAt: meta?.updatedAt ?? null,
      missing: resolved.missing,
    });
    return;
  }

  if (req.method === 'DELETE') {
    const deleted = await deleteSmtpSecretFromDb();
    if (!deleted.ok) {
      sendJson(res, 400, { error: deleted.error || 'Could not clear saved SMTP configuration.' });
      return;
    }
    sendJson(res, 200, { ok: true, cleared: true });
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req, 32 * 1024);
  } catch {
    sendJson(res, 413, { error: 'Payload too large.' });
    return;
  }

  // Optional immediate test action using active resolved SMTP config
  if (body.action === 'test') {
    const toEmail =
      typeof body.toEmail === 'string' && body.toEmail.trim()
        ? body.toEmail.trim()
        : (decoded.email || '').trim();
    if (!isValidEmailAddress(toEmail)) {
      sendJson(res, 400, { error: 'Provide a valid recipient email for the test.' });
      return;
    }
    const smtp = await resolveSmtpConfig();
    const built = buildEmailPayload({
      category: 'admin_test',
      recipientName: 'Admin',
      customSubject: 'HAXCHAT Encrypted SMTP Test Email',
      messageBody: `Your SMTP delivery (${smtp.source === 'database' ? 'Encrypted Database Config' : 'Server Environment Variables'}) is active and working properly.`,
      referenceId: '',
      statusLabel: 'Delivered',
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
    return;
  }

  const existing = await loadSmtpSecretFromDb(true);
  const keepExistingPass = Boolean(existing.secret?.pass);

  const validated = validateSmtpInput({
    host: body.host,
    port: body.port,
    user: body.user,
    pass: body.pass,
    from: body.from,
    keepExistingPass,
  });

  if (!validated.ok) {
    sendJson(res, 400, { error: validated.error });
    return;
  }

  const finalPass = validated.value.pass || existing.secret?.pass || '';
  if (!finalPass) {
    sendJson(res, 400, { error: 'Enter your SMTP password or Gmail App Password.' });
    return;
  }

  const saved = await saveSmtpSecretToDb(
    {
      host: validated.value.host,
      port: validated.value.port,
      user: validated.value.user,
      pass: finalPass,
      from: validated.value.from,
    },
    decoded.uid,
  );

  if (!saved.ok) {
    sendJson(res, 400, { error: saved.error });
    return;
  }

  sendJson(res, 200, {
    ok: true,
    source: 'database',
    meta: saved.meta,
  });
}
