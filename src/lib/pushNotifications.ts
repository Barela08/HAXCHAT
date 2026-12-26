import type { User } from 'firebase/auth';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * Ensures the signed-in user's device is subscribed to background Web Push notifications
 * so messages, calls, and support alerts appear in the mobile notification bar even when
 * the app is closed or backgrounded (requires VAPID keys on the server).
 */
export async function syncWebPushSubscription(user: User): Promise<{
  subscribed: boolean;
  reason?: string;
}> {
  if (
    typeof window === 'undefined' ||
    typeof Notification === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return { subscribed: false, reason: 'unsupported' };
  }

  if (Notification.permission !== 'granted') {
    return { subscribed: false, reason: 'permission_not_granted' };
  }

  try {
    const cfgRes = await fetch('/api/push/config');
    if (!cfgRes.ok) return { subscribed: false, reason: 'config_unavailable' };
    const cfg = (await cfgRes.json()) as { enabled?: boolean; publicKey?: string | null };
    if (!cfg.enabled || !cfg.publicKey) {
      return { subscribed: false, reason: 'vapid_not_configured' };
    }

    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 5000)),
    ]);
    if (!reg || !reg.pushManager) {
      return { subscribed: false, reason: 'sw_not_ready' };
    }

    let subscription = await reg.pushManager.getSubscription();
    if (!subscription) {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
      });
    }

    const token = await user.getIdToken();
    const saveRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ subscription: subscription.toJSON() }),
    });

    if (!saveRes.ok) {
      return { subscribed: false, reason: 'subscribe_api_failed' };
    }

    return { subscribed: true };
  } catch (err) {
    return {
      subscribed: false,
      reason: err instanceof Error ? err.message : 'subscribe_error',
    };
  }
}

/**
 * Best-effort server Web Push trigger so closed/backgrounded mobile devices receive
 * notifications in the OS notification bar. Never throws into UI send flows.
 */
export async function triggerWebPushNotification(
  user: User,
  payload: {
    recipientUids?: string[];
    broadcastAll?: boolean;
    title: string;
    body: string;
    url?: string;
    tag?: string;
    icon?: string;
    kind?: 'message' | 'call' | 'support' | 'broadcast';
    conversationId?: string;
    callId?: string;
  },
): Promise<{ sent: number; configured: boolean }> {
  try {
    const token = await user.getIdToken();
    const res = await fetch('/api/push/send', {
      method: 'POST',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return { sent: 0, configured: false };
    const data = (await res.json()) as { sent?: number; configured?: boolean };
    return { sent: data.sent ?? 0, configured: Boolean(data.configured) };
  } catch {
    return { sent: 0, configured: false };
  }
}
