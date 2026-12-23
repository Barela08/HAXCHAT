import crypto from 'node:crypto';

export const OTP_LENGTH = 6;
export const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_SENDS_PER_HOUR = 5;
export const OTP_RATE_WINDOW_MS = 60 * 60 * 1000; // 1 hour

export interface OtpChallenge {
  uid: string;
  email: string;
  salt: string;
  hash: string;
  createdAt: number;
  expiresAt: number;
  attempts: number;
  used: boolean;
}

export interface SendRateBucket {
  timestamps: number[];
}

export type VerifyOtpResult =
  | { ok: true; uid: string; email: string; verifiedAt: number }
  | {
      ok: false;
      reason: 'invalid_format' | 'not_found' | 'expired' | 'already_used' | 'max_attempts' | 'mismatch';
      attemptsRemaining?: number;
    };

export type CanSendResult =
  | { ok: true }
  | { ok: false; reason: 'cooldown' | 'rate_limited'; retryAfterSeconds: number };

export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function generateSalt(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function hashOtp(code: string, salt: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${salt}:${code}`)
    .digest('hex');
}

export function verifyOtpHash(code: string, salt: string, expectedHash: string, secret: string): boolean {
  const actual = Buffer.from(hashOtp(code, salt, secret), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function signVerificationReceipt(
  payload: { uid: string; email: string; verifiedAt: number },
  secret: string,
): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function isValidOtpFormat(code: string): boolean {
  return /^\d{6}$/.test(code.trim());
}

export function maskEmail(email: string): string {
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0) return '***';
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (local.length <= 2) {
    return `${local[0] || '*'}***@${domain}`;
  }
  return `${local.slice(0, 2)}${'*'.repeat(Math.min(4, Math.max(2, local.length - 2)))}${local.slice(-1)}@${domain}`;
}

export function buildOtpEmailText(code: string, ttlMinutes = 5): string {
  return [
    'HAXCHAT — Verify Your Email Address',
    '',
    `Your 6-digit verification code is: ${code}`,
    '',
    `This code expires in ${ttlMinutes} minutes and can only be used once.`,
    'If you did not request this code, you can safely ignore this email.',
    '',
    'Never share this code with anyone. HackifyPro will never ask for it.',
    '',
    'Connect Freely. Communicate Securely.',
    'HAXCHAT — Powered by HackifyPro',
    'https://haxchat.nileshbarela.site',
  ].join('\n');
}

export function buildOtpEmailHtml(code: string, ttlMinutes = 5): string {
  const spaced = code.split('').join(' ');
  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#080D0B;font-family:Arial,Helvetica,sans-serif;color:#ECF4EE;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;margin:0 auto;background-color:#111A14;border:1px solid #22352A;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="padding:28px 28px 16px 28px;border-bottom:1px solid #1B2B21;">
          <div style="font-size:20px;font-weight:800;letter-spacing:0.06em;color:#39E879;">HAXCHAT</div>
          <div style="font-size:12px;color:#8CA695;margin-top:4px;">Powered by HackifyPro</div>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <h1 style="margin:0 0 12px 0;font-size:22px;font-weight:700;color:#ECF4EE;">Verify Your Email</h1>
          <p style="margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#B4C8BB;">
            Enter the 6-digit verification code below to confirm your email address for HAXCHAT.
          </p>
          <div style="margin:0 0 20px 0;padding:18px;text-align:center;background-color:#080D0B;border:1px solid #39E879;border-radius:12px;font-family:monospace;font-size:32px;font-weight:700;letter-spacing:0.18em;color:#39E879;">
            ${spaced}
          </div>
          <p style="margin:0 0 8px 0;font-size:13px;line-height:1.5;color:#B4C8BB;">
            This code expires in <strong>${ttlMinutes} minutes</strong> and can only be used once.
          </p>
          <p style="margin:0;font-size:12px;line-height:1.5;color:#8CA695;">
            If you did not create a HAXCHAT account or request this code, you can safely ignore this message. Never share this code with anyone.
          </p>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;border-top:1px solid #1B2B21;font-size:11px;color:#738E7D;">
          Connect Freely. Communicate Securely. &middot; https://haxchat.nileshbarela.site
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export class OtpStore {
  private readonly secret: string;
  private readonly challenges: Map<string, OtpChallenge>;
  private readonly emailRateBuckets: Map<string, SendRateBucket>;
  private readonly ipRateBuckets: Map<string, SendRateBucket>;

  constructor(secret: string) {
    this.secret = secret;
    this.challenges = new Map();
    this.emailRateBuckets = new Map();
    this.ipRateBuckets = new Map();
  }

  private normalizeKey(email: string): string {
    return email.trim().toLowerCase();
  }

  private pruneBucket(bucket: SendRateBucket | undefined, now: number): number[] {
    if (!bucket) return [];
    return bucket.timestamps.filter((ts) => now - ts < OTP_RATE_WINDOW_MS);
  }

  canSend(email: string, ip: string, now = Date.now()): CanSendResult {
    const emailKey = this.normalizeKey(email);
    const existing = this.challenges.get(emailKey);
    if (existing && now - existing.createdAt < OTP_RESEND_COOLDOWN_MS) {
      const retryAfterSeconds = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - existing.createdAt)) / 1000);
      return { ok: false, reason: 'cooldown', retryAfterSeconds: Math.max(1, retryAfterSeconds) };
    }

    const emailTs = this.pruneBucket(this.emailRateBuckets.get(emailKey), now);
    if (emailTs.length >= OTP_MAX_SENDS_PER_HOUR) {
      const oldest = emailTs[0] ?? now;
      const retryAfterSeconds = Math.ceil((OTP_RATE_WINDOW_MS - (now - oldest)) / 1000);
      return { ok: false, reason: 'rate_limited', retryAfterSeconds: Math.max(1, retryAfterSeconds) };
    }

    const ipKey = ip.trim() || 'unknown';
    const ipTs = this.pruneBucket(this.ipRateBuckets.get(ipKey), now);
    if (ipTs.length >= OTP_MAX_SENDS_PER_HOUR * 4) {
      const oldest = ipTs[0] ?? now;
      const retryAfterSeconds = Math.ceil((OTP_RATE_WINDOW_MS - (now - oldest)) / 1000);
      return { ok: false, reason: 'rate_limited', retryAfterSeconds: Math.max(1, retryAfterSeconds) };
    }

    return { ok: true };
  }

  createChallenge(
    uid: string,
    email: string,
    ip: string,
    now = Date.now(),
    forcedCode?: string,
  ): { code: string; expiresAt: number; resendAvailableAt: number } {
    const emailKey = this.normalizeKey(email);
    const code = forcedCode ?? generateOtpCode();
    const salt = generateSalt();
    const hash = hashOtp(code, salt, this.secret);
    const expiresAt = now + OTP_TTL_MS;

    // Overwriting automatically invalidates any previous OTP for this email
    this.challenges.set(emailKey, {
      uid,
      email: emailKey,
      salt,
      hash,
      createdAt: now,
      expiresAt,
      attempts: 0,
      used: false,
    });

    const emailTs = this.pruneBucket(this.emailRateBuckets.get(emailKey), now);
    emailTs.push(now);
    this.emailRateBuckets.set(emailKey, { timestamps: emailTs });

    const ipKey = ip.trim() || 'unknown';
    const ipTs = this.pruneBucket(this.ipRateBuckets.get(ipKey), now);
    ipTs.push(now);
    this.ipRateBuckets.set(ipKey, { timestamps: ipTs });

    return {
      code,
      expiresAt,
      resendAvailableAt: now + OTP_RESEND_COOLDOWN_MS,
    };
  }

  verify(uid: string, email: string, rawCode: string, now = Date.now()): VerifyOtpResult {
    const code = rawCode.trim();
    if (!isValidOtpFormat(code)) {
      return { ok: false, reason: 'invalid_format' };
    }

    const emailKey = this.normalizeKey(email);
    const challenge = this.challenges.get(emailKey);
    if (!challenge || challenge.uid !== uid) {
      return { ok: false, reason: 'not_found' };
    }

    if (challenge.used) {
      return { ok: false, reason: 'already_used' };
    }

    if (now > challenge.expiresAt) {
      return { ok: false, reason: 'expired' };
    }

    if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
      return { ok: false, reason: 'max_attempts', attemptsRemaining: 0 };
    }

    const matched = verifyOtpHash(code, challenge.salt, challenge.hash, this.secret);
    if (!matched) {
      challenge.attempts += 1;
      const attemptsRemaining = Math.max(0, OTP_MAX_ATTEMPTS - challenge.attempts);
      if (attemptsRemaining === 0) {
        return { ok: false, reason: 'max_attempts', attemptsRemaining: 0 };
      }
      return { ok: false, reason: 'mismatch', attemptsRemaining };
    }

    // Single-use consumption
    challenge.used = true;
    return {
      ok: true,
      uid: challenge.uid,
      email: challenge.email,
      verifiedAt: now,
    };
  }

  getMeta(email: string): { expiresAt: number; resendAvailableAt: number; used: boolean } | null {
    const challenge = this.challenges.get(this.normalizeKey(email));
    if (!challenge) return null;
    return {
      expiresAt: challenge.expiresAt,
      resendAvailableAt: challenge.createdAt + OTP_RESEND_COOLDOWN_MS,
      used: challenge.used,
    };
  }

  clearChallenge(email: string): void {
    this.challenges.delete(this.normalizeKey(email));
  }
}
