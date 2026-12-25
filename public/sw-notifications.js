// WhatsApp-style notification click, action, and push handlers for HAXCHAT Service Worker

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {
      title: 'HAXCHAT',
      body: event.data ? event.data.text() : 'New notification',
    };
  }

  const isCall = payload.kind === 'call' || payload.isCall === true;
  const title = payload.title || (isCall ? 'Incoming HAXCHAT Call' : 'New HAXCHAT message');
  const options = {
    body: payload.body || (isCall ? 'Tap to answer' : 'Open HAXCHAT to read'),
    icon: payload.icon || '/notification-icon-192.png',
    badge: payload.badge || '/notification-badge-96.png',
    tag: payload.tag || (isCall ? 'incoming_call' : 'haxchat_msg'),
    renotify: true,
    requireInteraction: isCall || Boolean(payload.requireInteraction),
    timestamp: Date.now(),
    vibrate: isCall ? [500, 250, 500, 250, 500, 250, 500] : [180, 80, 180],
    data: {
      url: payload.url || '/app/chats',
      conversationId: payload.conversationId || null,
      callId: payload.callId || null,
      isCall,
    },
    actions: isCall
      ? [
          { action: 'accept_call', title: 'Answer' },
          { action: 'decline_call', title: 'Decline' },
        ]
      : [
          { action: 'reply', title: 'Reply' },
          { action: 'mark_read', title: 'Mark read' },
        ],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const action = event.action || 'open';
  const data = notification.data || {};
  const targetUrl = data.url || '/app/chats';
  const conversationId = data.conversationId || null;
  const callId = data.callId || null;

  notification.close();

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clientList) => {
      // Action: Mark message read silently if an app window is already open
      if (action === 'mark_read' && conversationId && clientList.length > 0) {
        clientList.forEach((client) => {
          client.postMessage({
            type: 'haxchat:notification-action',
            action: 'mark_read',
            conversationId,
            url: targetUrl,
          });
        });
        return;
      }

      // Compute URL with callAction fallback in case a new window must be opened
      let launchUrl = targetUrl;
      if (callId && (action === 'accept_call' || action === 'decline_call')) {
        const sep = targetUrl.includes('?') ? '&' : '?';
        launchUrl = `${targetUrl}${sep}callAction=${action === 'accept_call' ? 'accept' : 'decline'}&callId=${encodeURIComponent(callId)}`;
      }

      // Focus an existing HAXCHAT window if one exists
      for (const client of clientList) {
        if ('focus' in client) {
          await client.focus();
          client.postMessage({
            type: 'haxchat:notification-action',
            action,
            conversationId,
            callId,
            url: targetUrl,
          });
          return;
        }
      }

      // Otherwise open a fresh window at the exact chat or call screen
      if (self.clients.openWindow) {
        await self.clients.openWindow(launchUrl);
      }
    }),
  );
});

self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'haxchat:close-notifications' && msg.tag) {
    event.waitUntil(
      self.registration.getNotifications({ tag: msg.tag }).then((list) => {
        list.forEach((n) => n.close());
      }),
    );
  }
});
