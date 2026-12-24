/**
 * Client-side App Lock & Chat Lock storage, PBKDF2 hashing, and lockout logic.
 * Scoped per user UID in localStorage. Plaintext PINs/passwords are never stored.
 */

export type LockMode = 'pin' | 'password';

export type AutoLockTimeout = 'immediate' | '60' | '300' | '900' | '1800' | 'manual';

export interface StoredLockConfig {
  version: 1;
  mode: LockMode;
  saltHex: string;
  hashHex: string;
  iterations: number;
  appLockEnabled: boolean;
  autoLockTimeout: AutoLockTimeout;
  lockedChatIds: string[];
  failedAttempts: number;
  lockedUntilMs: number;
  updatedAtMs: number;
}

export const AUTO_LOCK_OPTIONS: Array<{ value: AutoLockTimeout; label: string; description: string }> = [
  { value: 'immediate', label: 'Immediately', description: 'Lock as soon as you leave or reload the app' },
  { value: '60', label: 'After 1 minute', description: 'Lock after 1 minute away or inactive' },
  { value: '300', label: 'After 5 minutes', description: 'Lock after 5 minutes away or inactive' },
  { value: '900', label: 'After 15 minutes', description: 'Lock after 15 minutes away or inactive' },
  { value: '1800', label: 'After 30 minutes', description: 'Lock after 30 minutes away or inactive' },
  { value: 'manual', label: 'Only on reload / manual lock', description: 'Stay unlocked until reload or Lock Now' },
];

export const MAX_LOCK_ATTEMPTS = 5;
export const LOCKOUT_DURATION_MS = 30_000;
const PBKDF2_ITERATIONS = 100_000;
const KEY_PREFIX = 'haxchat_lock_v1:';
const EVENT_NAME = 'haxchat:lock-updated';

export function getDefaultLockConfig(): StoredLockConfig {
  return {
    version: 1,
    mode: 'pin',
    saltHex: '',
    hashHex: '',
    iterations: PBKDF2_ITERATIONS,
    appLockEnabled: false,
    autoLockTimeout: '60',
    lockedChatIds: [],
    failedAttempts: 0,
    lockedUntilMs: 0,
    updatedAtMs: Date.now(),
  };
}

export function hasPasscodeConfigured(config: StoredLockConfig | null | undefined): boolean {
  return Boolean(config && config.saltHex && config.hashHex);
}

export function validatePasscodeFormat(mode: LockMode, raw: string): string | null {
  const value = raw.trim();
  if (mode === 'pin') {
    if (!/^\d{4,6}$/.test(value)) {
      return 'Enter a 4 to 6 digit numeric PIN.';
    }
    return null;
  }
  if (value.length < 4) {
    return 'Password must be at least 4 characters long.';
  }
  if (value.length > 32) {
    return 'Password must be 32 characters or fewer.';
  }
  return null;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function generateSaltHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(bytes);
}

/**
 * Derive a salted PBKDF2-SHA256 hash using Web Crypto API.
 */
export async function hashPasscode(
  passcode: string,
  saltHex: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<string> {
  const normalized = passcode.trim();
  const encoder = new TextEncoder();
  const subtle = typeof crypto !== 'undefined' ? crypto.subtle : undefined;
  if (!subtle) {
    throw new Error('Secure cryptography is unavailable in this browser context.');
  }
  const keyMaterial = await subtle.importKey('raw', encoder.encode(normalized), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const saltBytes = hexToBytes(saltHex);
  const derivedBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return bytesToHex(new Uint8Array(derivedBits));
}

export async function verifyPasscodeAgainstConfig(
  config: StoredLockConfig,
  attempt: string,
): Promise<boolean> {
  if (!hasPasscodeConfigured(config)) return false;
  const candidate = await hashPasscode(attempt, config.saltHex, config.iterations || PBKDF2_ITERATIONS);
  return constantTimeEqualHex(candidate, config.hashHex);
}

export function isLockoutActive(config: StoredLockConfig, nowMs = Date.now()): boolean {
  return config.lockedUntilMs > nowMs;
}

export function getLockoutRemainingSeconds(config: StoredLockConfig, nowMs = Date.now()): number {
  if (config.lockedUntilMs <= nowMs) return 0;
  return Math.max(1, Math.ceil((config.lockedUntilMs - nowMs) / 1000));
}

export function registerFailedAttempt(
  config: StoredLockConfig,
  nowMs = Date.now(),
): StoredLockConfig {
  const nextAttempts = config.failedAttempts + 1;
  const shouldLockout = nextAttempts >= MAX_LOCK_ATTEMPTS;
  return {
    ...config,
    failedAttempts: shouldLockout ? 0 : nextAttempts,
    lockedUntilMs: shouldLockout ? nowMs + LOCKOUT_DURATION_MS : 0,
    updatedAtMs: nowMs,
  };
}

export function registerSuccessfulAttempt(
  config: StoredLockConfig,
  nowMs = Date.now(),
): StoredLockConfig {
  return {
    ...config,
    failedAttempts: 0,
    lockedUntilMs: 0,
    updatedAtMs: nowMs,
  };
}

export function readLockConfig(uid: string): StoredLockConfig {
  if (!uid || typeof localStorage === 'undefined') return getDefaultLockConfig();
  try {
    const raw = localStorage.getItem(`${KEY_PREFIX}${uid}`);
    if (!raw) return getDefaultLockConfig();
    const parsed = JSON.parse(raw) as Partial<StoredLockConfig>;
    if (!parsed || typeof parsed !== 'object') return getDefaultLockConfig();
    return {
      version: 1,
      mode: parsed.mode === 'password' ? 'password' : 'pin',
      saltHex: typeof parsed.saltHex === 'string' ? parsed.saltHex : '',
      hashHex: typeof parsed.hashHex === 'string' ? parsed.hashHex : '',
      iterations:
        typeof parsed.iterations === 'number' && parsed.iterations >= 10_000
          ? parsed.iterations
          : PBKDF2_ITERATIONS,
      appLockEnabled: Boolean(parsed.appLockEnabled) && Boolean(parsed.hashHex && parsed.saltHex),
      autoLockTimeout: AUTO_LOCK_OPTIONS.some((o) => o.value === parsed.autoLockTimeout)
        ? (parsed.autoLockTimeout as AutoLockTimeout)
        : '60',
      lockedChatIds: Array.isArray(parsed.lockedChatIds)
        ? Array.from(new Set(parsed.lockedChatIds.filter((id): id is string => typeof id === 'string' && id.length > 0)))
        : [],
      failedAttempts: typeof parsed.failedAttempts === 'number' ? Math.max(0, parsed.failedAttempts) : 0,
      lockedUntilMs: typeof parsed.lockedUntilMs === 'number' ? Math.max(0, parsed.lockedUntilMs) : 0,
      updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : Date.now(),
    };
  } catch {
    return getDefaultLockConfig();
  }
}

export function writeLockConfig(uid: string, config: StoredLockConfig): void {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${KEY_PREFIX}${uid}`, JSON.stringify(config));
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { uid } }));
  } catch {
    // ignore storage quota errors
  }
}

export function clearLockConfig(uid: string): void {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(`${KEY_PREFIX}${uid}`);
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { uid } }));
  } catch {
    // ignore
  }
}

export function getLockEventName(): string {
  return EVENT_NAME;
}

export function isChatIdLocked(uid: string, conversationId: string): boolean {
  if (!uid || !conversationId) return false;
  const cfg = readLockConfig(uid);
  return cfg.lockedChatIds.includes(conversationId);
}
