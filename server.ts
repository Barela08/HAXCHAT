import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import nodemailer from 'nodemailer';
import {
  buildOtpEmailHtml,
  buildOtpEmailText,
  maskEmail,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  OtpStore,
  signVerificationReceipt,
} from './src/lib/otpLogic.ts';
import { parseDeviceLabel, SlidingWindowLimiter } from './src/lib/rateLimit.ts';

const execFileAsync = promisify(execFile);

dotenv.config();

const ROOT_DIR = import.meta.dirname;
const PORT = Number(process.env.PORT || 3000);
const ADMIN_BOOTSTRAP_EMAILS = ['barelanilesh483@gmail.com', 'hackifypro@gmail.com'];
const DEVICE_PAIR_TTL_MS = 5 * 60 * 1000;
const PAIRING_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface FirebaseAppletConfig {
  projectId?: string;
}

function readFirebaseProjectId(): string {
  const configPath = path.resolve(ROOT_DIR, 'firebase-applet-config.json');
  try {
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
      if (parsed.projectId) return parsed.projectId;
    }
  } catch {
    // Fall back to environment variable below
  }
  return process.env.FIREBASE_PROJECT_ID || 'haxchat-855fb';
}

const projectId = readFirebaseProjectId();
const adminApp = getApps().length ? getApp() : initializeApp({ projectId });
const adminAuth = getAuth(adminApp);

// Use configured HMAC secret, or generate an ephemeral in-memory secret per server process
// (never hardcoded, never written to disk or logs)
const otpSecret = process.env.OTP_HMAC_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const otpStore = new OtpStore(otpSecret);

function getSmtpConfig() {
  const user = (process.env.SMTP_USER || '').trim();
  const rawHost = (process.env.SMTP_HOST || '').trim();
  const host = rawHost || (/@gmail\.com$/i.test(user) ? 'smtp.gmail.com' : '');
  const port = Number(process.env.SMTP_PORT || 465);
  // Google displays 16-char App Passwords with spaces; strip whitespace so SMTP auth succeeds.
  const pass = (process.env.SMTP_APP_PASSWORD || '').replace(/\s+/g, '');
  const from = (process.env.EMAIL_FROM || user).trim();
  const missing: string[] = [];
  if (!host) missing.push('SMTP_HOST');
  if (!user) missing.push('SMTP_USER');
  if (!pass) missing.push('SMTP_APP_PASSWORD');
  if (!from) missing.push('EMAIL_FROM');

  return {
    configured: missing.length === 0,
    host: host || null,
    port: Number.isFinite(port) && port > 0 ? port : 465,
    user,
    pass,
    from,
    missing,
  };
}

function extractClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

async function verifyBearerToken(req: Request): Promise<DecodedIdToken | null> {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  if (!token) return null;
  try {
    // IMPORTANT: Call verifyIdToken WITHOUT checkRevoked=true so it requires zero IAM permissions.
    return await adminAuth.verifyIdToken(token);
  } catch {
    return null;
  }
}

interface DevicePairingSession {
  pairId: string;
  code: string;
  deviceName: string;
  browser: string;
  platform: string;
  status: 'pending' | 'approved' | 'expired';
  createdAt: number;
  expiresAt: number;
  approvedAt?: number;
  approvedByUid?: string;
  approvedDeviceId?: string;
  approvalReceipt?: string;
}

const pairingSessions = new Map<string, DevicePairingSession>();
const pairingCodeIndex = new Map<string, string>();

function generatePairingCode(): string {
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += PAIRING_CODE_CHARS[bytes[i] % PAIRING_CODE_CHARS.length];
    if (i === 3) out += '-';
  }
  return out;
}

function normalizePairingCode(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8);
  if (cleaned.length === 8) {
    return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
  }
  return raw.trim().toUpperCase();
}

function prunePairingSessions(now = Date.now()) {
  for (const [id, session] of pairingSessions.entries()) {
    if (now > session.expiresAt + 120_000) {
      pairingSessions.delete(id);
      pairingCodeIndex.delete(session.code);
    }
  }
}

