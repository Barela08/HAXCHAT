import {
  deleteSmtpSecretFromDb,
  isEncryptionReady,
  loadSmtpSecretFromDb,
  saveSmtpSecretToDb,
  validateSmtpInput,
} from '../_secretStore.js';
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
  verifySmtpConnection,
  type NodeLikeReq,
  type NodeLikeRes,
  type ResolvedSmtpConfig,
} from '../_shared.js';

function matchesStoredAccount(
  candidateHost: string,
  candidateUser: string,
  storedHost: string | null | undefined,
  storedUser: string | null | undefined,
): boolean {
  if (!storedHost || !storedUser) return false;
  return (
    candidateHost.trim().toLowerCase() === storedHost.trim().toLowerCase() &&
    candidateUser.trim().toLowerCase() === storedUser.trim().toLowerCase()
  );
}

async function resolveDraftOrActiveSmtp(body: Record<string, unknown>): Promise<
  | { ok: true; smtp: ResolvedSmtpConfig; sourceLabel: string }
  | { ok: false; error: string }
> {
  const hasDraftFields = Boolean(
    (typeof body.host === 'string' && body.host.trim()) ||
      (typeof body.user === 'string' && body.user.trim()) ||
      (typeof body.pass === 'string' && body.pass.trim()) ||
      (typeof body.from === 'string' && body.from.trim()),
  );

  if (!hasDraftFields) {
    const active = await resolveSmtpConfig();
    return {
      ok: true,
      smtp: active,
      sourceLabel:
        active.source === 'database'
          ? 'Encrypted Database Config'
          : active.source === 'env'
            ? 'Deployment Environment Variables'
            : 'Unconfigured',
    };
  }

  const existing = await loadSmtpSecretFromDb(true);
  const envCfg = getSmtpConfig();
  const rawUser = typeof body.user === 'string' ? body.user.trim() : '';
  const rawHost = typeof body.host === 'string' ? body.host.trim() : '';
  const candidateHost = rawHost || (/@gmail\.com$/i.test(rawUser) ? 'smtp.gmail.com' : '');

  const dbMatches =
    Boolean(existing.secret?.pass) &&
    matchesStoredAccount(candidateHost, rawUser, existing.secret?.host, existing.secret?.user);
  const envMatches =
    Boolean(envCfg.pass) &&
    matchesStoredAccount(candidateHost, rawUser, envCfg.host, envCfg.user);

  const fallbackPass = dbMatches
    ? existing.secret?.pass || ''
    : envMatches
      ? envCfg.pass
      : '';

  const validated = validateSmtpInput({
    host: body.host,
    port: body.port,
    user: body.user,
    pass: body.pass,
    from: body.from,
    keepExistingPass: Boolean(fallbackPass),
  });

  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  const finalPass = validated.value.pass || fallbackPass;
  if (!finalPass) {
    return {
      ok: false,
      error: 'Enter your SMTP password or Gmail App Password to test this account.',
    };
  }

  return {
    ok: true,
    smtp: {
      configured: true,
      host: validated.value.host,
      port: validated.value.port,
      user: validated.value.user,
      pass: finalPass,
      from: validated.value.from,
      missing: [],
      source: validated.value.pass ? 'database' : dbMatches ? 'database' : 'env',
    },
    sourceLabel: validated.value.pass
      ? 'Entered Form Credentials'
      : dbMatches
        ? 'Encrypted Database Config'
        : 'Deployment Environment Variables',
  };
}

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    await handleSmtpConfig(req, res);
  } catch (err) {
    console.error('[SMTP CONFIG HANDLER ERROR]', err instanceof Error ? err.message : err);
    sendJson(res, 500, {
      error: 'Unexpected SMTP API error. Check Vercel Function Logs and environment variables.',
    });
  }
}

async function handleSmtpConfig(req: NodeLikeReq, res: NodeLikeRes) {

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
    const dbConfigured = Boolean(secret && secret.host && secret.user && secret.pass && secret.from);

    sendJson(res, 200, {
      configured: resolved.configured,
      source: resolved.source,
      dbConfigured,
      envConfigured: envCfg.configured,
      dbStorageReady: dbReady,
      encryptionReady: isEncryptionReady(),
      host: meta?.host || envCfg.host || '',
      port: meta?.port || envCfg.port || 465,
      user: meta?.user || envCfg.user || '',
      from: meta?.from || envCfg.from || '',
      envHost: envCfg.host || '',
      envPort: envCfg.port || 465,
      envUser: envCfg.user || '',
      envFrom: envCfg.from || '',
      hasPassword: Boolean(secret?.pass || envCfg.pass),
      hasDbPassword: Boolean(secret?.pass),
      hasEnvPassword: Boolean(envCfg.pass),
      envMissing: envCfg.missing,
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

  // Live SMTP handshake/login check (uses draft form values if sent, otherwise active DB/env config)
  if (body.action === 'verify') {
    const resolved = await resolveDraftOrActiveSmtp(body);
    if (!resolved.ok) {
      sendJson(res, 400, { ok: false, error: resolved.error });
      return;
    }
    const result = await verifySmtpConnection(resolved.smtp);
    sendJson(res, 200, {
      ...result,
      sourceLabel: resolved.sourceLabel,
    });
    return;
  }

  // Immediate test email delivery (uses draft form values if sent, otherwise active DB/env config)
  if (body.action === 'test') {
    const toEmail =
      typeof body.toEmail === 'string' && body.toEmail.trim()
        ? body.toEmail.trim()
        : (decoded.email || '').trim();
    if (!isValidEmailAddress(toEmail)) {
      sendJson(res, 400, { error: 'Provide a valid recipient email for the test.' });
      return;
    }
    const resolved = await resolveDraftOrActiveSmtp(body);
    if (!resolved.ok) {
      sendJson(res, 400, { error: resolved.error });
      return;
    }
    const built = buildEmailPayload({
      category: 'admin_test',
      recipientName: 'Admin',
      customSubject: 'HAXCHAT SMTP Test Email',
      messageBody: `Your SMTP delivery (${resolved.sourceLabel}) is active and working properly.`,
      referenceId: '',
      statusLabel: 'Delivered',
    });
    const result = await deliverEmailViaSmtp({
      smtp: resolved.smtp,
      toEmail,
      subject: built.subject,
      text: built.text,
      html: built.html,
      bodyPreview: built.bodyPreview,
    });
    sendJson(res, 200, {
      ...result,
      sourceLabel: resolved.sourceLabel,
    });
    return;
  }

  // Default action: save encrypted credentials to database
  const existing = await loadSmtpSecretFromDb(true);
  const rawUser = typeof body.user === 'string' ? body.user.trim() : '';
  const rawHost = typeof body.host === 'string' ? body.host.trim() : '';
  const candidateHost = rawHost || (/@gmail\.com$/i.test(rawUser) ? 'smtp.gmail.com' : '');
  const canKeepExistingPass =
    Boolean(existing.secret?.pass) &&
    matchesStoredAccount(candidateHost, rawUser, existing.secret?.host, existing.secret?.user);

  const validated = validateSmtpInput({
    host: body.host,
    port: body.port,
    user: body.user,
    pass: body.pass,
    from: body.from,
    keepExistingPass: canKeepExistingPass,
  });

  if (!validated.ok) {
    sendJson(res, 400, { error: validated.error });
    return;
  }

  const finalPass = validated.value.pass || (canKeepExistingPass ? existing.secret?.pass || '' : '');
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
