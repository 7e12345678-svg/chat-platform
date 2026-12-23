/* ============================================================
 * BROWSER NOTIFICATIONS + SOUND
 *
 * Settings live in localStorage (per browser). Desktop
 * notifications also need the browser's permission.
 * ============================================================ */

export interface NotificationSettings {
  desktop: boolean;
  sound: boolean;
}

const STORAGE_KEY = "chat-notification-settings";

const DEFAULT_SETTINGS: NotificationSettings = {
  desktop: true,
  sound: true,
};

export function getNotificationSettings(): NotificationSettings {
  if (typeof window === "undefined") {
    return DEFAULT_SETTINGS;
  }

  try {
    const stored = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "null",
    ) as Partial<NotificationSettings> | null;

    return {
      desktop: stored?.desktop ?? DEFAULT_SETTINGS.desktop,
      sound: stored?.sound ?? DEFAULT_SETTINGS.sound,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveNotificationSettings(settings: NotificationSettings) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

export type NotificationPermissionState =
  | NotificationPermission
  | "unsupported";

export function getNotificationPermission(): NotificationPermissionState {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }

  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (getNotificationPermission() === "unsupported") {
    return "unsupported";
  }

  return Notification.requestPermission();
}

/**
 * Show a desktop notification if allowed. Clicking it focuses
 * the tab and runs onClick. Notifications with the same tag
 * replace each other (one per conversation).
 *
 * Android Chrome only lets the service worker show them
 * (`new Notification` throws there): then the worker shows it,
 * and a click opens conversationId (public/sw.js).
 */
export function showDesktopNotification({
  title,
  body,
  tag,
  icon,
  conversationId,
  onClick,
}: {
  title: string;
  body: string;
  tag: string;
  icon?: string;
  conversationId?: string;
  onClick?: () => void;
}) {
  if (
    getNotificationPermission() !== "granted" ||
    !getNotificationSettings().desktop
  ) {
    return;
  }

  const text = body.length > 140 ? `${body.slice(0, 137)}…` : body;

  try {
    const notification = new Notification(title, { body: text, tag, icon });

    notification.onclick = () => {
      window.focus();
      onClick?.();
      notification.close();
    };
  } catch (error) {
    if (typeof navigator === "undefined" || !navigator.serviceWorker) {
      console.error("Failed to show notification:", error);
      return;
    }

    void navigator.serviceWorker.ready
      .then((registration) =>
        registration.showNotification(title, {
          body: text,
          tag,
          icon: icon ?? "/icons/icon-192.png",
          badge: "/icons/badge-96.png",
          data: { url: "/", conversationId: conversationId ?? null },
        } as NotificationOptions),
      )
      .catch((workerError: unknown) => {
        console.error("Failed to show notification:", workerError);
      });
  }
}

/* ---------------- sounds (generated, no audio files) ---------------- */

/** One ring, then a pause, until the call is answered. */
export const RING_INTERVAL_MS = 3000;

/** A sound the browser held back longer than this is not worth playing. */
const MAX_SOUND_DELAY_MS = 1000;

interface Tone {
  frequency: number;
  /** Seconds from now. */
  at: number;
  duration: number;
}

const DING: Tone[] = [
  { frequency: 880, at: 0, duration: 0.18 },
  { frequency: 1320, at: 0.12, duration: 0.18 },
];

/** Two rising phrases, about 1.6 seconds: not to be taken for a message. */
const RING: Tone[] = [0, 0.8].flatMap((phrase) =>
  [659, 784, 988, 1319].map((frequency, index) => ({
    frequency,
    at: phrase + index * 0.15,
    duration: 0.28,
  })),
);

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") {
    return null;
  }

  const AudioContextClass =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (!audioContext && AudioContextClass) {
    audioContext = new AudioContextClass();
  }

  return audioContext;
}

/** Play now, or as soon as the paused engine wakes. Returns a stop. */
function playTones(tones: Tone[], volume: number): () => void {
  const playing: OscillatorNode[] = [];
  let stopped = false;

  const start = (context: AudioContext) => {
    for (const { frequency, at, duration } of tones) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const from = context.currentTime + at;

      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, from);
      gain.gain.exponentialRampToValueAtTime(volume, from + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, from + duration);

      oscillator.connect(gain).connect(context.destination);
      oscillator.start(from);
      oscillator.stop(from + duration + 0.02);
      playing.push(oscillator);
    }
  };

  try {
    const context = getNotificationSettings().sound ? getAudioContext() : null;

    if (context?.state === "running") {
      start(context);
    } else if (context) {
      // Paused: made before the first tap, or by iOS ("interrupted").
      // Tones given to a paused engine would all sound together later.
      const askedAt = Date.now();

      context
        .resume()
        .then(() => {
          if (!stopped && context.state === "running" && Date.now() - askedAt <= MAX_SOUND_DELAY_MS) {
            start(context);
          }
        })
        .catch(() => undefined);
    }
  } catch {
    // Autoplay rules can block audio before any user gesture.
  }

  return () => {
    stopped = true;
    playing.forEach((oscillator) => oscillator.stop());
  };
}

/** A short two-tone "ding" for a message. */
export function playNotificationSound() {
  playTones(DING, 0.15);
}

/** Ring for an incoming call until the returned function is called. */
export function startRingtone(): () => void {
  let stopRing = playTones(RING, 0.3);

  const intervalId = setInterval(() => {
    stopRing = playTones(RING, 0.3);
  }, RING_INTERVAL_MS);

  return () => {
    clearInterval(intervalId);
    stopRing();
  };
}

/**
 * Browsers (iPhone above all) only let a page make sound after a
 * tap, and iOS pauses it again in the background: every tap or
 * key wakes the engine, so later dings and rings are heard.
 */
export function keepSoundUnlocked(): () => void {
  const wake = () => {
    try {
      const context = getNotificationSettings().sound ? getAudioContext() : null;

      if (context && context.state !== "running") {
        void context.resume().catch(() => undefined);
      }
    } catch {
      // No sound in this browser: the app works without.
    }
  };
  const gestures = ["touchend", "click", "keydown"];

  gestures.forEach((name) => document.addEventListener(name, wake, { capture: true, passive: true }));

  return () => gestures.forEach((name) => document.removeEventListener(name, wake, { capture: true }));
}

/** "(3) Chat Platform" */
export function formatDocumentTitle(baseTitle: string, unread: number): string {
  return unread > 0 ? `(${unread > 99 ? "99+" : unread}) ${baseTitle}` : baseTitle;
}