function createRateLimitMiddleware(limiter: SlidingWindowLimiter, messagePrefix: string) {
  return (req: Request, res: Response, next: express.NextFunction) => {
    const ip = extractClientIp(req);
    const result = limiter.consume(`${req.baseUrl}${req.path}:${ip}`);
    res.setHeader('X-RateLimit-Limit', String(result.limit));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)));
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res.status(429).json({
        error: `${messagePrefix}. Please wait ${result.retryAfterSeconds}s and try again.`,
        retryAfterSeconds: result.retryAfterSeconds,
      });
      return;
    }
    next();
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  // Global sliding-window rate limiter on every /api/* route (generous for polling / NAT)
  const apiGlobalLimiter = new SlidingWindowLimiter(240, 60_000);
  const otpSendIpLimiter = new SlidingWindowLimiter(10, 60 * 60_000);
  const otpVerifyIpLimiter = new SlidingWindowLimiter(20, 15 * 60_000);
  const adminApiLimiter = new SlidingWindowLimiter(30, 60_000);
  const pairCreateLimiter = new SlidingWindowLimiter(30, 5 * 60_000);
  const pairApproveLimiter = new SlidingWindowLimiter(20, 5 * 60_000);
  const videoTranscodeLimiter = new SlidingWindowLimiter(20, 5 * 60_000);
  const emailSendLimiter = new SlidingWindowLimiter(25, 15 * 60_000);

  app.use('/api', (req: Request, res: Response, next: express.NextFunction) => {
    if (req.path.startsWith('/devices/pair/status/')) {
      next();
      return;
    }
    createRateLimitMiddleware(apiGlobalLimiter, 'Too many API requests')(req, res, next);
  });

  // Public health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'HAXCHAT by HackifyPro',
      rateLimiting: 'active',
      linkedDevices: 'active',
    });
  });

  // Authenticated WebRTC ICE server configuration (STUN + env-configured TURN relay)
  app.get('/api/webrtc/ice-config', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ error: 'Authentication required to fetch ICE server config.' });
      return;
    }

    const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
    ];

    const rawTurnUrls = (process.env.TURN_URLS || '').trim();
    const turnUsername = (process.env.TURN_USERNAME || '').trim();
    const turnCredential = (process.env.TURN_CREDENTIAL || '').trim();
    const parsedUrls = rawTurnUrls
      .split(',')
      .map((u) => u.trim())
      .filter((u) => /^turns?:\/\/.+|^turns?:.+/i.test(u));

    const turnConfigured = parsedUrls.length > 0 && Boolean(turnUsername) && Boolean(turnCredential);
    if (turnConfigured) {
      iceServers.push({
        urls: parsedUrls.length === 1 ? parsedUrls[0] : parsedUrls,
        username: turnUsername,
        credential: turnCredential,
      });
    }

    res.json({
      iceServers,
      turnConfigured,
    });
  });

  // Public SMTP readiness indicator (never exposes secrets or email credentials)
  app.get('/api/otp/status', (_req: Request, res: Response) => {
    const smtp = getSmtpConfig();
    res.json({
      configured: smtp.configured,
      host: smtp.configured ? smtp.host : null,
      ttlMinutes: Math.round(OTP_TTL_MS / 60000),
      resendCooldownSeconds: Math.round(OTP_RESEND_COOLDOWN_MS / 1000),
      storageMode: 'ephemeral-memory',
      hasPersistentHmacSecret: Boolean(process.env.OTP_HMAC_SECRET?.trim()),
    });
  });

  // Send cryptographically random 6-digit email OTP
  app.post(
    '/api/otp/send',
    createRateLimitMiddleware(otpSendIpLimiter, 'Too many verification code requests'),
    async (req: Request, res: Response) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded || !decoded.email) {
      res.status(401).json({
        error: 'Authentication required. Please sign in before requesting a verification code.',
      });
      return;
    }

    const smtp = getSmtpConfig();
    if (!smtp.configured) {
      res.status(503).json({
        error: '6-digit OTP email delivery is temporarily unavailable. Please use the email verification link instead.',
      });
      return;
    }

    const ip = extractClientIp(req);
    const eligibility = otpStore.canSend(decoded.email, ip);
    if (!eligibility.ok) {
      const msg =
        eligibility.reason === 'cooldown'
          ? `Please wait ${eligibility.retryAfterSeconds}s before requesting another code.`
          : `Too many verification requests. Please try again in ${Math.ceil(eligibility.retryAfterSeconds / 60)} minute(s).`;
      res.status(429).json({
        error: msg,
        reason: eligibility.reason,
        retryAfterSeconds: eligibility.retryAfterSeconds,
      });
      return;
    }

    const challenge = otpStore.createChallenge(decoded.uid, decoded.email, ip);

    try {
      const transporter = nodemailer.createTransport({
        host: smtp.host!,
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

      const info = await transporter.sendMail({
        from: smtp.from,
        to: decoded.email,
        subject: 'HAXCHAT Email Verification Code',
        text: buildOtpEmailText(challenge.code, Math.round(OTP_TTL_MS / 60000)),
        html: buildOtpEmailHtml(challenge.code, Math.round(OTP_TTL_MS / 60000)),
      });

      res.json({
        sent: true,
        maskedEmail: maskEmail(decoded.email),
        expiresAt: challenge.expiresAt,
        resendAvailableAt: challenge.resendAvailableAt,
        smtpHost: smtp.host,
        messageId: typeof info.messageId === 'string' ? info.messageId.slice(0, 200) : '',
      });
    } catch (err) {
      // Clear challenge so user can retry immediately if SMTP rejected/timed out
      otpStore.clearChallenge(decoded.email);
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      console.error('[OTP SMTP ERROR]', code || 'UNKNOWN');
      let errorMsg = 'Unable to send verification email right now. Please try again in a moment.';
      if (code === 'EAUTH') {
        errorMsg = 'Email delivery service authentication failed. Please use the verification link or try again later.';
      } else if (code === 'ETIMEDOUT' || code === 'ESOCKET' || code === 'ECONNECTION') {
        errorMsg = 'Email delivery service is temporarily unreachable. Please use the verification link or try again later.';
      }
      res.status(502).json({
        error: errorMsg,
      });
    }
  });

  // Verify 6-digit email OTP
  app.post(
    '/api/otp/verify',
    createRateLimitMiddleware(otpVerifyIpLimiter, 'Too many OTP verification attempts'),
    async (req: Request, res: Response) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded || !decoded.email) {
      res.status(401).json({
        error: 'Authentication required. Please sign in before verifying a code.',
      });
      return;
    }

    const rawCode = typeof req.body?.code === 'string' ? req.body.code : '';
    const result = otpStore.verify(decoded.uid, decoded.email, rawCode);

    if (!result.ok) {
      const messages: Record<typeof result.reason, string> = {
        invalid_format: 'Enter a valid 6-digit numeric verification code.',
        not_found: 'No active verification code found. Please request a new code.',
        expired: 'This verification code has expired. Please request a new code.',
        already_used: 'This verification code has already been used.',
        max_attempts: 'Maximum verification attempts reached. Please request a new code.',
        mismatch: `Incorrect code. ${result.attemptsRemaining ?? 0} attempt(s) remaining.`,
      };
      const status = result.reason === 'max_attempts' ? 429 : 400;
      res.status(status).json({
        verified: false,
        reason: result.reason,
        error: messages[result.reason],
        attemptsRemaining: result.attemptsRemaining,
      });
      return;
    }

    const receipt = signVerificationReceipt(
      { uid: result.uid, email: result.email, verifiedAt: result.verifiedAt },
      otpSecret,
    );

    res.json({
      verified: true,
      receipt,
      verifiedAt: result.verifiedAt,
      authEmailVerifiedClaim: Boolean(decoded.email_verified),
      note: decoded.email_verified
        ? 'Your email address is verified.'
        : 'OTP verified successfully. Please also click the verification link sent to your email inbox to finish activating your HAXCHAT account.',
    });
  });

  // ---------- Transactional Email Service (Feedback, Complaints, Support & Admin Emails) ----------
  const escapeHtml = (input: string) =>
    input
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const buildBrandedEmail = (opts: {
    heading: string;
    greeting: string;
    bodyLines: string[];
    referenceId?: string;
    statusLabel?: string;
    footerNote?: string;
  }) => {
    const refHtml = opts.referenceId
      ? `<div style="margin:16px 0;padding:12px 16px;border-radius:10px;background:#0F1A14;border:1px solid #1E3328;font-family:monospace;font-size:13px;color:#39E879;">Reference ID: <strong>${escapeHtml(opts.referenceId)}</strong>${opts.statusLabel ? `<br/><span style="color:#E6F2EC;">Status: <strong>${escapeHtml(opts.statusLabel)}</strong></span>` : ''}</div>`
      : opts.statusLabel
        ? `<div style="margin:16px 0;padding:12px 16px;border-radius:10px;background:#0F1A14;border:1px solid #1E3328;font-size:13px;color:#E6F2EC;">Status: <strong style="color:#39E879;">${escapeHtml(opts.statusLabel)}</strong></div>`
        : '';
    const paragraphsHtml = opts.bodyLines
      .map(
        (line) =>
          `<p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#C8DDD1;">${escapeHtml(line).replace(/\n/g, '<br/>')}</p>`,
      )
      .join('');
    const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#080D0B;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#E6F2EC;">
      <div style="max-width:560px;margin:0 auto;background:#101915;border:1px solid #1F3228;border-radius:16px;padding:28px;">
        <div style="font-weight:800;font-size:18px;color:#39E879;letter-spacing:0.02em;margin-bottom:4px;">HAXCHAT</div>
        <div style="font-size:11px;color:#82A090;margin-bottom:20px;">by HackifyPro</div>
        <h1 style="margin:0 0 14px 0;font-size:20px;line-height:1.3;color:#FFFFFF;">${escapeHtml(opts.heading)}</h1>
        <p style="margin:0 0 12px 0;font-size:14px;color:#E6F2EC;">${escapeHtml(opts.greeting)}</p>
        ${paragraphsHtml}
        ${refHtml}
        <hr style="border:none;border-top:1px solid #1F3228;margin:22px 0;" />
        <p style="margin:0;font-size:12px;color:#82A090;">${escapeHtml(opts.footerNote || 'Thank you for using HAXCHAT by HackifyPro. If you need help, visit Help & Support inside the app.')}</p>
      </div>
    </body></html>`;

    const text = [
      `HAXCHAT by HackifyPro`,
      ``,
      opts.heading,
      ``,
      opts.greeting,
      ``,
      ...opts.bodyLines,
      opts.referenceId ? `\nReference ID: ${opts.referenceId}` : '',
      opts.statusLabel ? `Status: ${opts.statusLabel}` : '',
      ``,
      opts.footerNote || 'Thank you for using HAXCHAT by HackifyPro.',
    ]
      .filter((l, i, arr) => !(l === '' && arr[i - 1] === ''))
      .join('\n');

    return { html, text };
  };

  app.get('/api/email/status', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const smtp = getSmtpConfig();
    res.json({
      configured: smtp.configured,
      host: smtp.configured ? smtp.host : null,
      from: smtp.configured ? smtp.from : null,
      missingCount: smtp.missing.length,
    });
  });

  app.post(
    '/api/email/send',
    createRateLimitMiddleware(emailSendLimiter, 'Too many email requests'),
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const decoded = await verifyBearerToken(req);
      if (!decoded) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const allowedCategories = [
        'feedback_ack',
        'feedback_reply',
        'complaint_ack',
        'complaint_update',
        'support_reply',
        'admin_test',
        'admin_custom',
      ] as const;
      type AllowedCategory = (typeof allowedCategories)[number];
      const rawCategory = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
      if (!allowedCategories.includes(rawCategory as AllowedCategory)) {
        res.status(400).json({ error: 'Invalid email category.' });
        return;
      }
      const category = rawCategory as AllowedCategory;

      const adminCategories: AllowedCategory[] = [
        'feedback_reply',
        'complaint_update',
        'support_reply',
        'admin_test',
        'admin_custom',
      ];
      const callerEmail = (decoded.email || '').trim().toLowerCase();
      const isCallerAdmin =
        Boolean(decoded.email_verified) &&
        (ADMIN_BOOTSTRAP_EMAILS.includes(callerEmail) || decoded.admin === true);

      if (adminCategories.includes(category) && !isCallerAdmin) {
        res.status(403).json({ error: 'Administrator privileges required to send this email.' });
        return;
      }

      const requestedTo = typeof req.body?.toEmail === 'string' ? req.body.toEmail.trim() : '';
      const toEmail = adminCategories.includes(category)
        ? (requestedTo || callerEmail).slice(0, 254)
        : callerEmail.slice(0, 254);

      if (!toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
        res.status(400).json({ error: 'Valid recipient email address is required.' });
        return;
      }

      const recipientName =
        typeof req.body?.recipientName === 'string' && req.body.recipientName.trim()
          ? req.body.recipientName.trim().slice(0, 80)
          : 'there';
      const customSubject =
        typeof req.body?.subject === 'string' ? req.body.subject.trim().slice(0, 180) : '';
      const messageBody =
        typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 2000) : '';
      const referenceId =
        typeof req.body?.referenceId === 'string' ? req.body.referenceId.trim().slice(0, 64) : '';
      const statusLabel =
        typeof req.body?.statusLabel === 'string' ? req.body.statusLabel.trim().slice(0, 60) : '';
      const rating =
        typeof req.body?.rating === 'number' && Number.isFinite(req.body.rating)
          ? Math.max(1, Math.min(5, Math.round(req.body.rating)))
          : undefined;

      let subject = customSubject || 'Update from HAXCHAT';
      let built = buildBrandedEmail({
        heading: subject,
        greeting: `Hi ${recipientName},`,
        bodyLines: [messageBody || 'You have a new update from HAXCHAT.'],
        referenceId,
        statusLabel,
      });

      if (category === 'feedback_ack') {
        subject = `Thank you for your feedback${referenceId ? ` (${referenceId})` : ''} — HAXCHAT`;
        built = buildBrandedEmail({
          heading: 'Thank you for your feedback!',
          greeting: `Hi ${recipientName},`,
          bodyLines: [
            `We have received your feedback${rating ? ` (${rating}/5 stars)` : ''} and our HackifyPro team truly appreciates you taking the time to help improve HAXCHAT.`,
            messageBody ? `Your message:\n${messageBody}` : '',
            'If a follow-up is needed, we will reply to this email address and update your feedback status in the app.',
          ].filter(Boolean),
          referenceId,
          statusLabel: 'Received',
        });
      } else if (category === 'complaint_ack') {
        subject = `Complaint received: ${referenceId || 'Tracking Confirmation'} — HAXCHAT`;
        built = buildBrandedEmail({
          heading: 'Your complaint has been registered',
          greeting: `Hi ${recipientName},`,
          bodyLines: [
            `We have received your complaint${customSubject ? ` regarding "${customSubject}"` : ''}. Our HackifyPro team will review it carefully.`,
            messageBody ? `Summary:\n${messageBody}` : '',
            'You can track the live status anytime under Help & Support → Complaints & Status inside HAXCHAT.',
          ].filter(Boolean),
          referenceId,
          statusLabel: 'Open',
        });
      } else if (category === 'complaint_update') {
        subject = `Complaint update${referenceId ? ` (${referenceId})` : ''}${statusLabel ? `: ${statusLabel}` : ''} — HAXCHAT`;
        built = buildBrandedEmail({
          heading: 'Update on your complaint',
          greeting: `Hi ${recipientName},`,
          bodyLines: [
            `The status of your complaint${customSubject ? ` ("${customSubject}")` : ''} has been updated.`,
            messageBody || 'Please open Complaints & Status in HAXCHAT to view the latest details.',
          ],
          referenceId,
          statusLabel: statusLabel || 'Updated',
        });
      } else if (category === 'feedback_reply') {
        subject = `Reply to your feedback${referenceId ? ` (${referenceId})` : ''} — HAXCHAT`;
        built = buildBrandedEmail({
          heading: 'Our team replied to your feedback',
          greeting: `Hi ${recipientName},`,
          bodyLines: [
            messageBody || 'Thank you again for sharing your feedback with HAXCHAT.',
          ],
          referenceId,
          statusLabel: statusLabel || 'Reviewed',
        });
      } else if (category === 'support_reply') {
        subject = customSubject || 'New reply from HackifyPro Support — HAXCHAT';
        built = buildBrandedEmail({
          heading: 'HackifyPro Support replied',
          greeting: `Hi ${recipientName},`,
          bodyLines: [
            messageBody || 'You have a new message in your HAXCHAT Help & Support live chat.',
          ],
          statusLabel,
        });
      } else if (category === 'admin_test') {
        subject = customSubject || 'HAXCHAT SMTP Test Email';
        built = buildBrandedEmail({
          heading: 'SMTP Email Delivery Test',
          greeting: `Hi ${recipientName},`,
          bodyLines: [
            messageBody || 'This is a test email from the HAXCHAT Admin Panel confirming that SMTP delivery is working properly.',
          ],
          statusLabel: 'Delivered',
        });
      }

      const bodyPreview = built.text.slice(0, 1500);
      const smtp = getSmtpConfig();

      if (!smtp.configured) {
        res.status(200).json({
          sent: false,
          status: 'not_configured',
          toEmail,
          subject: subject.slice(0, 180),
          bodyPreview,
          errorMessage: `SMTP is not configured on this server (missing: ${smtp.missing.join(', ')}).`,
        });
        return;
      }

      try {
        const transporter = nodemailer.createTransport({
          host: smtp.host!,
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

        const info = await transporter.sendMail({
          from: smtp.from,
          to: toEmail,
          subject: subject.slice(0, 180),
          text: built.text,
          html: built.html,
        });

        res.json({
          sent: true,
          status: 'sent',
          toEmail,
          subject: subject.slice(0, 180),
          bodyPreview,
          smtpHost: smtp.host,
          messageId: typeof info.messageId === 'string' ? info.messageId.slice(0, 200) : '',
        });
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code || '')
            : '';
        console.error('[EMAIL SMTP ERROR]', code || 'UNKNOWN');
        const msg =
          code === 'EAUTH'
            ? 'SMTP authentication failed.'
            : code === 'ETIMEDOUT' || code === 'ESOCKET' || code === 'ECONNECTION'
              ? 'SMTP server unreachable.'
              : 'SMTP delivery failed.';
        res.status(200).json({
          sent: false,
          status: 'failed',
          toEmail,
          subject: subject.slice(0, 180),
          bodyPreview,
          smtpHost: smtp.host,
          errorMessage: msg,
        });
      }
    },
  );

  // ---------- Linked Companion Devices (Ephemeral QR / Pairing Code Sessions) ----------
  // Create a short-lived pairing session displayed as a QR code + 8-char code on the new browser.
  app.post(
    '/api/devices/pair/create',
    createRateLimitMiddleware(pairCreateLimiter, 'Too many device pairing sessions created'),
    (req: Request, res: Response) => {
      prunePairingSessions();
      const rawUa = typeof req.body?.userAgent === 'string'
        ? req.body.userAgent.slice(0, 300)
        : String(req.headers['user-agent'] || '');
      const label = parseDeviceLabel(rawUa);
      const customName = typeof req.body?.deviceName === 'string' ? req.body.deviceName.trim().slice(0, 60) : '';

      const pairId = `pair_${crypto.randomBytes(16).toString('hex')}`;
      let code = generatePairingCode();
      while (pairingCodeIndex.has(code)) {
        code = generatePairingCode();
      }
      const now = Date.now();
      const session: DevicePairingSession = {
        pairId,
        code,
        deviceName: customName || label.deviceName,
        browser: label.browser,
        platform: label.platform,
        status: 'pending',
        createdAt: now,
        expiresAt: now + DEVICE_PAIR_TTL_MS,
      };
      pairingSessions.set(pairId, session);
      pairingCodeIndex.set(code, pairId);

      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({
        pairId: session.pairId,
        pairingCode: session.code,
        qrPayload: `haxchat://link?pair=${encodeURIComponent(session.pairId)}&code=${encodeURIComponent(session.code)}`,
        deviceName: session.deviceName,
        browser: session.browser,
        platform: session.platform,
        expiresAt: session.expiresAt,
        ttlSeconds: Math.round(DEVICE_PAIR_TTL_MS / 1000),
      });
    },
  );

  // Poll status of an existing pairing session (returns no private user tokens or emails).
  app.get('/api/devices/pair/status/:pairId', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    prunePairingSessions();
    const pairId = String(req.params.pairId || '').trim();
    const session = pairingSessions.get(pairId);
    if (!session) {
      res.status(404).json({ error: 'Pairing session not found or expired.', status: 'expired' });
      return;
    }
    if (session.status === 'pending' && Date.now() > session.expiresAt) {
      session.status = 'expired';
    }
    res.json({
      pairId: session.pairId,
      status: session.status,
      deviceName: session.deviceName,
      browser: session.browser,
      platform: session.platform,
      expiresAt: session.expiresAt,
      approvedAt: session.approvedAt ?? null,
      approvedDeviceId: session.approvedDeviceId ?? null,
      approvalReceipt: session.status === 'approved' ? session.approvalReceipt ?? null : null,
    });
  });

  // Lookup a pending pairing request by pairId or 8-char code (requires authenticated device).
  app.get(
    '/api/devices/pair/lookup',
    createRateLimitMiddleware(pairApproveLimiter, 'Too many pairing lookups'),
    async (req: Request, res: Response) => {
      const decoded = await verifyBearerToken(req);
      if (!decoded) {
        res.status(401).json({ error: 'Sign in on your device before scanning a link code.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      prunePairingSessions();
      const rawPairId = typeof req.query.pairId === 'string' ? req.query.pairId.trim() : '';
      const rawCode = typeof req.query.code === 'string' ? normalizePairingCode(req.query.code) : '';
      const resolvedId = rawPairId || pairingCodeIndex.get(rawCode) || '';
      const session = pairingSessions.get(resolvedId);
      if (!session || session.status !== 'pending' || Date.now() > session.expiresAt) {
        res.status(404).json({ error: 'This pairing QR/code is invalid or has expired. Refresh the web pairing screen.' });
        return;
      }
      res.json({
        pairId: session.pairId,
        pairingCode: session.code,
        deviceName: session.deviceName,
        browser: session.browser,
        platform: session.platform,
        expiresAt: session.expiresAt,
      });
    },
  );

  // Approve a pending pairing session from an already-signed-in device (verifies Firebase ID token).
  app.post(
    '/api/devices/pair/approve',
    createRateLimitMiddleware(pairApproveLimiter, 'Too many device link approvals'),
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const decoded = await verifyBearerToken(req);
      if (!decoded) {
        res.status(401).json({ error: 'Authentication required to approve a linked device.' });
        return;
      }
      prunePairingSessions();
      const rawPairId = typeof req.body?.pairId === 'string' ? req.body.pairId.trim() : '';
      const rawCode = typeof req.body?.code === 'string' ? normalizePairingCode(req.body.code) : '';
      const resolvedId = rawPairId || pairingCodeIndex.get(rawCode) || '';
      const session = pairingSessions.get(resolvedId);
      if (!session) {
        res.status(404).json({ error: 'Pairing session not found or expired.' });
        return;
      }
      if (session.status !== 'pending' || Date.now() > session.expiresAt) {
        session.status = 'expired';
        res.status(410).json({ error: 'This pairing code has expired or was already used.' });
        return;
      }

      const approvedAt = Date.now();
      const rawDeviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
      const approvedDeviceId = /^dev_[a-f0-9]{16,24}$/i.test(rawDeviceId)
        ? rawDeviceId
        : `dev_${crypto.randomBytes(10).toString('hex')}`;
      const receiptPayload = `${session.pairId}.${approvedDeviceId}.${decoded.uid}.${approvedAt}`;
      const approvalReceipt = crypto.createHmac('sha256', otpSecret).update(receiptPayload).digest('hex');

      session.status = 'approved';
      session.approvedAt = approvedAt;
      session.approvedByUid = decoded.uid;
      session.approvedDeviceId = approvedDeviceId;
      session.approvalReceipt = approvalReceipt;

      res.json({
        approved: true,
        deviceId: approvedDeviceId,
        deviceName: session.deviceName,
        browser: session.browser,
        platform: session.platform,
        pairedVia: rawPairId ? 'qr' : 'code',
        approvedAt,
        approvalReceipt,
      });
    },
  );

  // Protected admin-only SMTP configuration checklist (booleans only, never values)
  app.get(
    '/api/admin/smtp-status',
    createRateLimitMiddleware(adminApiLimiter, 'Too many admin status checks'),
    async (req: Request, res: Response) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const email = (decoded.email || '').toLowerCase();
    if (!decoded.email_verified || !ADMIN_BOOTSTRAP_EMAILS.includes(email)) {
      res.status(403).json({ error: 'Administrator access with verified email is required.' });
      return;
    }

    const smtp = getSmtpConfig();
    res.json({
      configured: smtp.configured,
      checks: {
        SMTP_HOST: Boolean(process.env.SMTP_HOST?.trim()),
        SMTP_PORT: Boolean(process.env.SMTP_PORT?.trim()),
        SMTP_USER: Boolean(process.env.SMTP_USER?.trim()),
        SMTP_APP_PASSWORD: Boolean(process.env.SMTP_APP_PASSWORD?.trim()),
        EMAIL_FROM: Boolean(process.env.EMAIL_FROM?.trim()),
        OTP_HMAC_SECRET: Boolean(process.env.OTP_HMAC_SECRET?.trim()),
      },
      storageMode: 'ephemeral-memory',
      adminBootstrapEmails: ADMIN_BOOTSTRAP_EMAILS,
      firebaseProjectId: projectId,
    });
  });

  // Transcode any uploaded story video (including HEVC/H.265, MOV, 3GP, MKV) into universally playable H.264 MP4.
  // Temp files are stored strictly in os.tmpdir() and removed immediately after the response finishes.
  app.post(
    '/api/media/transcode-story-video',
    createRateLimitMiddleware(videoTranscodeLimiter, 'Too many video conversion requests'),
    express.raw({ type: ['video/*', 'application/octet-stream'], limit: '30mb' }),
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const decoded = await verifyBearerToken(req);
      if (!decoded) {
        res.status(401).json({ error: 'Authentication required to optimize video.' });
        return;
      }

      const raw = req.body;
      if (!Buffer.isBuffer(raw) || raw.length === 0) {
        res.status(400).json({ error: 'Empty video payload.' });
        return;
      }
      if (raw.length > 30 * 1024 * 1024) {
        res.status(413).json({ error: 'Video must be 30 MB or smaller.' });
        return;
      }
      // Block executable binary headers defensively
      if (
        (raw.length >= 2 && raw[0] === 0x4d && raw[1] === 0x5a) ||
        (raw.length >= 4 && raw[0] === 0x7f && raw[1] === 0x45 && raw[2] === 0x4c && raw[3] === 0x46) ||
        (raw.length >= 2 && raw[0] === 0x23 && raw[1] === 0x21)
      ) {
        res.status(400).json({ error: 'Unsupported binary file.' });
        return;
      }

      const mode = req.query.mode === 'inline' ? 'inline' : 'preview';
      const MAX_INLINE_BYTES = 645_000;
      const MAX_DURATION_SEC = 30;
      const token = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
      const inPath = path.join(os.tmpdir(), `hax_in_${token}.bin`);
      const outPath = path.join(os.tmpdir(), `hax_out_${token}.mp4`);

      const cleanup = () => {
        try {
          if (fs.existsSync(inPath)) fs.unlinkSync(inPath);
        } catch {
          // ignore
        }
        try {
          if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
        } catch {
          // ignore
        }
      };

      try {
        fs.writeFileSync(inPath, raw);

        // Probe input duration safely (no shell)
        let probedDuration = 0;
        try {
          const { stdout } = await execFileAsync(
            'ffprobe',
            [
              '-v', 'error',
              '-show_entries', 'format=duration',
              '-of', 'default=noprint_wrappers=1:nokey=1',
              inPath,
            ],
            { timeout: 10_000 },
          );
          const parsed = Number.parseFloat(stdout.trim());
          if (Number.isFinite(parsed) && parsed > 0) {
            probedDuration = parsed;
          }
        } catch {
          probedDuration = 0;
        }

        const effectiveDuration = Math.max(
          1,
          Math.min(MAX_DURATION_SEC, probedDuration > 0 ? probedDuration : 15),
        );

        const buildVideoFilter = (maxW: number) =>
          `scale='min(${maxW},iw)':'-2',scale=trunc(iw/2)*2:trunc(ih/2)*2`;

        if (mode === 'preview') {
          await execFileAsync(
            'ffmpeg',
            [
              '-y',
              '-i', inPath,
              '-t', String(MAX_DURATION_SEC),
              '-vf', buildVideoFilter(540),
              '-c:v', 'libx264',
              '-profile:v', 'baseline',
              '-level', '3.0',
              '-preset', 'veryfast',
              '-crf', '28',
              '-pix_fmt', 'yuv420p',
              '-c:a', 'aac',
              '-b:a', '64k',
              '-ar', '44100',
              '-ac', '1',
              '-movflags', '+faststart',
              outPath,
            ],
            { timeout: 45_000 },
          );
        } else {
          // Inline mode: target ~575 KB MP4 so base64 data URL stays comfortably under 900,000 chars
          const tryInlinePass = async (maxW: number, targetBytes: number, withAudio: boolean, fps: number) => {
            const totalKbps = Math.max(85, Math.floor((targetBytes * 8) / effectiveDuration / 1000));
            const audioKbps = withAudio ? 32 : 0;
            const videoKbps = Math.max(55, Math.floor((totalKbps - audioKbps) * 0.85));
            const args = [
              '-y',
              '-i', inPath,
              '-t', String(MAX_DURATION_SEC),
              '-vf', buildVideoFilter(maxW),
              '-r', String(fps),
              '-c:v', 'libx264',
              '-profile:v', 'baseline',
              '-level', '3.0',
              '-preset', 'veryfast',
              '-b:v', `${videoKbps}k`,
              '-maxrate', `${Math.round(videoKbps * 1.25)}k`,
              '-bufsize', `${Math.round(videoKbps * 2)}k`,
              '-pix_fmt', 'yuv420p',
            ];
            if (withAudio) {
              args.push('-c:a', 'aac', '-b:a', `${audioKbps}k`, '-ar', '22050', '-ac', '1');
            } else {
              args.push('-an');
            }
            args.push('-movflags', '+faststart', outPath);
            await execFileAsync('ffmpeg', args, { timeout: 45_000 });
            return fs.statSync(outPath).size;
          };

          const size1 = await tryInlinePass(420, 560_000, effectiveDuration <= 22, 20);
          if (size1 > MAX_INLINE_BYTES) {
            const size2 = await tryInlinePass(320, 490_000, false, 15);
            if (size2 > MAX_INLINE_BYTES) {
              const size3 = await tryInlinePass(240, 430_000, false, 12);
              if (size3 > MAX_INLINE_BYTES) {
                res.status(422).json({
                  error: 'Clip is still too large after compression. Try a shorter clip.',
                });
                return;
              }
            }
          }
        }

        const outBuffer = fs.readFileSync(outPath);
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('X-Story-Mime', 'video/mp4');
        res.setHeader('X-Story-Duration', String(Math.max(1, Math.min(MAX_DURATION_SEC, Math.round(effectiveDuration)))));
        res.status(200).send(outBuffer);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('[VIDEO TRANSCODE ERROR]', msg.slice(0, 240));
        res.status(422).json({
          error: 'Could not convert this video. Try a standard MP4 or WebM clip.',
        });
      } finally {
        cleanup();
      }
    },
  );

  // Mount Vite middleware in development or serve built dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distPath));
    app.use((req: Request, res: Response, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api/')) {
        res.sendFile(path.join(distPath, 'index.html'));
        return;
      }
      next();
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`HAXCHAT server running on http://0.0.0.0:${PORT} (project: ${projectId})`);
  });
}

void startServer();
