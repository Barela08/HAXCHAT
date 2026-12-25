import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import type { NotificationEventType, NotificationType } from './types';

export type NotificationFilterTab = 'all' | 'unread' | 'messages' | 'calls' | 'communities' | 'security';

export const NOTIFICATION_TABS: { id: NotificationFilterTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'messages', label: 'Messages' },
  { id: 'calls', label: 'Calls' },
  { id: 'communities', label: 'Communities' },
  { id: 'security', label: 'Security' },
];

export function formatUnreadBadge(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  if (count > 99) return '99+';
  return String(Math.floor(count));
}

export function notificationMatchesTab(
  item: { type: NotificationType; eventType?: NotificationEventType; read: boolean },
  tab: NotificationFilterTab,
): boolean {
  if (tab === 'all') return true;
  if (tab === 'unread') return !item.read;
  if (tab === 'messages') {
    return (
      item.type === 'message' ||
      item.eventType === 'new_message' ||
      item.eventType === 'group_message' ||
      item.eventType === 'reply' ||
      item.eventType === 'reaction' ||
      item.eventType === 'mention' ||
      item.eventType === 'delivery_read' ||
      item.eventType === 'contact_request' ||
      item.eventType === 'accepted_contact'
    );
  }
  if (tab === 'calls') {
    return (
      item.type === 'call' ||
      item.eventType === 'incoming_call' ||
      item.eventType === 'video_call' ||
      item.eventType === 'missed_call' ||
      item.eventType === 'call_ended'
    );
  }
  if (tab === 'communities') {
    return (
      item.type === 'community' ||
      item.type === 'story' ||
      item.eventType === 'community_invite' ||
      item.eventType === 'community_join_request' ||
      item.eventType === 'community_announcement' ||
      item.eventType === 'community_update' ||
      item.eventType === 'new_story' ||
      item.eventType === 'story_mention'
    );
  }
  if (tab === 'security') {
    return (
      item.type === 'security' ||
      item.type === 'system' ||
      item.eventType === 'security_alert' ||
      item.eventType === 'new_login' ||
      item.eventType === 'password_update' ||
      item.eventType === 'email_verification' ||
      item.eventType === 'account_protection' ||
      item.eventType === 'admin_announcement' ||
      item.eventType === 'report_update' ||
      item.eventType === 'account_warning'
    );
  }
  return true;
}

export function buildSafeNotificationRoute(
  link?: string | null,
  targetType?: string | null,
  targetId?: string | null,
): string | null {
  if (link && link.startsWith('/app/')) {
    return link;
  }
  if (targetType === 'conversation' && targetId) return `/app/chats/${encodeURIComponent(targetId)}`;
  if (targetType === 'call' && targetId) return `/app/calls/${encodeURIComponent(targetId)}`;
  if (targetType === 'calls') return '/app/calls/history';
  if (targetType === 'community' && targetId) return `/app/communities/${encodeURIComponent(targetId)}`;
  if (targetType === 'profile' && targetId) return `/app/profile/${encodeURIComponent(targetId)}`;
  if (targetType === 'story' && targetId) return `/app/updates/${encodeURIComponent(targetId)}`;
  if (targetType === 'security') return '/app/settings/security';
  if (targetType === 'privacy') return '/app/settings/privacy';
  if (targetType === 'notifications') return '/app/settings/notifications';
  return null;
}

/**
 * Generates a deterministic idempotent notification ID from an eventId so duplicate
 * dispatches overwrite safely instead of producing duplicate inbox items.
 */
export function buildIdempotentNotificationId(eventId: string): string {
  const cleaned = eventId.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 110);
  return cleaned || `notif_${Date.now().toString(36)}`;
}

export interface DispatchNotificationInput {
  recipientUid: string;
  actorUid?: string;
  actorUsername?: string;
  type: NotificationType;
  eventType: NotificationEventType;
  title: string;
  body: string;
  targetType?: string;
  targetId?: string;
  link?: string;
  eventId: string;
}

/**
 * Dispatches an idempotent real notification record into users/{recipientUid}/notifications.
 * Respects Firestore security rules: clients may only send authorized social events (message/call/community/story)
 * or their own security records — never spoofed admin announcements or other users' security alerts.
 */
export async function dispatchNotification(input: DispatchNotificationInput): Promise<void> {
  const notifId = buildIdempotentNotificationId(input.eventId);
  const payload: Record<string, unknown> = {
    notificationId: notifId,
    recipientUid: input.recipientUid,
    type: input.type,
    eventType: input.eventType,
    eventId: input.eventId.slice(0, 120),
    title: input.title.trim().slice(0, 80) || 'HAXCHAT',
    body: input.body.trim().slice(0, 200) || 'New activity on HAXCHAT.',
    read: false,
    createdAt: serverTimestamp(),
  };
  if (input.actorUid) payload.actorUid = input.actorUid.slice(0, 128);
  if (input.actorUsername) payload.actorUsername = input.actorUsername.slice(0, 24);
  if (input.targetType) payload.targetType = input.targetType.slice(0, 32);
  if (input.targetId) payload.targetId = input.targetId.slice(0, 160);
  if (input.link && input.link.startsWith('/')) payload.link = input.link.slice(0, 160);

  await setDoc(doc(db, 'users', input.recipientUid, 'notifications', notifId), payload);
}
