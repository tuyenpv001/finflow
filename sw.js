/**
 * Personal Life OS — Service Worker (Web Push & Deep-Link Navigation Only).
 * Không cache HTML/JS/CSS để tránh kẹt cache khi deploy trên GitHub Pages.
 */

const DEFAULT_NOTIFICATION_TITLE = 'Personal Life OS';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

/**
 * Parse push payload safely as JSON with plain-text fallback.
 * @param {PushEvent} event
 * @returns {{ title: string, body: string, action_payload: Record<string, unknown>, tag?: string, icon?: string, badge?: string }}
 */
function parsePushPayload(event) {
  const fallback = {
    title: DEFAULT_NOTIFICATION_TITLE,
    body: 'Bạn có thông báo mới từ Personal Life OS.',
    action_payload: {},
  };

  if (!event || !event.data) {
    return fallback;
  }

  try {
    const parsed = event.data.json();
    if (parsed && typeof parsed === 'object') {
      return {
        title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : fallback.title,
        body: typeof parsed.body === 'string' ? parsed.body : '',
        action_payload:
          parsed.action_payload && typeof parsed.action_payload === 'object'
            ? parsed.action_payload
            : {},
        tag: typeof parsed.tag === 'string' && parsed.tag.trim() ? parsed.tag.trim() : undefined,
        icon: typeof parsed.icon === 'string' && parsed.icon.trim() ? parsed.icon.trim() : undefined,
        badge: typeof parsed.badge === 'string' && parsed.badge.trim() ? parsed.badge.trim() : undefined,
      };
    }
  } catch {
    // Fall back to plain text if payload is not JSON.
  }

  try {
    const text = event.data.text();
    return {
      title: DEFAULT_NOTIFICATION_TITLE,
      body: typeof text === 'string' && text.trim() ? text.trim() : fallback.body,
      action_payload: {},
    };
  } catch {
    return fallback;
  }
}

self.addEventListener('push', (event) => {
  const payload = parsePushPayload(event);
  const options = {
    body: payload.body,
    tag: payload.tag || 'life-os-notify',
    renotify: Boolean(payload.tag),
    data: {
      action_payload: payload.action_payload || {},
    },
  };

  if (payload.icon) options.icon = payload.icon;
  if (payload.badge) options.badge = payload.badge;

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const actionPayload =
    event.notification?.data?.action_payload &&
    typeof event.notification.data.action_payload === 'object'
      ? event.notification.data.action_payload
      : {};

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      const scopeUrl = self.registration.scope || './';
      const targetClient =
        windowClients.find((client) => client.url && client.url.startsWith(scopeUrl)) ||
        windowClients[0] ||
        null;

      if (targetClient) {
        if (typeof targetClient.focus === 'function') {
          await targetClient.focus();
        }
        targetClient.postMessage({
          type: 'OS_NOTIFICATION_CLICK',
          action_payload: actionPayload,
        });
        return;
      }

      const targetUrl = new URL('./', scopeUrl);
      if (Object.keys(actionPayload).length > 0) {
        targetUrl.searchParams.set('os_action', JSON.stringify(actionPayload));
      }

      if (typeof self.clients.openWindow === 'function') {
        await self.clients.openWindow(targetUrl.href);
      }
    })()
  );
});

