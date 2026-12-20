/* ============================================================
 * SERVICE WORKER: Web Push notifications + offline copies
 *
 * Push payload (JSON, sent by src/lib/push.ts):
 *   { title, body, tag, url, conversationId?, kind }
 *
 * - No notification while the app is open and focused (the page
 *   shows its own toast/sound instead).
 * - Clicking a notification focuses an open window and opens the
 *   conversation, or opens a new window at payload.url.
 *
 * Offline: the app page, its scripts, chats, messages, the feed
 * and photos are fetched from the network first; the last good
 * copy is kept and used only when the network fails. Personal
 * copies (api-*, media-*) are deleted on sign-out by the page
 * (src/lib/offline.ts).
 * ============================================================ */

const CACHE_VERSION = "v2";
const PAGE_CACHE = `page-${CACHE_VERSION}`;
const API_CACHE = `api-${CACHE_VERSION}`;
const MEDIA_CACHE = `media-${CACHE_VERSION}`;
const OWN_CACHES = [PAGE_CACHE, API_CACHE, MEDIA_CACHE];
const MEDIA_LIMIT = 120;

/** Data worth showing offline (GET only). */
const OFFLINE_API = [
  /^\/api\/conversations$/,
  /^\/api\/conversations\/[^/]+\/messages$/,
  /^\/api\/conversations\/[^/]+\/members$/,
  /^\/api\/profile$/,
  /^\/api\/friends$/,
  /^\/api\/stories$/,
  /^\/api\/activity$/,
  /^\/api\/folders$/,
  /^\/api\/posts$/,
  /^\/api\/posts\/[^/]+$/,
  /^\/api\/users\/[^/]+\/profile$/,
];

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Drop copies made by older versions of this file.
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => /^(page|api|media)-/.test(name) && !OWN_CACHES.includes(name))
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

/** Network first; keep good answers; fall back to the copy. */
async function networkFirst(request, cacheName, cacheKey = request) {
  try {
    const response = await fetch(request);

    if (response.ok && response.status === 200) {
      const cache = await caches.open(cacheName);
      await cache.put(cacheKey, response.clone());
    }

    return response;
  } catch (error) {
    const copy = await caches.match(cacheKey, { cacheName });
    if (copy) return copy;
    throw error;
  }
}

/** Keep a copy; a full storage quota or odd response never breaks the photo. */
async function keepMediaCopy(cache, request, response) {
  try {
    await cache.put(request, response);
    const keys = await cache.keys();
    // Oldest first: forget the extras.
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MEDIA_LIMIT)).map((key) => cache.delete(key)));
  } catch {
    // Not kept: the photo still shows.
  }
}

/** Photos: the copy if there is one, else the network (kept). */
async function cacheFirstMedia(event) {
  const { request } = event;
  let cache = null;

  try {
    cache = await caches.open(MEDIA_CACHE);
    const copy = await cache.match(request);
    if (copy) return copy;
  } catch {
    cache = null;
  }

  // Storage allows CORS: a readable answer can be checked and kept
  // (an opaque one can't). Fall back to the page's own request.
  const response = await fetch(request.url, { mode: "cors", credentials: "omit" }).catch(() => fetch(request));

  // Only complete answers are kept.
  if (cache && response.ok && response.status === 200) {
    event.waitUntil(keepMediaCopy(cache, request, response.clone()));
  }

  return response;
}

function offlineJson() {
  return new Response(JSON.stringify({ success: false, message: "You're offline" }), {
    status: 503,
    headers: { "Content-Type": "application/json" },
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") return;

  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    // The app page (any navigation): offline, show the last copy of "/".
    if (request.mode === "navigate") {
      if (url.pathname === "/") {
        event.respondWith(
          networkFirst(request, PAGE_CACHE, "/").catch(
            () => new Response("You're offline", { status: 503, headers: { "Content-Type": "text/plain" } }),
          ),
        );
      }
      return;
    }

    // Scripts and styles of the app.
    if (url.pathname.startsWith("/_next/static/")) {
      event.respondWith(networkFirst(request, PAGE_CACHE));
      return;
    }

    if (OFFLINE_API.some((pattern) => pattern.test(url.pathname))) {
      event.respondWith(networkFirst(request, API_CACHE).catch(offlineJson));
    }

    return;
  }

  // Photos and avatars from Supabase Storage (not videos: too big).
  if (request.destination === "image" && url.pathname.includes("/storage/v1/")) {
    event.respondWith(cacheFirstMedia(event));
  }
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
        } else if (target.origin === self.location.origin) {
          // Feed notifications: /?post=<id> or /?profile=<id>
          existing.postMessage({ type: "open-url", url: target.pathname + target.search });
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
