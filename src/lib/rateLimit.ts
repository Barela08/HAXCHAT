/**
 * Pure sliding-window rate limiter shared by Express server routes and browser actions.
 * Zero external dependencies and zero persistent secret storage.
 */

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

export class SlidingWindowLimiter {
  public readonly maxRequests: number;
  public readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly buckets = new Map<string, number[]>();
  private lastPruneAt = Date.now();

  constructor(maxRequests: number, windowMs: number, maxKeys = 10_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  consume(key: string, now = Date.now()): RateLimitResult {
    if (now - this.lastPruneAt > Math.max(this.windowMs, 60_000) || this.buckets.size > this.maxKeys) {
      this.prune(now);
    }

    const cutoff = now - this.windowMs;
    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      const oldest = active[0];
      const resetAt = oldest + this.windowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - now) / 1000));
      this.buckets.set(key, active);
      return {
        allowed: false,
        limit: this.maxRequests,
        remaining: 0,
        resetAt,
        retryAfterSeconds,
      };
    }

    active.push(now);
    this.buckets.set(key, active);
    const resetAt = active[0] + this.windowMs;
    return {
      allowed: true,
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - active.length),
      resetAt,
      retryAfterSeconds: 0,
    };
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  prune(now = Date.now()): void {
    const cutoff = now - this.windowMs;
    for (const [key, timestamps] of this.buckets.entries()) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        this.buckets.delete(key);
      } else {
        this.buckets.set(key, active);
      }
    }
    this.lastPruneAt = now;
  }

  get size(): number {
    return this.buckets.size;
  }
}

export type ClientRateBucket =
  | 'auth_submit'
  | 'chat_message'
  | 'story_create'
  | 'call_start'
  | 'community_create'
  | 'report_submit'
  | 'qr_scan'
  | 'device_link'
  | 'search_query'
  | 'email_send';

const CLIENT_POLICIES: Record<ClientRateBucket, { max: number; windowMs: number; label: string }> = {
  auth_submit: { max: 5, windowMs: 60_000, label: 'authentication attempts' },
  chat_message: { max: 20, windowMs: 10_000, label: 'messages' },
  story_create: { max: 5, windowMs: 300_000, label: 'updates' },
  call_start: { max: 6, windowMs: 60_000, label: 'call attempts' },
  community_create: { max: 3, windowMs: 300_000, label: 'new communities' },
  report_submit: { max: 4, windowMs: 300_000, label: 'reports' },
  qr_scan: { max: 12, windowMs: 30_000, label: 'QR scans' },
  device_link: { max: 6, windowMs: 60_000, label: 'device link requests' },
  search_query: { max: 20, windowMs: 15_000, label: 'searches' },
  email_send: { max: 12, windowMs: 300_000, label: 'emails' },
};

const clientLimiters = new Map<ClientRateBucket, SlidingWindowLimiter>();

export function checkClientRateLimit(
  bucket: ClientRateBucket,
  scopeKey = 'default',
  now = Date.now(),
): RateLimitResult & { message?: string } {
  const policy = CLIENT_POLICIES[bucket];
  let limiter = clientLimiters.get(bucket);
  if (!limiter) {
    limiter = new SlidingWindowLimiter(policy.max, policy.windowMs, 250);
    clientLimiters.set(bucket, limiter);
  }
  const result = limiter.consume(`${bucket}:${scopeKey}`, now);
  if (!result.allowed) {
    return {
      ...result,
      message: `Rate limit reached for ${policy.label}. Please wait ${result.retryAfterSeconds}s and try again.`,
    };
  }
  return result;
}

export function resetClientRateLimit(bucket: ClientRateBucket, scopeKey = 'default'): void {
  const limiter = clientLimiters.get(bucket);
  if (limiter) {
    limiter.reset(`${bucket}:${scopeKey}`);
  }
}

export function parseDeviceLabel(userAgent: string): { browser: string; platform: string; deviceName: string } {
  const ua = userAgent || '';
  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua)) browser = 'Safari';

  let platform = 'Web';
  if (/Android/i.test(ua)) platform = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) platform = 'iOS';
  else if (/Windows/i.test(ua)) platform = 'Windows';
  else if (/Macintosh|Mac OS/i.test(ua)) platform = 'macOS';
  else if (/Linux/i.test(ua)) platform = 'Linux';

  return {
    browser,
    platform,
    deviceName: `${browser} on ${platform}`,
  };
}

export function parseHaxchatQrPayload(raw: string):
  | { kind: 'profile'; username: string }
  | { kind: 'link_device'; pairId?: string; code?: string }
  | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Linked device URI format: haxchat://link?pair=...&code=...
  if (trimmed.toLowerCase().startsWith('haxchat://link')) {
    try {
      const normalized = trimmed.replace(/^haxchat:\/\//i, 'https://haxchat.local/');
      const url = new URL(normalized);
      const pairId = url.searchParams.get('pair')?.trim() || undefined;
      const code = url.searchParams.get('code')?.trim().toUpperCase() || undefined;
      if (pairId || code) {
        return { kind: 'link_device', pairId, code };
      }
    } catch {
      return null;
    }
  }

  // Raw 8-character pairing code format: XXXX-XXXX or XXXXXXXX
  if (/^[A-HJ-NP-Z2-9]{4}-?[A-HJ-NP-Z2-9]{4}$/i.test(trimmed)) {
    const clean = trimmed.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    return { kind: 'link_device', code: `${clean.slice(0, 4)}-${clean.slice(4)}` };
  }

  // Full URL: https://.../webhaxchat?pair=...&code=..., https://.../app/linked-devices?pair=...&code=..., or https://.../u/<username>
  try {
    const url = new URL(trimmed);
    const lowerPath = url.pathname.toLowerCase();
    if (lowerPath.startsWith('/webhaxchat') || lowerPath.startsWith('/app/linked-devices')) {
      const pairId = url.searchParams.get('pair')?.trim() || undefined;
      const code = url.searchParams.get('code')?.trim().toUpperCase() || undefined;
      if (pairId || code) {
        return { kind: 'link_device', pairId, code };
      }
    }
    const profileMatch = url.pathname.match(/^\/u\/([a-zA-Z0-9_]{3,24})\/?$/);
    if (profileMatch) {
      return { kind: 'profile', username: profileMatch[1].toLowerCase() };
    }
  } catch {
    // Plain @username fallback
    const bare = trimmed.replace(/^@/, '');
    if (/^[a-zA-Z0-9_]{3,24}$/.test(bare)) {
      return { kind: 'profile', username: bare.toLowerCase() };
    }
  }

  return null;
}
