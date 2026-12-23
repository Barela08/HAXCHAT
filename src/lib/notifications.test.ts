import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildIdempotentNotificationId,
  buildSafeNotificationRoute,
  formatUnreadBadge,
  notificationMatchesTab,
} from './notifications';

test('formatUnreadBadge hides zero and caps counts above 99', () => {
  assert.equal(formatUnreadBadge(0), null);
  assert.equal(formatUnreadBadge(-3), null);
  assert.equal(formatUnreadBadge(1), '1');
  assert.equal(formatUnreadBadge(99), '99');
  assert.equal(formatUnreadBadge(100), '99+');
  assert.equal(formatUnreadBadge(240), '99+');
});

test('notificationMatchesTab accurately filters each Notification Centre tab', () => {
  const msg = { type: 'message' as const, eventType: 'new_message' as const, read: false };
  const call = { type: 'call' as const, eventType: 'missed_call' as const, read: true };
  const comm = { type: 'community' as const, eventType: 'community_announcement' as const, read: false };
  const sec = { type: 'security' as const, eventType: 'password_update' as const, read: true };

  assert.equal(notificationMatchesTab(msg, 'unread'), true);
  assert.equal(notificationMatchesTab(call, 'unread'), false);
  assert.equal(notificationMatchesTab(msg, 'messages'), true);
  assert.equal(notificationMatchesTab(call, 'calls'), true);
  assert.equal(notificationMatchesTab(comm, 'communities'), true);
  assert.equal(notificationMatchesTab(sec, 'security'), true);
  assert.equal(notificationMatchesTab(msg, 'calls'), false);
});

test('buildSafeNotificationRoute blocks non-app URLs and resolves valid routes', () => {
  assert.equal(buildSafeNotificationRoute('/app/chats/abc'), '/app/chats/abc');
  assert.equal(buildSafeNotificationRoute('https://evil.example', 'conversation', 'c1'), '/app/chats/c1');
  assert.equal(buildSafeNotificationRoute(null, 'security'), '/app/settings/security');
  assert.equal(buildSafeNotificationRoute('javascript:alert(1)'), null);
});

test('buildIdempotentNotificationId produces deterministic safe Firestore IDs', () => {
  assert.equal(buildIdempotentNotificationId('msg:conv1/m1'), 'msg_conv1_m1');
  assert.equal(buildIdempotentNotificationId('msg:conv1/m1'), buildIdempotentNotificationId('msg:conv1/m1'));
});
