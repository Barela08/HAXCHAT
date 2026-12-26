import type { IncomingMessage, ServerResponse } from 'node:http';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import nodemailer from 'nodemailer';
import { loadSmtpSecretFromDb, type BrandConfig } from './_secretStore.js';
import { SlidingWindowLimiter, type RateLimitResult } from './_limiter.js';

export { SlidingWindowLimiter, type RateLimitResult };

export const ADMIN_BOOTSTRAP_EMAILS = ['barelanilesh483@gmail.com', 'hackifypro@gmail.com'];
export const DEFAULT_FIREBASE_PROJECT_ID = 'haxchat-855fb';

export type NodeLikeReq = IncomingMessage & {
  body?: unknown;
  query?: Record<string, unknown>;
  ip?: string;
};

export type NodeLikeRes = ServerResponse & {
  status?: (code: number) => NodeLikeRes;
  json?: (body: unknown) => void;
};

export interface SmtpConfig {
  configured: boolean;
  host: string | null;
  port: number;
  user: string;
  pass: string;
  from: string;
  missing: string[];
}

// Shared warm-instance rate limiters for Vercel serverless routes and Express
export const healthLimiter = new SlidingWindowLimiter(120, 60_000);
export const emailStatusLimiter = new SlidingWindowLimiter(40, 60_000);
export const emailSendIpLimiter = new SlidingWindowLimiter(25, 15 * 60_000);
export const emailSendUserLimiter = new SlidingWindowLimiter(12, 15 * 60_000);
export const emailSendAdminLimiter = new SlidingWindowLimiter(40, 15 * 60_000);
export const emailCooldownLimiter = new SlidingWindowLimiter(1, 3_000);
export const adminStatusLimiter = new SlidingWindowLimiter(30, 60_000);
export const otpStatusLimiter = new SlidingWindowLimiter(60, 60_000);

export function getFirebaseProjectId(): string {
  return (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    DEFAULT_FIREBASE_PROJECT_ID
  ).trim() || DEFAULT_FIREBASE_PROJECT_ID;
}

export function getFirebaseAdminAuth() {
  const projectId = getFirebaseProjectId();
  const app = getApps().length ? getApp() : initializeApp({ projectId });
  return getAuth(app);
}

export type ResolvedSmtpConfig = SmtpConfig & { source: 'database' | 'env' | 'none' };

export function getSmtpConfig(): SmtpConfig {
  const user = (process.env.SMTP_USER || '').trim();
  const rawHost = (process.env.SMTP_HOST || '').trim();
  const host = rawHost || (/@gmail\.com$/i.test(user) ? 'smtp.gmail.com' : '');
  const rawPort = Number(process.env.SMTP_PORT || 465);
  const port = Number.isFinite(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 465;
  // Google displays 16-char App Passwords with spaces; strip whitespace so SMTP auth succeeds.
  const pass = (process.env.SMTP_APP_PASSWORD || process.env.SMTP_PASS || '').replace(/\s+/g, '');
  const from = (process.env.SMTP_FROM || process.env.EMAIL_FROM || user).trim();

  const missing: string[] = [];
  if (!host) missing.push('SMTP_HOST');
  if (!user) missing.push('SMTP_USER');
  if (!pass) missing.push('SMTP_APP_PASSWORD');
  if (!from) missing.push('SMTP_FROM');

  return {
    configured: missing.length === 0,
    host: host || null,
    port,
    user,
    pass,
    from,
    missing,
  };
}

/**
 * Resolves active SMTP configuration dynamically:
 *   1. Encrypted Admin Panel DB config (Supabase `server_secrets` id='smtp')
 *   2. Hosting environment variables (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`/`SMTP_APP_PASSWORD`, `SMTP_FROM`/`EMAIL_FROM`)
 */
export async function resolveSmtpConfig(): Promise<ResolvedSmtpConfig> {
  const { secret } = await loadSmtpSecretFromDb();
  if (secret && secret.host && secret.user && secret.pass && secret.from) {
    return {
      configured: true,
      host: secret.host,
      port: secret.port || 465,
      user: secret.user,
      pass: secret.pass,
      from: secret.from,
      missing: [],
      source: 'database',
    };
  }
  const envCfg = getSmtpConfig();
  return {
    ...envCfg,
    source: envCfg.configured ? 'env' : 'none',
  };
}

export function extractClientIp(req: NodeLikeReq): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0) {
    return forwarded[0].split(',')[0].trim();
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim().length > 0) {
    return realIp.trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function isCallerAdmin(decoded: DecodedIdToken): boolean {
  const email = (decoded.email || '').trim().toLowerCase();
  return Boolean(decoded.email_verified) && (ADMIN_BOOTSTRAP_EMAILS.includes(email) || decoded.admin === true);
}

export async function verifyBearerToken(req: NodeLikeReq): Promise<DecodedIdToken | null> {
  const header = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  if (!token) return null;
  try {
    // Call verifyIdToken WITHOUT checkRevoked=true so zero IAM permissions are required.
    return await getFirebaseAdminAuth().verifyIdToken(token);
  } catch {
    return null;
  }
}

export function setRateLimitHeaders(res: NodeLikeRes, result: RateLimitResult): void {
  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)));
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
  }
}

