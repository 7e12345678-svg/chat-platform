/* ============================================================
 * SERVICE WORKER: Web Push notifications
 *
 * Push payload (JSON, sent by src/lib/push.ts):
 *   { title, body, tag, url, conversationId?, kind }
 *
 * - No notification while the app is open and focused (the page
 *   shows its own toast/sound instead).
 * - Clicking a notification focuses an open window and opens the
 *   conversation, or opens a new window at payload.url.
 * ============================================================ */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

async function hasFocusedWindow() {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  return windows.some((client) => client.focused && client.visibilityState === "visible");
}

self.addEventListener("push", (event) => {
  let payload = {};

  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: "New message", body: event.data ? event.data.text() : "" };
  }

  event.waitUntil(
    (async () => {
      if (await hasFocusedWindow()) {
        return;
      }

      await self.registration.showNotification(payload.title || "Chat", {
        body: payload.body || "",
        tag: payload.tag || undefined,
        renotify: Boolean(payload.tag),
        icon: "/icons/icon-192.png",
        badge: "/icons/badge-96.png",
        requireInteraction: payload.kind === "call",
        data: {
          url: payload.url || "/",
          conversationId: payload.conversationId || null,
        },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const data = event.notification.data || {};
  // Only ever open pages of this app.
  const target = new URL(data.url || "/", self.location.origin);
  const url = target.origin === self.location.origin ? target.href : self.location.origin + "/";

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const existing = windows.find((client) => new URL(client.url).origin === self.location.origin);

      if (existing) {
        await existing.focus();

        if (data.conversationId) {
          existing.postMessage({ type: "open-conversation", conversationId: data.conversationId });
        }

        return;
      }

      await self.clients.openWindow(url);
    })(),
  );
});

/* The browser rotated the subscription: register the new one. */
self.addEventListener("pushsubscriptionchange", (event) => {
  const options = event.oldSubscription && event.oldSubscription.options;

  if (!options) {
    return;
  }

  event.waitUntil(
    self.registration.pushManager.subscribe(options).then((subscription) =>
      fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subscription.toJSON()),
      }),
    ),
  );
});
