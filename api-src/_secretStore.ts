import crypto from 'node:crypto';
import { getSupabaseAdminClient, getSupabaseServerConfig } from './_supabaseAdmin.js';

export interface StoredSmtpSecret {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
}

export interface StoredSmtpMetadata {
  configured: boolean;
  host: string;
  port: number;
  user: string;
  from: string;
  hasPassword: boolean;
  updatedBy?: string | null;
  updatedAt?: string | null;
}

export interface BrandConfig {
  appName: string;
  companyName: string;
  tagline: string;
  supportEmail: string;
  siteUrl: string;
  alertSenderName: string;
}

const ALLOWED_SMTP_PORTS = new Set([25, 465, 587, 2525]);

function deriveEncryptionKey(): { key: Buffer | null; source: string } {
  const explicit = (process.env.CONFIG_ENCRYPTION_KEY || '').trim();
  if (explicit) {
    return { key: crypto.createHash('sha256').update(`haxchat-cfg:${explicit}`).digest(), source: 'CONFIG_ENCRYPTION_KEY' };
  }
  const hmac = (process.env.OTP_HMAC_SECRET || '').trim();
  if (hmac) {
    return { key: crypto.createHash('sha256').update(`haxchat-cfg:${hmac}`).digest(), source: 'OTP_HMAC_SECRET' };
  }
  const sbSecret = (
    process.env.HAXCHAT_SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.HAXCHAT_SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    ''
  ).trim();
  if (sbSecret) {
    return { key: crypto.createHash('sha256').update(`haxchat-cfg:${sbSecret}`).digest(), source: 'SUPABASE_SECRET_KEY' };
  }
  return { key: null, source: 'none' };
}

export function isEncryptionReady(): boolean {
  return deriveEncryptionKey().key !== null;
}

/**
 * Encrypts a JSON-serializable secret object using AES-256-GCM.
 * Format: v1:<iv_base64>:<authTag_base64>:<ciphertext_base64>
 */
export function encryptSecretPayload(payload: object): string {
  const { key } = deriveEncryptionKey();
  if (!key) {
    throw new Error('Server encryption key is not configured (set CONFIG_ENCRYPTION_KEY or SUPABASE_SECRET_KEY).');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecretPayload<T>(encoded: string): T | null {
  const { key } = deriveEncryptionKey();
  if (!key || !encoded || !encoded.startsWith('v1:')) return null;
  const parts = encoded.split(':');
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const ciphertext = Buffer.from(parts[3], 'base64');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8')) as T;
  } catch {
    return null;
  }
}

export function isPrivateOrLoopbackHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === 'localhost' || h === '0.0.0.0' || h === '::1' || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

export function validateSmtpInput(raw: {
  host?: unknown;
  port?: unknown;
  user?: unknown;
  pass?: unknown;
  from?: unknown;
  keepExistingPass?: boolean;
}): { ok: true; value: Omit<StoredSmtpSecret, 'pass'> & { pass?: string } } | { ok: false; error: string } {
  const user = typeof raw.user === 'string' ? raw.user.trim() : '';
  const rawHost = typeof raw.host === 'string' ? raw.host.trim() : '';
  const host = rawHost || (/@gmail\.com$/i.test(user) ? 'smtp.gmail.com' : '');
  const portNum = Number(raw.port ?? 465);
  const rawPass = typeof raw.pass === 'string' ? raw.pass : '';
  const pass = rawPass.replace(/\s+/g, '');
  const from = typeof raw.from === 'string' && raw.from.trim() ? raw.from.trim() : user;

  if (!host || host.length > 253 || !/^[a-zA-Z0-9.-]+$/.test(host) || host.includes('..') || !host.includes('.')) {
    return { ok: false, error: 'Enter a valid SMTP hostname (for example, smtp.gmail.com).' };
  }
  if (isPrivateOrLoopbackHost(host)) {
    return { ok: false, error: 'Private or loopback SMTP hostnames are not allowed.' };
  }
  if (!Number.isInteger(portNum) || !ALLOWED_SMTP_PORTS.has(portNum)) {
    return { ok: false, error: 'SMTP port must be 465, 587, 25, or 2525.' };
  }
  if (!user || user.length > 254 || /[\r\n\s]/.test(user)) {
    return { ok: false, error: 'Enter a valid SMTP username or email address.' };
  }
  if (!from || from.length > 254 || /[\r\n]/.test(from)) {
    return { ok: false, error: 'Enter a valid Sender (From) address without line breaks.' };
  }
  const emailMatch = from.match(/<([^<>]+)>/);
  const extractedEmail = (emailMatch ? emailMatch[1] : from).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(extractedEmail)) {
    return { ok: false, error: 'Sender (From) must include a valid email address.' };
  }
  if (!pass && !raw.keepExistingPass) {
    return { ok: false, error: 'Enter your SMTP password or Gmail App Password.' };
  }
  if (pass && pass.length > 256) {
    return { ok: false, error: 'SMTP password is too long.' };
  }

  return {
    ok: true,
    value: {
      host,
      port: portNum,
      user,
      from,
      ...(pass ? { pass } : {}),
    },
  };
}

