// Validation constants synchronized verbatim with firebase-blueprint.json & firestore.rules
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 24;
export const USERNAME_PATTERN = /^[a-zA-Z0-9_]+$/;
export const DISPLAY_NAME_MIN = 1;
export const DISPLAY_NAME_MAX = 60;
export const BIO_MAX = 240;
export const MESSAGE_TEXT_MAX = 4000;
export const STORY_TEXT_MAX = 500;
export const COMMUNITY_NAME_MIN = 2;
export const COMMUNITY_NAME_MAX = 60;
export const COMMUNITY_DESC_MAX = 300;
export const CHANNEL_NAME_MIN = 2;
export const CHANNEL_NAME_MAX = 48;

export const RESERVED_USERNAMES = new Set([
  'admin',
  'administrator',
  'haxchat',
  'hackifypro',
  'support',
  'help',
  'security',
  'system',
  'official',
  'root',
  'mod',
  'moderator',
  'staff',
  'privacy',
  'terms',
  'about',
  'login',
  'register',
  'app',
  'chats',
  'calls',
  'updates',
  'communities',
  'settings',
  'api',
  'null',
  'undefined',
]);

export function normalizeUsername(username: string): string {
  return username.trim().replace(/^@+/, '').toLowerCase();
}

export function validateUsername(raw: string): string | null {
  const cleaned = raw.trim().replace(/^@+/, '');
  if (!cleaned) return 'Username is required.';
  if (cleaned.length < USERNAME_MIN) return `Username must be at least ${USERNAME_MIN} characters.`;
  if (cleaned.length > USERNAME_MAX) return `Username must be ${USERNAME_MAX} characters or fewer.`;
  if (!USERNAME_PATTERN.test(cleaned)) {
    return 'Username can only contain letters, numbers, and underscores.';
  }
  if (RESERVED_USERNAMES.has(cleaned.toLowerCase())) {
    return 'That username is reserved and unavailable.';
  }
  return null;
}

export function validateDisplayName(raw: string): string | null {
  const cleaned = raw.trim();
  if (cleaned.length < DISPLAY_NAME_MIN) return 'Full name is required.';
  if (cleaned.length > DISPLAY_NAME_MAX) return `Name must be ${DISPLAY_NAME_MAX} characters or fewer.`;
  return null;
}

export function validateEmail(raw: string): string | null {
  const cleaned = raw.trim();
  if (!cleaned) return 'Email address is required.';
  if (cleaned.length > 254) return 'Email address is too long.';
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (!emailRegex.test(cleaned)) return 'Enter a valid email address.';
  return null;
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too weak' | 'Weak' | 'Fair' | 'Strong' | 'Very strong';
}

export function getPasswordStrength(password: string): PasswordStrength {
  if (!password) return { score: 0, label: 'Too weak' };
  let score = 0;
  if (password.length >= 8) score++;
  if (password.length >= 12) score++;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score++;
  const clamped = Math.min(4, Math.max(0, score)) as 0 | 1 | 2 | 3 | 4;
  const labels: Record<0 | 1 | 2 | 3 | 4, PasswordStrength['label']> = {
    0: 'Too weak',
    1: 'Weak',
    2: 'Fair',
    3: 'Strong',
    4: 'Very strong',
  };
  return { score: clamped, label: labels[clamped] };
}

export function validatePassword(password: string): string | null {
  if (!password) return 'Password is required.';
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 128) return 'Password must be 128 characters or fewer.';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return 'Include at least one letter and one number.';
  }
  return null;
}

export function getConversationId(uidA: string, uidB: string): string {
  const [first, second] = [uidA.trim(), uidB.trim()].sort();
  return `${first}_${second}`;
}

