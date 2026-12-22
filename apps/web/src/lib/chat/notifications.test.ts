import { afterEach, describe, expect, it, vi } from "vitest";

import {
  formatDocumentTitle,
  getNotificationSettings,
  playNotificationSound,
  saveNotificationSettings,
  showDesktopNotification,
} from "./notifications";

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("notification settings", () => {
  it("defaults to desktop + sound on and remembers changes", () => {
    expect(getNotificationSettings()).toEqual({ desktop: true, sound: true });

    saveNotificationSettings({ desktop: false, sound: true });

    expect(getNotificationSettings()).toEqual({ desktop: false, sound: true });
  });

  it("ignores broken stored values", () => {
    window.localStorage.setItem("chat-notification-settings", "{not json");

    expect(getNotificationSettings()).toEqual({ desktop: true, sound: true });
  });
});

describe("showDesktopNotification", () => {
  it("shows a notification only when permission is granted and enabled", () => {
    const created: { title: string; options: NotificationOptions }[] = [];

    class FakeNotification {
      static permission = "granted";
      onclick: (() => void) | null = null;
      constructor(title: string, options: NotificationOptions) {
        created.push({ title, options });
      }
      close() {}
    }

    vi.stubGlobal("Notification", FakeNotification);

    showDesktopNotification({ title: "Dara", body: "hello", tag: "c1" });
    expect(created).toEqual([{ title: "Dara", options: { body: "hello", tag: "c1", icon: undefined } }]);

    saveNotificationSettings({ desktop: false, sound: true });
    showDesktopNotification({ title: "Dara", body: "again", tag: "c1" });
    expect(created).toHaveLength(1);

    FakeNotification.permission = "denied";
    saveNotificationSettings({ desktop: true, sound: true });
    showDesktopNotification({ title: "Dara", body: "denied", tag: "c1" });
    expect(created).toHaveLength(1);
  });
});

describe("showDesktopNotification on Android", () => {
  afterEach(() => {
    Object.defineProperty(navigator, "serviceWorker", { value: undefined, configurable: true });
  });

  it("shows it through the service worker when the page may not (Android Chrome)", async () => {
    class AndroidNotification {
      static permission = "granted";
      constructor() {
        throw new TypeError("Failed to construct 'Notification': Illegal constructor.");
      }
    }

    const showNotification = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("Notification", AndroidNotification);
    Object.defineProperty(navigator, "serviceWorker", {
      value: { ready: Promise.resolve({ showNotification }) },
      configurable: true,
    });

    showDesktopNotification({ title: "Dara", body: "hello", tag: "c1", conversationId: "c1" });
    await vi.waitFor(() => expect(showNotification).toHaveBeenCalled());

    expect(showNotification).toHaveBeenCalledWith("Dara", {
      body: "hello",
      tag: "c1",
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      data: { url: "/", conversationId: "c1" },
    });
  });
});

describe("formatDocumentTitle", () => {
  it("prefixes the unread count", () => {
    expect(formatDocumentTitle("Chat Platform", 0)).toBe("Chat Platform");
    expect(formatDocumentTitle("Chat Platform", 3)).toBe("(3) Chat Platform");
    expect(formatDocumentTitle("Chat Platform", 150)).toBe("(99+) Chat Platform");
  });
});

describe("playNotificationSound", () => {
  it("wakes a sound engine the browser started paused (made before the first tap)", () => {
    const resume = vi.fn().mockResolvedValue(undefined);
    const node = () => ({
      connect: vi.fn((target: unknown) => target),
      start: vi.fn(),
      stop: vi.fn(),
      frequency: { value: 0 },
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
    });

    class FakeAudioContext {
      state = "suspended";
      currentTime = 0;
      destination = {};
      resume = resume;
      createOscillator = node;
      createGain = node;
    }

    vi.stubGlobal("AudioContext", FakeAudioContext);

    playNotificationSound();

    expect(resume).toHaveBeenCalled();
  });
});
