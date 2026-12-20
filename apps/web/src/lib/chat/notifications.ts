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
 */
export function showDesktopNotification({
  title,
  body,
  tag,
  icon,
  onClick,
}: {
  title: string;
  body: string;
  tag: string;
  icon?: string;
  onClick?: () => void;
}) {
  if (
    getNotificationPermission() !== "granted" ||
    !getNotificationSettings().desktop
  ) {
    return;
  }

  try {
    const notification = new Notification(title, {
      body: body.length > 140 ? `${body.slice(0, 137)}…` : body,
      tag,
      icon,
    });

    notification.onclick = () => {
      window.focus();
      onClick?.();
      notification.close();
    };
  } catch (error) {
    console.error("Failed to show notification:", error);
  }
}

let audioContext: AudioContext | null = null;

/** A short two-tone "ding", generated (no audio file needed). */
export function playNotificationSound() {
  if (typeof window === "undefined" || !getNotificationSettings().sound) {
    return;
  }

  try {
    const AudioContextClass =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;

    if (!AudioContextClass) {
      return;
    }

    audioContext ??= new AudioContextClass();
    const context = audioContext;
    const now = context.currentTime;

    [880, 1320].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = now + index * 0.12;

      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.15, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);

      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.2);
    });
  } catch {
    // Autoplay rules can block audio before any user gesture.
  }
}

/** "(3) Chat Platform" */
export function formatDocumentTitle(baseTitle: string, unread: number): string {
  return unread > 0 ? `(${unread > 99 ? "99+" : unread}) ${baseTitle}` : baseTitle;
}
