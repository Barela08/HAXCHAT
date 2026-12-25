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
import { resolveBrandConfig } from './api-src/_secretStore.ts';
import {
  ADMIN_EMAIL_CATEGORIES,
  ALLOWED_EMAIL_CATEGORIES,
  buildEmailPayload,
  checkRateLimitOrReject,
  deliverEmailViaSmtp,
  emailCooldownLimiter,
  emailSendAdminLimiter,
  emailSendUserLimiter,
  emailStatusLimiter,
  isCallerAdmin,
  isValidEmailAddress,
  resolveSmtpConfig,
  type AllowedEmailCategory,
} from './api-src/_shared.ts';
import adminBroadcastEmailHandler from './api-src/admin/broadcast-email.ts';
import smtpConfigHandler from './api-src/admin/smtp-config.ts';
import cronCleanupHandler from './api-src/cron/cleanup-updates.ts';
import hybridHardDeleteHandler from './api-src/hybrid/hard-delete.ts';
import hybridMirrorHandler from './api-src/hybrid/mirror.ts';
import hybridStatusHandler from './api-src/hybrid/status.ts';
import hybridSyncHandler from './api-src/hybrid/sync.ts';
import mediaUploadHandler from './api-src/media/upload.ts';
import pushConfigHandler from './api-src/push/config.ts';
import pushSendHandler from './api-src/push/send.ts';
import pushSubscribeHandler from './api-src/push/subscribe.ts';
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
  customToken?: string;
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