// Short warm-instance cache to reduce DB reads during email bursts
let cachedSmtpSecret: { value: StoredSmtpSecret | null; meta: StoredSmtpMetadata | null; fetchedAt: number } | null = null;
const SECRET_CACHE_TTL_MS = 30_000;

export function invalidateSmtpSecretCache(): void {
  cachedSmtpSecret = null;
}

export async function loadSmtpSecretFromDb(forceFresh = false): Promise<{
  secret: StoredSmtpSecret | null;
  meta: StoredSmtpMetadata | null;
  dbReady: boolean;
}> {
  const cfg = getSupabaseServerConfig();
  if (!cfg.supabaseConfigured) {
    return { secret: null, meta: null, dbReady: false };
  }
  if (!forceFresh && cachedSmtpSecret && Date.now() - cachedSmtpSecret.fetchedAt < SECRET_CACHE_TTL_MS) {
    return { secret: cachedSmtpSecret.value, meta: cachedSmtpSecret.meta, dbReady: true };
  }
  const supabase = getSupabaseAdminClient();
  if (!supabase) return { secret: null, meta: null, dbReady: false };

  try {
    const { data, error } = await supabase
      .from('server_secrets')
      .select('id, payload_encrypted, metadata, updated_by, updated_at')
      .eq('id', 'smtp')
      .maybeSingle();

    if (error) {
      return { secret: null, meta: null, dbReady: false };
    }
    if (!data) {
      cachedSmtpSecret = { value: null, meta: null, fetchedAt: Date.now() };
      return { secret: null, meta: null, dbReady: true };
    }

    const decrypted = decryptSecretPayload<StoredSmtpSecret>(String(data.payload_encrypted || ''));
    const rawMeta = (data.metadata && typeof data.metadata === 'object' ? data.metadata : {}) as Record<string, unknown>;
    const meta: StoredSmtpMetadata = {
      configured: Boolean(decrypted && decrypted.host && decrypted.user && decrypted.pass && decrypted.from),
      host: typeof rawMeta.host === 'string' ? rawMeta.host : decrypted?.host || '',
      port: typeof rawMeta.port === 'number' ? rawMeta.port : decrypted?.port || 465,
      user: typeof rawMeta.user === 'string' ? rawMeta.user : decrypted?.user || '',
      from: typeof rawMeta.from === 'string' ? rawMeta.from : decrypted?.from || '',
      hasPassword: Boolean(decrypted?.pass),
      updatedBy: typeof data.updated_by === 'string' ? data.updated_by : null,
      updatedAt: typeof data.updated_at === 'string' ? data.updated_at : null,
    };

    cachedSmtpSecret = { value: decrypted, meta, fetchedAt: Date.now() };
    return { secret: decrypted, meta, dbReady: true };
  } catch {
    return { secret: null, meta: null, dbReady: false };
  }
}

