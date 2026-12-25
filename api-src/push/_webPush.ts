import * as webpush from 'web-push';
import { getSupabaseAdminClient } from '../_supabaseAdmin.js';

export interface StoredPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface WebPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  icon?: string;
  kind?: 'message' | 'call' | 'support' | 'broadcast';
  isCall?: boolean;
  conversationId?: string;
  callId?: string;
  requireInteraction?: boolean;
}

export function getVapidConfig() {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:hackifypro@gmail.com').trim();
  return {
    configured: Boolean(publicKey && privateKey),
    publicKey,
    privateKey,
    subject,
  };
}

let vapidInitializedKey = '';

function ensureVapidReady(): boolean {
  const cfg = getVapidConfig();
  if (!cfg.configured) return false;
  const sig = `${cfg.publicKey}|${cfg.privateKey.slice(0, 8)}|${cfg.subject}`;
  if (vapidInitializedKey !== sig) {
    webpush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
    vapidInitializedKey = sig;
  }
  return true;
}

export function isValidPushSubscription(raw: unknown): raw is StoredPushSubscription {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.endpoint !== 'string' || !/^https:\/\/.+/i.test(obj.endpoint)) return false;
  if (!obj.keys || typeof obj.keys !== 'object' || Array.isArray(obj.keys)) return false;
  const keys = obj.keys as Record<string, unknown>;
  return (
    typeof keys.p256dh === 'string' &&
    keys.p256dh.length > 10 &&
    typeof keys.auth === 'string' &&
    keys.auth.length > 5
  );
}

export async function sendWebPushToRecipients(params: {
  recipientUids?: string[];
  broadcastAll?: boolean;
  excludeUid?: string;
  payload: WebPushPayload;
}): Promise<{ ok: boolean; configured: boolean; sent: number; failed: number; pruned: number; error?: string }> {
  if (!ensureVapidReady()) {
    return {
      ok: false,
      configured: false,
      sent: 0,
      failed: 0,
      pruned: 0,
      error: 'Web Push VAPID keys are not configured on the server.',
    };
  }

  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return {
      ok: false,
      configured: true,
      sent: 0,
      failed: 0,
      pruned: 0,
      error: 'Supabase server credentials are not configured.',
    };
  }

  try {
    let query = supabase
      .from('push_subscriptions')
      .select('id, uid, endpoint, p256dh, auth');

    if (!params.broadcastAll) {
      const targetUids = Array.from(
        new Set(
          (params.recipientUids || [])
            .filter((u): u is string => typeof u === 'string' && u.trim().length > 0 && u !== params.excludeUid),
        ),
      );
      if (targetUids.length === 0) {
        return { ok: true, configured: true, sent: 0, failed: 0, pruned: 0 };
      }
      query = query.in('uid', targetUids);
    }

    const { data, error } = await query.limit(1000);
    if (error) {
      return {
        ok: false,
        configured: true,
        sent: 0,
        failed: 0,
        pruned: 0,
        error: error.message.includes('push_subscriptions')
          ? 'Run the latest supabase/schema.sql to create the push_subscriptions table.'
          : error.message,
      };
    }

    const rows = (data || []).filter((r) => !(params.excludeUid && r.uid === params.excludeUid));
    if (rows.length === 0) {
      return { ok: true, configured: true, sent: 0, failed: 0, pruned: 0 };
    }

    const jsonPayload = JSON.stringify({
      title: params.payload.title.slice(0, 120),
      body: params.payload.body.slice(0, 220),
      url: params.payload.url || '/app/chats',
      tag: params.payload.tag || 'haxchat_msg',
      icon: params.payload.icon || '/notification-icon-192.png',
      badge: '/notification-badge-96.png',
      kind: params.payload.kind || 'message',
      isCall: Boolean(params.payload.isCall),
      conversationId: params.payload.conversationId || null,
      callId: params.payload.callId || null,
      requireInteraction: Boolean(params.payload.requireInteraction || params.payload.isCall),
    });

    let sent = 0;
    let failed = 0;
    const staleIds: string[] = [];

    const BATCH_SIZE = 15;
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const batch = rows.slice(i, i + BATCH_SIZE);
      await Promise.all(
        batch.map(async (row) => {
          try {
            await webpush.sendNotification(
              {
                endpoint: String(row.endpoint),
                keys: {
                  p256dh: String(row.p256dh),
                  auth: String(row.auth),
                },
              },
              jsonPayload,
              {
                TTL: params.payload.isCall ? 60 : 86_400,
                urgency: params.payload.isCall ? 'high' : 'normal',
              },
            );
            sent += 1;
          } catch (err) {
            failed += 1;
            const statusCode =
              typeof err === 'object' && err !== null && 'statusCode' in err
                ? Number((err as { statusCode?: unknown }).statusCode)
                : 0;
            if (statusCode === 404 || statusCode === 410) {
              staleIds.push(String(row.id));
            }
          }
        }),
      );
    }

    if (staleIds.length > 0) {
      await supabase.from('push_subscriptions').delete().in('id', staleIds);
    }

    return { ok: true, configured: true, sent, failed, pruned: staleIds.length };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      sent: 0,
      failed: 0,
      pruned: 0,
      error: err instanceof Error ? err.message : 'Web Push delivery failed.',
    };
  }
}
