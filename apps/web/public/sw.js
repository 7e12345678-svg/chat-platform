/* ============================================================
 * SERVICE WORKER: Web Push notifications + offline copies
 *
 * Push payload (JSON, sent by src/lib/push.ts):
 *   { title, body, tag, url, conversationId?, kind }
 *
 * - No notification while the app is open and focused (the page
 *   shows its own toast/sound instead), except a test.
 * - Clicking a notification focuses an open window and opens the
 *   conversation, or opens a new window at payload.url.
 *
 * Offline and speed:
 * - the app page, chats, messages and the feed come from the
 *   network; the last good copy is used when there's none
 * - scripts, styles and photos never change once made, so their
 *   copy is used first and the network only once
 * Copies are always saved after the page has its answer.
 * Personal ones (api-*, media-*) are deleted on sign-out by the
 * page (src/lib/offline.ts).
 *
 * Tests: src/test/service-worker.test.ts
 * ============================================================ */

const CACHE_VERSION = "v3";
const PAGE_CACHE = `page-${CACHE_VERSION}`;
const STATIC_CACHE = `static-${CACHE_VERSION}`;
const API_CACHE = `api-${CACHE_VERSION}`;
const MEDIA_CACHE = `media-${CACHE_VERSION}`;
const OWN_CACHES = [PAGE_CACHE, STATIC_CACHE, API_CACHE, MEDIA_CACHE];

/** Most copies kept per cache; the oldest go first. */
const LIMITS = { [PAGE_CACHE]: 1, [STATIC_CACHE]: 150, [API_CACHE]: 150, [MEDIA_CACHE]: 120 };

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
          .filter((name) => /^(page|static|api|media)-/.test(name) && !OWN_CACHES.includes(name))
          .map((name) => caches.delete(name)),
      );

      // The browser asks for the page while this worker starts,
      // instead of after it.
      if (self.registration.navigationPreload) {
        await self.registration.navigationPreload.enable();
      }

      await self.clients.claim();
    })(),
  );
});

/** Save a copy in the background. A full disk never breaks the answer. */
function keepCopy(event, cacheName, key, response) {
  const copy = response.clone();

  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      await cache.put(key, copy);
      const keys = await cache.keys();
      const extra = Math.max(0, keys.length - LIMITS[cacheName]);
      await Promise.all(keys.slice(0, extra).map((old) => cache.delete(old)));
    })().catch(() => undefined),
  );
}

/** The page: what the browser already asked for, or ask now. */
async function load(event) {
  return (await event.preloadResponse) || fetch(event.request);
}

/** Things that change: the copy only when there's no connection. */
async function networkFirst(event, cacheName, key = event.request) {
  try {
    const response = await load(event);
    if (response.status === 200) keepCopy(event, cacheName, key, response);
    return response;
  } catch (error) {
    const copy = await caches.match(key, { cacheName });
    if (copy) return copy;
    throw error;
  }
}

/** Things that never change: the copy if there is one. */
async function cacheFirst(event, cacheName, key, ask, mayKeep = () => true) {
  const copy = await caches.match(key, { cacheName }).catch(() => undefined);
  if (copy) return copy;

  const response = await ask();
  // Only complete answers are kept.
  if (response.status === 200 && mayKeep(response)) keepCopy(event, cacheName, key, response);
  return response;
}

/** Production files have a hash in their name; development's don't. */
function isImmutable(response) {
  return (response.headers.get("cache-control") || "").includes("immutable");
}

/** A private photo's URL gets a new token now and then; the photo stays the same. */
function photoKey(url) {
  return url.pathname.includes("/object/sign/") ? url.origin + url.pathname : url.href;
}

function offlineJson() {
  return new Response(JSON.stringify({ success: false, message: "You're offline" }), {
    status: 503,
    headers: { "Content-Type": "application/json" },
  });
}

function offlinePage() {
  return new Response("You're offline", { status: 503, headers: { "Content-Type": "text/plain" } });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") return;

  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    // The app page: offline, show the last copy of "/".
    if (request.mode === "navigate") {
      event.respondWith(url.pathname === "/" ? networkFirst(event, PAGE_CACHE, "/").catch(offlinePage) : load(event));
      return;
    }

    if (url.pathname.startsWith("/_next/static/")) {
      event.respondWith(cacheFirst(event, STATIC_CACHE, request, () => fetch(request), isImmutable));
      return;
    }

    // Refreshing single messages (?ids=…) isn't worth a copy.
    if (OFFLINE_API.some((pattern) => pattern.test(url.pathname)) && !url.searchParams.has("ids")) {
      event.respondWith(networkFirst(event, API_CACHE).catch(offlineJson));
    }

    return;
  }

  // Photos from Supabase Storage (not videos: too big).
  if (request.destination === "image" && url.pathname.includes("/storage/v1/")) {
    event.respondWith(
      cacheFirst(event, MEDIA_CACHE, photoKey(url), () =>
        // Storage allows CORS: a readable answer can be checked and
        // kept (an opaque one can't). Else the page's own request.
        fetch(request.url, { mode: "cors", credentials: "omit" }).catch(() => fetch(request)),
      ),
    );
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
      // A test is asked for in the open app: always shown.
      if (payload.kind !== "test" && (await hasFocusedWindow())) {
        return;
      }

      await self.registration.showNotification(payload.title || "Chat", {
        body: payload.body || "",
        tag: payload.tag || undefined,
        renotify: Boolean(payload.tag),
        // The device plays its own sound (its settings decide).
        silent: false,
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
