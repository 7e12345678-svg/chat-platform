/* ============================================================
 * WEB PUSH (browser)
 *
 * registerServiceWorker() runs once on app start; the toggle in
 * Notifications calls enablePush() / disablePush().
 * ============================================================ */

export type PushState = "unsupported" | "not-configured" | "denied" | "off" | "on";

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }

  try {
    return await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  } catch (error) {
    console.error("Service worker registration failed:", error);
    return null;
  }
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));

  for (let index = 0; index < raw.length; index += 1) {
    bytes[index] = raw.charCodeAt(index);
  }

  return bytes;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return registration ? registration.pushManager.getSubscription() : null;
}

/**
 * Made with the server's current key? With another one (the keys
 * were changed) nothing sent to it would ever arrive.
 */
function hasCurrentKey(subscription: PushSubscription): boolean {
  const key = subscription.options?.applicationServerKey;

  if (!key) {
    return true;
  }

  const mine = new Uint8Array(key);
  const current = base64UrlToBytes(VAPID_PUBLIC_KEY);

  return mine.length === current.length && mine.every((byte, index) => byte === current[index]);
}

export async function getPushState(): Promise<PushState> {
  if (!isPushSupported()) return "unsupported";
  if (!VAPID_PUBLIC_KEY) return "not-configured";
  if (Notification.permission === "denied") return "denied";

  const subscription = await currentSubscription().catch(() => null);
  return subscription && Notification.permission === "granted" && hasCurrentKey(subscription) ? "on" : "off";
}

async function saveSubscription(subscription: PushSubscription): Promise<boolean> {
  const response = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(subscription.toJSON()),
  });

  return response.ok;
}

/** Ask permission, subscribe, save on the server. Returns an error or null. */
export async function enablePush(): Promise<string | null> {
  if (!isPushSupported()) {
    return "This browser doesn't support push notifications. On iPhone, add the app to your Home Screen first.";
  }

  if (!VAPID_PUBLIC_KEY) {
    return "Push notifications are not set up on this server.";
  }

  const permission = await Notification.requestPermission();

  if (permission !== "granted") {
    return "Notifications are blocked. Allow them in your browser's site settings.";
  }

  await registerServiceWorker();

  try {
    // Subscribing needs an active worker; a fresh one may still be installing.
    const registration = await navigator.serviceWorker.ready;
    let existing = await registration.pushManager.getSubscription();

    if (existing && !hasCurrentKey(existing)) {
      await existing.unsubscribe();
      existing = null;
    }

    const subscription =
      existing ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(VAPID_PUBLIC_KEY),
      }));

    return (await saveSubscription(subscription)) ? null : "Could not turn on push notifications.";
  } catch (error) {
    console.error("Push subscribe failed:", error);
    return "Could not turn on push notifications.";
  }
}

export async function disablePush(): Promise<void> {
  const subscription = await currentSubscription().catch(() => null);

  if (!subscription) {
    return;
  }

  await fetch("/api/push/subscribe", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint: subscription.endpoint }),
  }).catch(() => undefined);

  await subscription.unsubscribe().catch(() => undefined);
}

/** Send a test notification to this device. Returns an error or null. */
export async function sendTestPush(): Promise<string | null> {
  const failed = "The notification could not be sent. Check your connection and try again.";

  try {
    const subscription = await currentSubscription();
    const response = await fetch("/api/push/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: subscription?.endpoint ?? "" }),
    });
    const result = await response.json().catch(() => null);

    return response.ok ? null : (result?.message ?? failed);
  } catch (error) {
    console.error("Test notification failed:", error);
    return failed;
  }
}

/** Re-save an existing subscription (e.g. after signing in again). */
export async function syncPushSubscription(): Promise<void> {
  if (!isPushSupported() || !VAPID_PUBLIC_KEY || Notification.permission !== "granted") {
    return;
  }

  const subscription = await currentSubscription().catch(() => null);

  if (subscription && hasCurrentKey(subscription)) {
    await saveSubscription(subscription).catch(() => undefined);
  }
}