export function generateSafeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14) + Date.now().toString(36);
  return `${prefix}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint8Array(8);
    crypto.getRandomValues(arr);
    for (let i = 0; i < arr.length; i++) {
      out += chars[arr[i] % chars.length];
    }
    return out;
  }
  for (let i = 0; i < 8; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function sanitizeUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Safely convert a Firestore Timestamp, serialized cache timestamp ({ seconds, nanoseconds }),
 * Date, epoch ms number, or ISO string into epoch milliseconds. Returns 0 for invalid/empty values.
 */
export function toMillisSafe(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof value === 'object') {
    const obj = value as {
      toMillis?: () => number;
      toDate?: () => Date;
      seconds?: unknown;
      nanoseconds?: unknown;
      _seconds?: unknown;
      _nanoseconds?: unknown;
    };
    if (typeof obj.toMillis === 'function') {
      try {
        const ms = obj.toMillis();
        return Number.isFinite(ms) ? ms : 0;
      } catch {
        return 0;
      }
    }
    if (typeof obj.toDate === 'function') {
      try {
        const ms = obj.toDate().getTime();
        return Number.isFinite(ms) ? ms : 0;
      } catch {
        return 0;
      }
    }
    const rawSec = typeof obj.seconds === 'number' ? obj.seconds : typeof obj._seconds === 'number' ? obj._seconds : null;
    if (rawSec !== null && Number.isFinite(rawSec)) {
      const rawNs =
        typeof obj.nanoseconds === 'number'
          ? obj.nanoseconds
          : typeof obj._nanoseconds === 'number'
            ? obj._nanoseconds
            : 0;
      const ms = rawSec * 1000 + Math.floor((Number.isFinite(rawNs) ? rawNs : 0) / 1_000_000);
      return Number.isFinite(ms) ? ms : 0;
    }
  }
  return 0;
}

/**
 * Safely convert any timestamp-like value to a valid Date, or null if empty/invalid.
 */
export function toDateSafe(value: unknown): Date | null {
  const ms = toMillisSafe(value);
  return ms > 0 ? new Date(ms) : null;
}

export function formatRelativeTime(dateMs: number | null | undefined): string {
  if (!dateMs) return '';
  const diffSec = Math.floor((Date.now() - dateMs) / 1000);
  if (diffSec < 60) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d`;
  return new Date(dateMs).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatMessageTime(dateMs: number | null | undefined): string {
  if (!dateMs) return '';
  return new Date(dateMs).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function formatCallDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) return `${hrs}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'H';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * Replace {name}, {{name}}, {firstName}, {{firstName}}, {username}, {{username}}
 * with the recipient's own name/username, and optionally prepend "Hi <name>,\n\n"
 * when no name placeholder was included in the broadcast template.
 */
export function personalizeMessageText(
  template: string,
  recipient: { displayName?: string | null; username?: string | null },
  options?: { autoPrependGreeting?: boolean; maxLength?: number },
): string {
  const rawDisplay = (recipient.displayName || '').trim();
  const rawUsername = (recipient.username || '').trim().replace(/^@+/, '');
  const hasRealDisplay = rawDisplay.length > 0 && rawDisplay.toLowerCase() !== 'there' && rawDisplay.toLowerCase() !== 'haxchat user';
  const name = hasRealDisplay ? rawDisplay : rawUsername || 'there';
  const firstName = name.split(/\s+/)[0] || name;
  const usernameHandle = rawUsername ? `@${rawUsername}` : name;

  const hasNameToken = /\{\{?\s*(name|first_?name|username)\s*\}?\}/i.test(template);
  let out = template
    .replace(/\{\{?\s*first_?name\s*\}?\}/gi, firstName)
    .replace(/\{\{?\s*username\s*\}?\}/gi, usernameHandle)
    .replace(/\{\{?\s*name\s*\}?\}/gi, name)
    .trim();

  if (options?.autoPrependGreeting && !hasNameToken && name !== 'there') {
    out = `Hi ${firstName},\n\n${out}`;
  }

  const maxLen = options?.maxLength ?? 2000;
  return out.slice(0, maxLen);
}