function createRateLimitMiddleware(limiter: Pick<SlidingWindowLimiter, 'consume'>, messagePrefix: string) {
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
    if (req.path.startsWith('/devices/pair/status/') || req.path === '/email/send') {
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

  // Hybrid Firebase RTDB + Supabase PostgreSQL + Supabase Storage routes (shared with Vercel)
  app.all('/api/media/upload', (req: Request, res: Response) => {
    void mediaUploadHandler(req, res);
  });
  app.all('/api/hybrid/status', (req: Request, res: Response) => {
    void hybridStatusHandler(req, res);
  });
  app.all('/api/hybrid/mirror', (req: Request, res: Response) => {
    void hybridMirrorHandler(req, res);
  });
  app.all('/api/hybrid/sync', (req: Request, res: Response) => {
    void hybridSyncHandler(req, res);
  });
  app.all('/api/hybrid/hard-delete', (req: Request, res: Response) => {
    void hybridHardDeleteHandler(req, res);
  });
  app.all('/api/admin/smtp-config', (req: Request, res: Response) => {
    void smtpConfigHandler(req, res);
  });
  app.all('/api/cron/cleanup-updates', (req: Request, res: Response) => {
    void cronCleanupHandler(req, res);
  });
  app.all('/api/admin/broadcast-email', (req: Request, res: Response) => {
    void adminBroadcastEmailHandler(req, res);
  });
  app.all('/api/push/config', (req: Request, res: Response) => {
    void pushConfigHandler(req, res);
  });
  app.all('/api/push/subscribe', (req: Request, res: Response) => {
    void pushSubscribeHandler(req, res);
  });
  app.all('/api/push/send', (req: Request, res: Response) => {
    void pushSendHandler(req, res);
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
  app.get('/api/otp/status', async (_req: Request, res: Response) => {
    const smtp = await resolveSmtpConfig();
    res.json({
      configured: smtp.configured,
      host: smtp.configured ? smtp.host : null,
      ttlMinutes: Math.round(OTP_TTL_MS / 60000),
      resendCooldownSeconds: Math.round(OTP_RESEND_COOLDOWN_MS / 1000),
      storageMode: smtp.source === 'database' ? 'encrypted-db' : 'ephemeral-memory',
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

    const smtp = await resolveSmtpConfig();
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
  app.get(
    '/api/email/status',
    createRateLimitMiddleware(emailStatusLimiter, 'Too many status checks'),
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const decoded = await verifyBearerToken(req);
      if (!decoded) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const smtp = await resolveSmtpConfig();
      const admin = isCallerAdmin(decoded);
      res.json({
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
    },
  );

  app.post(
    '/api/email/send',
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const decoded = await verifyBearerToken(req);
      if (!decoded) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const callerIsAdmin = isCallerAdmin(decoded);

      const rawCategory = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
      if (!ALLOWED_EMAIL_CATEGORIES.includes(rawCategory as AllowedEmailCategory)) {
        res.status(400).json({ error: 'Invalid email category.' });
        return;
      }
      const category = rawCategory as AllowedEmailCategory;

      if (ADMIN_EMAIL_CATEGORIES.includes(category) && !callerIsAdmin) {
        res.status(403).json({ error: 'Administrator privileges required to send this email.' });
        return;
      }

      const callerEmail = (decoded.email || '').trim().toLowerCase();
      const requestedTo = typeof req.body?.toEmail === 'string' ? req.body.toEmail.trim() : '';
      const toEmail = ADMIN_EMAIL_CATEGORIES.includes(category)
        ? (requestedTo || callerEmail).slice(0, 254)
        : callerEmail.slice(0, 254);

      if (!isValidEmailAddress(toEmail)) {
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
      res.status(200).json(result);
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
    const oneTimeCustomToken =
      session.status === 'approved' && session.customToken ? session.customToken : null;
    if (oneTimeCustomToken) {
      delete session.customToken;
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
      customToken: oneTimeCustomToken,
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

      // Best-effort single-use Firebase custom token so /webhaxchat opens signed in automatically
      // like WhatsApp Web (only succeeds when server has signing credentials configured).
      let customToken: string | undefined;
      try {
        customToken = await adminAuth.createCustomToken(decoded.uid, {
          linkedDeviceId: approvedDeviceId,
        });
      } catch {
        customToken = undefined;
      }

      session.status = 'approved';
      session.approvedAt = approvedAt;
      session.approvedByUid = decoded.uid;
      session.approvedDeviceId = approvedDeviceId;
      session.approvalReceipt = approvalReceipt;
      if (customToken) {
        session.customToken = customToken;
      }

      res.json({
        approved: true,
        autoSignInAvailable: Boolean(customToken),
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

    const smtp = await resolveSmtpConfig();
    res.json({
      configured: smtp.configured,
      source: smtp.source,
      checks: {
        SMTP_HOST: Boolean(smtp.host),
        SMTP_PORT: Boolean(smtp.port),
        SMTP_USER: Boolean(smtp.user),
        SMTP_APP_PASSWORD: Boolean(smtp.pass),
        EMAIL_FROM: Boolean(smtp.from),
        OTP_HMAC_SECRET: Boolean(process.env.OTP_HMAC_SECRET?.trim()),
      },
      storageMode: smtp.source === 'database' ? 'encrypted-db' : 'ephemeral-memory',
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
              '-preset', 'ultrafast',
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
          // Inline mode: target ~575 KB MP4 so base64 data URL stays comfortably under 900,000 chars.
          // Always try to preserve AAC audio first so story clips have sound!
          const tryInlinePass = async (
            maxW: number,
            targetBytes: number,
            audioKbps: number,
            fps: number,
          ) => {
            const totalKbps = Math.max(85, Math.floor((targetBytes * 8) / effectiveDuration / 1000));
            const videoKbps = Math.max(50, Math.floor((totalKbps - audioKbps) * 0.85));
            const args = [
              '-y',
              '-i', inPath,
              '-t', String(MAX_DURATION_SEC),
              '-vf', buildVideoFilter(maxW),
              '-r', String(fps),
              '-c:v', 'libx264',
              '-profile:v', 'baseline',
              '-level', '3.0',
              '-preset', 'ultrafast',
              '-b:v', `${videoKbps}k`,
              '-maxrate', `${Math.round(videoKbps * 1.25)}k`,
              '-bufsize', `${Math.round(videoKbps * 2)}k`,
              '-pix_fmt', 'yuv420p',
            ];
            if (audioKbps > 0) {
              args.push('-c:a', 'aac', '-b:a', `${audioKbps}k`, '-ar', '22050', '-ac', '1');
            } else {
              args.push('-an');
            }
            args.push('-movflags', '+faststart', outPath);
            await execFileAsync('ffmpeg', args, { timeout: 45_000 });
            return fs.statSync(outPath).size;
          };

          const size1 = await tryInlinePass(420, 560_000, effectiveDuration <= 30 ? 32 : 0, 20);
          if (size1 > MAX_INLINE_BYTES) {
            const size2 = await tryInlinePass(320, 490_000, 24, 15);
            if (size2 > MAX_INLINE_BYTES) {
              const size3 = await tryInlinePass(260, 430_000, 16, 12);
              if (size3 > MAX_INLINE_BYTES) {
                const size4 = await tryInlinePass(240, 430_000, 0, 12);
                if (size4 > MAX_INLINE_BYTES) {
                  res.status(422).json({
                    error: 'Clip is still too large after compression. Try a shorter clip.',
                  });
                  return;
                }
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
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      appType: 'spa',
    });
    // HMR is disabled in this environment; keep Vite client module helpers intact while
    // preventing @vite/client from opening a WebSocket to an unavailable port (24678).
    app.get('/@vite/client', async (_req: Request, res: Response, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) return next();
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled */',
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;',
          )
          .replace(
            'else throw new SendBeforeConnectError("invoke was called before connect");',
            'else return;',
          );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patched);
      } catch (err) {
        next(err);
      }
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