export async function saveSmtpSecretToDb(
  secret: StoredSmtpSecret,
  updatedByUid: string,
): Promise<{ ok: true; meta: StoredSmtpMetadata } | { ok: false; error: string }> {
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return {
      ok: false,
      error: 'Encrypted database storage requires SUPABASE_URL and SUPABASE_SECRET_KEY on the server.',
    };
  }
  let encrypted: string;
  try {
    encrypted = encryptSecretPayload(secret);
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Server encryption key is not configured (set CONFIG_ENCRYPTION_KEY or SUPABASE_SECRET_KEY).',
    };
  }
  const updatedAt = new Date().toISOString();
  const metadata = {
    host: secret.host,
    port: secret.port,
    user: secret.user,
    from: secret.from,
    hasPassword: true,
  };

  const { error } = await supabase.from('server_secrets').upsert(
    {
      id: 'smtp',
      payload_encrypted: encrypted,
      metadata,
      updated_by: updatedByUid,
      updated_at: updatedAt,
    },
    { onConflict: 'id' },
  );

  if (error) {
    return {
      ok: false,
      error: error.message.includes('server_secrets')
        ? 'Run the latest supabase/schema.sql in Supabase SQL Editor to create the server_secrets table.'
        : `Failed to save encrypted SMTP config: ${error.message}`,
    };
  }

  invalidateSmtpSecretCache();
  return {
    ok: true,
    meta: {
      configured: true,
      host: secret.host,
      port: secret.port,
      user: secret.user,
      from: secret.from,
      hasPassword: true,
      updatedBy: updatedByUid,
      updatedAt,
    },
  };
}

export async function deleteSmtpSecretFromDb(): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabaseAdminClient();
  if (!supabase) return { ok: false, error: 'Supabase server client is not configured.' };
  const { error } = await supabase.from('server_secrets').delete().eq('id', 'smtp');
  if (error) return { ok: false, error: error.message };
  invalidateSmtpSecretCache();
  return { ok: true };
}

const DEFAULT_BRAND: BrandConfig = {
  appName: 'HAXCHAT',
  companyName: 'HackifyPro',
  tagline: 'Connect Freely. Communicate Securely.',
  supportEmail: 'hackifypro@gmail.com',
  siteUrl: 'https://haxchat.nileshbarela.site',
  alertSenderName: 'HackifyPro Alert',
};

let cachedBrand: { value: BrandConfig; fetchedAt: number } | null = null;

export async function resolveBrandConfig(): Promise<BrandConfig> {
  if (cachedBrand && Date.now() - cachedBrand.fetchedAt < 60_000) {
    return cachedBrand.value;
  }
  const supabase = getSupabaseAdminClient();
  if (!supabase) return DEFAULT_BRAND;
  try {
    const { data, error } = await supabase
      .from('app_config')
      .select('payload')
      .eq('id', 'platform')
      .maybeSingle();
    if (error || !data || !data.payload || typeof data.payload !== 'object') {
      return DEFAULT_BRAND;
    }
    const p = data.payload as Record<string, unknown>;
    const brand: BrandConfig = {
      appName: typeof p.appName === 'string' && p.appName.trim() ? p.appName.trim().slice(0, 60) : DEFAULT_BRAND.appName,
      companyName:
        typeof p.companyName === 'string' && p.companyName.trim()
          ? p.companyName.trim().slice(0, 60)
          : DEFAULT_BRAND.companyName,
      tagline: typeof p.tagline === 'string' && p.tagline.trim() ? p.tagline.trim().slice(0, 140) : DEFAULT_BRAND.tagline,
      supportEmail:
        typeof p.supportEmail === 'string' && p.supportEmail.trim()
          ? p.supportEmail.trim().slice(0, 254)
          : DEFAULT_BRAND.supportEmail,
      siteUrl:
        typeof p.siteUrl === 'string' && p.siteUrl.trim() ? p.siteUrl.trim().slice(0, 200) : DEFAULT_BRAND.siteUrl,
      alertSenderName:
        typeof p.alertSenderName === 'string' && p.alertSenderName.trim()
          ? p.alertSenderName.trim().slice(0, 80)
          : DEFAULT_BRAND.alertSenderName,
    };
    cachedBrand = { value: brand, fetchedAt: Date.now() };
    return brand;
  } catch {
    return DEFAULT_BRAND;
  }
}
