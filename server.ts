import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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

dotenv.config();

const ROOT_DIR = import.meta.dirname;
const PORT = Number(process.env.PORT || 3000);
const ADMIN_BOOTSTRAP_EMAIL = 'barelanilesh483@gmail.com';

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
  const host = (process.env.SMTP_HOST || '').trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_APP_PASSWORD || '').trim();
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

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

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
  app.post('/api/otp/send', async (req: Request, res: Response) => {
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
        error: 'Email OTP delivery is not configured on this server yet.',
        missingEnvVars: smtp.missing,
        setupHint:
          'Configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_APP_PASSWORD (Gmail App Password), EMAIL_FROM, and OTP_HMAC_SECRET in your server environment secrets.',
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
        auth: {
          user: smtp.user,
          pass: smtp.pass,
        },
        connectionTimeout: 12_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
      });

      await transporter.sendMail({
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
      });
    } catch {
      // Clear challenge so user can retry immediately if SMTP rejected/timed out
      otpStore.clearChallenge(decoded.email);
      res.status(502).json({
        error:
          'Unable to send verification email via SMTP. Verify your Gmail App Password, SMTP_HOST/PORT, and EMAIL_FROM settings.',
      });
    }
  });

  // Verify 6-digit email OTP
  app.post('/api/otp/verify', async (req: Request, res: Response) => {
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
        : 'OTP verified by HAXCHAT server. Because this project runs on the Firebase Starter Tier without Admin SDK IAM permissions, please also click the Firebase verification link sent to your inbox so Firestore security rules recognize your verified session.',
    });
  });

  // Protected admin-only SMTP configuration checklist (booleans only, never values)
  app.get('/api/admin/smtp-status', async (req: Request, res: Response) => {
    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const email = (decoded.email || '').toLowerCase();
    if (!decoded.email_verified || email !== ADMIN_BOOTSTRAP_EMAIL) {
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
      adminBootstrapEmail: ADMIN_BOOTSTRAP_EMAIL,
      firebaseProjectId: projectId,
    });
  });

  // Mount Vite middleware in development or serve built dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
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