export function checkRateLimitOrReject(
  res: NodeLikeRes,
  limiter: SlidingWindowLimiter,
  key: string,
  messagePrefix: string,
): boolean {
  const result = limiter.consume(key);
  setRateLimitHeaders(res, result);
  if (!result.allowed) {
    sendJson(res, 429, {
      error: `${messagePrefix}. Please wait ${result.retryAfterSeconds}s and try again.`,
      retryAfterSeconds: result.retryAfterSeconds,
    });
    return false;
  }
  return true;
}

export function sendJson(res: NodeLikeRes, statusCode: number, payload: unknown): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const nextRes = res.status(statusCode);
    if (typeof nextRes?.json === 'function') {
      nextRes.json(payload);
      return;
    }
  }
  res.statusCode = statusCode;
  res.end(JSON.stringify(payload));
}

export async function readJsonBody(req: NodeLikeReq, maxBytes = 64 * 1024): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    if (req.body.length > maxBytes) throw new Error('Payload too large');
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return await new Promise<Record<string, unknown>>((resolve, reject) => {
    let raw = '';
    let size = 0;
    req.on('data', (chunk: unknown) => {
      const str = typeof chunk === 'string' ? chunk : String(chunk);
      size += str.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        return;
      }
      raw += str;
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        resolve(
          parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {},
        );
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

export const ALLOWED_EMAIL_CATEGORIES = [
  'welcome',
  'feedback_ack',
  'feedback_reply',
  'complaint_ack',
  'complaint_update',
  'support_reply',
  'admin_test',
  'admin_custom',
] as const;

export type AllowedEmailCategory = (typeof ALLOWED_EMAIL_CATEGORIES)[number];

export const ADMIN_EMAIL_CATEGORIES: AllowedEmailCategory[] = [
  'feedback_reply',
  'complaint_update',
  'support_reply',
  'admin_test',
  'admin_custom',
];

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface EmailMediaEmbed {
  type: 'image' | 'video';
  url?: string;
  name?: string;
  inlineCid?: string;
}

export function buildBrandedEmail(opts: {
  heading: string;
  greeting: string;
  bodyLines: string[];
  referenceId?: string;
  statusLabel?: string;
  footerNote?: string;
  brand?: Partial<BrandConfig>;
  media?: EmailMediaEmbed;
}): { html: string; text: string } {
  const appName = (opts.brand?.appName || 'HAXCHAT').trim();
  const companyName = (opts.brand?.companyName || 'HackifyPro').trim();
  const refHtml = opts.referenceId
    ? `<div style="margin:16px 0;padding:12px 16px;border-radius:10px;background:#0F1A14;border:1px solid #1E3328;font-family:monospace;font-size:13px;color:#39E879;">Reference ID: <strong>${escapeHtml(opts.referenceId)}</strong>${opts.statusLabel ? `<br/><span style="color:#E6F2EC;">Status: <strong>${escapeHtml(opts.statusLabel)}</strong></span>` : ''}</div>`
    : opts.statusLabel
      ? `<div style="margin:16px 0;padding:12px 16px;border-radius:10px;background:#0F1A14;border:1px solid #1E3328;font-size:13px;color:#E6F2EC;">Status: <strong style="color:#39E879;">${escapeHtml(opts.statusLabel)}</strong></div>`
      : '';

  let mediaHtml = '';
  let mediaText = '';
  if (opts.media) {
    const safeName = escapeHtml((opts.media.name || (opts.media.type === 'video' ? 'Video' : 'Image')).slice(0, 120));
    if (opts.media.type === 'image') {
      const src = opts.media.inlineCid
        ? `cid:${escapeHtml(opts.media.inlineCid)}`
        : opts.media.url && /^https:\/\//i.test(opts.media.url)
          ? escapeHtml(opts.media.url)
          : '';
      if (src) {
        mediaHtml = `<div style="margin:16px 0;"><img src="${src}" alt="${safeName}" style="display:block;max-width:100%;height:auto;border-radius:12px;border:1px solid #1F3228;" /></div>`;
        if (opts.media.url && /^https:\/\//i.test(opts.media.url)) {
          mediaText = `\nImage: ${opts.media.url}`;
        }
      }
    } else if (opts.media.type === 'video') {
      if (opts.media.url && /^https:\/\//i.test(opts.media.url)) {
        const safeUrl = escapeHtml(opts.media.url);
        mediaHtml = `<div style="margin:16px 0;padding:14px 16px;border-radius:12px;background:#0F1A14;border:1px solid #1E3328;"><p style="margin:0 0 8px 0;font-size:13px;color:#E6F2EC;">Attached Video: <strong>${safeName}</strong></p><a href="${safeUrl}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:#1CD8AD;color:#051812;font-weight:700;font-size:13px;text-decoration:none;">Watch Video</a></div>`;
        mediaText = `\nVideo (${opts.media.name || 'video'}): ${opts.media.url}`;
      } else {
        mediaHtml = `<div style="margin:16px 0;padding:12px 16px;border-radius:12px;background:#0F1A14;border:1px solid #1E3328;font-size:13px;color:#C8DDD1;">Attached video file: <strong style="color:#FFFFFF;">${safeName}</strong></div>`;
        mediaText = `\nAttached video: ${opts.media.name || 'video'}`;
      }
    }
  }

  const paragraphsHtml = opts.bodyLines
    .map(
      (line) =>
        `<p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#C8DDD1;">${escapeHtml(line).replace(/\n/g, '<br/>')}</p>`,
    )
    .join('');

  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#080D0B;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#E6F2EC;">
    <div style="max-width:560px;margin:0 auto;background:#101915;border:1px solid #1F3228;border-radius:16px;padding:28px;">
      <div style="font-weight:800;font-size:18px;color:#39E879;letter-spacing:0.02em;margin-bottom:4px;">${escapeHtml(appName)}</div>
      <div style="font-size:11px;color:#82A090;margin-bottom:20px;">by ${escapeHtml(companyName)}</div>
      <h1 style="margin:0 0 14px 0;font-size:20px;line-height:1.3;color:#FFFFFF;">${escapeHtml(opts.heading)}</h1>
      <p style="margin:0 0 12px 0;font-size:14px;color:#E6F2EC;">${escapeHtml(opts.greeting)}</p>
      ${paragraphsHtml}
      ${mediaHtml}
      ${refHtml}
      <hr style="border:none;border-top:1px solid #1F3228;margin:22px 0;" />
      <p style="margin:0;font-size:12px;color:#82A090;">${escapeHtml(opts.footerNote || `Thank you for using ${appName} by ${companyName}. If you need help, visit Help & Support inside the app.`)}</p>
    </div>
  </body></html>`;

  const text = [
    `${appName} by ${companyName}`,
    '',
    opts.heading,
    '',
    opts.greeting,
    '',
    ...opts.bodyLines,
    opts.referenceId ? `\nReference ID: ${opts.referenceId}` : '',
    opts.statusLabel ? `Status: ${opts.statusLabel}` : '',
    mediaText,
    '',
    opts.footerNote || `Thank you for using ${appName} by ${companyName}.`,
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');

  return { html, text };
}

export function buildEmailPayload(params: {
  category: AllowedEmailCategory;
  recipientName: string;
  customSubject: string;
  messageBody: string;
  referenceId: string;
  statusLabel: string;
  rating?: number;
  brand?: Partial<BrandConfig>;
  media?: EmailMediaEmbed;
}): { subject: string; html: string; text: string; bodyPreview: string } {
  const { category, recipientName, customSubject, messageBody, referenceId, statusLabel, rating, brand, media } = params;
  const appName = (brand?.appName || 'HAXCHAT').trim();

  let subject = customSubject || `Update from ${appName}`;
  let built = buildBrandedEmail({
    heading: subject,
    greeting: `Hi ${recipientName},`,
    bodyLines: [messageBody || `You have a new update from ${appName}.`],
    referenceId,
    statusLabel,
    brand,
    media,
  });

  if (category === 'welcome') {
    subject = customSubject || `Welcome to ${appName}!`;
    built = buildBrandedEmail({
      heading: `Welcome to ${appName}, ${recipientName}!`,
      greeting: `Hi ${recipientName},`,
      bodyLines: [
        messageBody ||
          `We are thrilled to have you on ${appName} — your private space for fast chats, HD voice & video calls, updates, and communities.`,
        'Quick tips to get started:',
        '• Search @username or sync your contacts to start chatting right away.\n• Open Help & Support inside Chats anytime you need our team.\n• Customize your chat wallpaper, privacy settings, and notifications from Settings.',
      ],
      statusLabel: statusLabel || 'Account Ready',
      brand,
    });
  } else if (category === 'feedback_ack') {
    subject = `Thank you for your feedback${referenceId ? ` (${referenceId})` : ''} — ${appName}`;
    built = buildBrandedEmail({
      heading: 'Thank you for your feedback!',
      greeting: `Hi ${recipientName},`,
      bodyLines: [
        `We have received your feedback${rating ? ` (${rating}/5 stars)` : ''} and our team truly appreciates you taking the time to help improve ${appName}.`,
        messageBody ? `Your message:\n${messageBody}` : '',
        'If a follow-up is needed, we will reply to this email address and update your feedback status in the app.',
      ].filter(Boolean),
      referenceId,
      statusLabel: 'Received',
      brand,
    });
  } else if (category === 'complaint_ack') {
    subject = `Complaint received: ${referenceId || 'Tracking Confirmation'} — ${appName}`;
    built = buildBrandedEmail({
      heading: 'Your complaint has been registered',
      greeting: `Hi ${recipientName},`,
      bodyLines: [
        `We have received your complaint${customSubject ? ` regarding "${customSubject}"` : ''}. Our team will review it carefully.`,
        messageBody ? `Summary:\n${messageBody}` : '',
        `You can track the live status anytime under Help & Support → Complaints & Status inside ${appName}.`,
      ].filter(Boolean),
      referenceId,
      statusLabel: 'Open',
      brand,
    });
  } else if (category === 'complaint_update') {
    subject = `Complaint update${referenceId ? ` (${referenceId})` : ''}${statusLabel ? `: ${statusLabel}` : ''} — ${appName}`;
    built = buildBrandedEmail({
      heading: 'Update on your complaint',
      greeting: `Hi ${recipientName},`,
      bodyLines: [
        `The status of your complaint${customSubject ? ` ("${customSubject}")` : ''} has been updated.`,
        messageBody || `Please open Complaints & Status in ${appName} to view the latest details.`,
      ],
      referenceId,
      statusLabel: statusLabel || 'Updated',
      brand,
    });
  } else if (category === 'feedback_reply') {
    subject = `Reply to your feedback${referenceId ? ` (${referenceId})` : ''} — ${appName}`;
    built = buildBrandedEmail({
      heading: 'Our team replied to your feedback',
      greeting: `Hi ${recipientName},`,
      bodyLines: [messageBody || `Thank you again for sharing your feedback with ${appName}.`],
      referenceId,
      statusLabel: statusLabel || 'Reviewed',
      brand,
    });
  } else if (category === 'support_reply') {
    subject = customSubject || `New reply from ${appName} Support`;
    built = buildBrandedEmail({
      heading: `${appName} Support replied`,
      greeting: `Hi ${recipientName},`,
      bodyLines: [messageBody || `You have a new message in your ${appName} Help & Support live chat.`],
      statusLabel,
      brand,
    });
  } else if (category === 'admin_test') {
    subject = customSubject || `${appName} SMTP Test Email`;
    built = buildBrandedEmail({
      heading: 'SMTP Email Delivery Test',
      greeting: `Hi ${recipientName},`,
      bodyLines: [
        messageBody ||
          `This is a test email from the ${appName} Admin Panel confirming that SMTP delivery is working properly.`,
      ],
      statusLabel: 'Delivered',
      brand,
    });
  }

  const safeSubject = subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 180) || 'Update from HAXCHAT';
  return {
    subject: safeSubject,
    html: built.html,
    text: built.text,
    bodyPreview: built.text.slice(0, 1500),
  };
}

export async function deliverEmailViaSmtp(params: {
  smtp: SmtpConfig;
  toEmail: string;
  subject: string;
  text: string;
  html: string;
  bodyPreview: string;
  attachments?: Array<{
    filename: string;
    content: Buffer;
    contentType?: string;
    cid?: string;
  }>;
}): Promise<{
  sent: boolean;
  status: 'sent' | 'not_configured' | 'failed';
  toEmail: string;
  subject: string;
  bodyPreview: string;
  smtpHost?: string;
  messageId?: string;
  errorMessage?: string;
}> {
  const { smtp, toEmail, subject, text, html, bodyPreview, attachments } = params;
  if (!smtp.configured || !smtp.host) {
    return {
      sent: false,
      status: 'not_configured',
      toEmail,
      subject,
      bodyPreview,
      errorMessage: `SMTP is not configured on this server (missing: ${smtp.missing.join(', ')}).`,
    };
  }

  const safeFrom = smtp.from.replace(/[\r\n]+/g, ' ').trim();
  const safeTo = toEmail.replace(/[\r\n]+/g, '').trim();

  const trySendWithPort = async (port: number) => {
    const transporter = createSmtpTransporter({ ...smtp, port });
    return transporter.sendMail({
      from: safeFrom,
      to: safeTo,
      subject,
      text,
      html,
      ...(attachments && attachments.length > 0 ? { attachments } : {}),
    });
  };

  try {
    const info = await trySendWithPort(smtp.port);
    return {
      sent: true,
      status: 'sent',
      toEmail: safeTo,
      subject,
      bodyPreview,
      smtpHost: smtp.host,
      messageId: typeof info.messageId === 'string' ? info.messageId.slice(0, 200) : '',
    };
  } catch (err) {
    if (smtp.port === 465 && isConnectionError(err)) {
      try {
        const info = await trySendWithPort(587);
        return {
          sent: true,
          status: 'sent',
          toEmail: safeTo,
          subject,
          bodyPreview,
          smtpHost: smtp.host,
          messageId: typeof info.messageId === 'string' ? info.messageId.slice(0, 200) : '',
        };
      } catch (fallbackErr) {
        return {
          sent: false,
          status: 'failed',
          toEmail: safeTo,
          subject,
          bodyPreview,
          smtpHost: smtp.host,
          errorMessage: formatSmtpError(fallbackErr, 587, 'SMTP delivery failed (ports 465 & 587)'),
        };
      }
    }
    const errorMessage = formatSmtpError(err, smtp.port, 'SMTP delivery failed');
    return {
      sent: false,
      status: 'failed',
      toEmail: safeTo,
      subject,
      bodyPreview,
      smtpHost: smtp.host,
      errorMessage,
    };
  }
}

function isConnectionError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  return code === 'ETIMEDOUT' || code === 'ESOCKET' || code === 'ECONNECTION' || code === 'ECONNREFUSED';
}

function createSmtpTransporter(smtp: SmtpConfig) {
  return nodemailer.createTransport({
    host: smtp.host || '',
    port: smtp.port,
    secure: smtp.port === 465,
    requireTLS: smtp.port === 587,
    auth: {
      user: smtp.user,
      pass: smtp.pass,
    },
    connectionTimeout: 12_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
}

function formatSmtpError(err: unknown, port: number, fallbackLabel: string): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const responseCode =
    typeof err === 'object' && err !== null && 'responseCode' in err
      ? String((err as { responseCode?: unknown }).responseCode || '')
      : '';
  console.error('[EMAIL SMTP ERROR]', code || 'UNKNOWN', responseCode || '');
  if (code === 'EAUTH' || responseCode === '535') {
    return 'SMTP login failed (535). Check your email ID and use a 16-character Google App Password (with 2-Step Verification enabled).';
  }
  if (code === 'ETIMEDOUT' || code === 'ESOCKET' || code === 'ECONNECTION' || code === 'ECONNREFUSED') {
    return port === 465
      ? `SMTP server unreachable on port 465 (${code}). Try port 587 (STARTTLS) if port 465 is blocked by your host.`
      : `SMTP server unreachable on port ${port} (${code}). Check SMTP Host and Port.`;
  }
  if (code === 'EENVELOPE' || responseCode === '550' || responseCode === '553') {
    return `Recipient or sender address rejected (${responseCode || code}). Check Sender (SMTP_FROM) and recipient email.`;
  }
  return `${fallbackLabel}${code ? ` (${code})` : ''}.`;
}

export async function verifySmtpConnection(smtp: SmtpConfig): Promise<{
  ok: boolean;
  host?: string;
  port?: number;
  message?: string;
  error?: string;
}> {
  if (!smtp.configured || !smtp.host) {
    return {
      ok: false,
      error: `SMTP is not configured (missing: ${smtp.missing.join(', ')}).`,
    };
  }
  try {
    const transporter = createSmtpTransporter(smtp);
    await transporter.verify();
    return {
      ok: true,
      host: smtp.host,
      port: smtp.port,
      message: `Connected successfully to ${smtp.host}:${smtp.port}.`,
    };
  } catch (err) {
    if (smtp.port === 465 && isConnectionError(err)) {
      try {
        const fallbackTransporter = createSmtpTransporter({ ...smtp, port: 587 });
        await fallbackTransporter.verify();
        return {
          ok: true,
          host: smtp.host,
          port: 587,
          message: `Port 465 unreachable — connected successfully via ${smtp.host}:587 (STARTTLS). Recommend saving port 587.`,
        };
      } catch (fallbackErr) {
        return {
          ok: false,
          host: smtp.host,
          port: 587,
          error: formatSmtpError(fallbackErr, 587, 'SMTP verification failed on ports 465 & 587'),
        };
      }
    }
    return {
      ok: false,
      host: smtp.host,
      port: smtp.port,
      error: formatSmtpError(err, smtp.port, 'SMTP connection verification failed'),
    };
  }
}

export function isValidEmailAddress(email: string): boolean {
  if (!email || email.length > 254 || /[\r\n]/.test(email)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
