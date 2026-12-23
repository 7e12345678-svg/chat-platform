import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  formatDocumentTitle,
  getNotificationSettings,
  saveNotificationSettings,
  showDesktopNotification,
} from "./notifications";

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("notification settings", () => {
  it("starts with everything on and remembers changes", () => {
    expect(getNotificationSettings()).toEqual({ desktop: true, sound: true, callSound: true, ringtone: "classic" });

    const mine = { desktop: false, sound: true, callSound: false, ringtone: "bell" } as const;
    saveNotificationSettings(mine);
    expect(getNotificationSettings()).toEqual(mine);
  });

  it("keeps calls silent for someone who had turned Sound off before", () => {
    window.localStorage.setItem("chat-notification-settings", JSON.stringify({ desktop: true, sound: false }));
    expect(getNotificationSettings()).toMatchObject({ sound: false, callSound: false });
  });

  it("falls back to the first ringtone when the saved one is unknown", () => {
    window.localStorage.setItem("chat-notification-settings", JSON.stringify({ ringtone: "gone" }));
    expect(getNotificationSettings().ringtone).toBe("classic");
  });

  it("ignores broken stored values", () => {
    window.localStorage.setItem("chat-notification-settings", "{not json");

    expect(getNotificationSettings()).toEqual({ desktop: true, sound: true, callSound: true, ringtone: "classic" });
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

    saveNotificationSettings({ ...getNotificationSettings(), desktop: false });
    showDesktopNotification({ title: "Dara", body: "again", tag: "c1" });
    expect(created).toHaveLength(1);

    FakeNotification.permission = "denied";
    saveNotificationSettings({ ...getNotificationSettings(), desktop: true });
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

describe("sounds", () => {
  let state: AudioContextState | "interrupted";
  /** What resume() ends in: "running", or still blocked until a tap. */
  let resumesTo: AudioContextState;
  let resume: ReturnType<typeof vi.fn<() => Promise<void>>>;
  let tones: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[];
  let sounds: typeof import("./notifications");

  beforeEach(async () => {
    vi.useFakeTimers();
    window.localStorage.clear();
    state = "running";
    resumesTo = "running";
    tones = [];
    resume = vi.fn(async () => {
      state = resumesTo;
    });

    const param = () => ({ value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });

    vi.stubGlobal(
      "AudioContext",
      class {
        currentTime = 0;
        destination = {};
        resume = resume;
        get state() {
          return state;
        }
        createGain() {
          return { connect: (target: unknown) => target, gain: param() };
        }
        createOscillator() {
          const tone = { start: vi.fn(), stop: vi.fn() };
          tones.push(tone);
          return { ...tone, connect: (target: unknown) => target, frequency: param() };
        }
      },
    );

    // The sound engine is kept for the page's life: a new page each time.
    vi.resetModules();
    sounds = await import("./notifications");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("dings for a message", () => {
    sounds.playNotificationSound();

    expect(tones).toHaveLength(2);
  });

  it.each(["suspended", "interrupted"] as const)("wakes an engine that is %s, then dings", async (paused) => {
    state = paused;

    sounds.playNotificationSound();
    expect(tones).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(0);

    expect(resume).toHaveBeenCalled();
    expect(tones).toHaveLength(2);
  });

  it("drops a sound the browser blocks, instead of playing them all at once later", async () => {
    state = "suspended";
    let allow = () => {};
    resume.mockImplementation(() => new Promise<void>((resolve) => (allow = resolve)));

    sounds.playNotificationSound();
    await vi.advanceTimersByTimeAsync(5000);
    state = "running";
    allow();
    await vi.advanceTimersByTimeAsync(0);

    expect(tones).toHaveLength(0);
  });

  it("is allowed to sound from the first tap on, until cleaned up", () => {
    state = "suspended";
    const stop = sounds.keepSoundUnlocked();
    expect(resume).not.toHaveBeenCalled();

    document.dispatchEvent(new Event("click"));
    expect(resume).toHaveBeenCalledTimes(1);

    // iOS pauses it again in the background: the next tap wakes it.
    state = "suspended";
    document.dispatchEvent(new Event("touchend"));
    expect(resume).toHaveBeenCalledTimes(2);

    stop();
    state = "suspended";
    document.dispatchEvent(new Event("click"));
    expect(resume).toHaveBeenCalledTimes(2);
  });

  it("rings again and again until stopped, and goes quiet at once", () => {
    const stop = sounds.startRingtone();
    const first = tones.length;
    // A ring is not the message ding.
    expect(first).toBeGreaterThan(2);

    vi.advanceTimersByTime(sounds.RING_INTERVAL_MS);
    expect(tones).toHaveLength(first * 2);

    const cutShort = tones.at(-1)!;
    const stopsBefore = cutShort.stop.mock.calls.length;
    stop();
    expect(cutShort.stop.mock.calls.length).toBe(stopsBefore + 1);

    vi.advanceTimersByTime(sounds.RING_INTERVAL_MS * 3);
    expect(tones).toHaveLength(first * 2);
  });

  it("doesn't ring after an answer that came while the engine was waking", async () => {
    state = "suspended";

    sounds.startRingtone()();
    await vi.advanceTimersByTimeAsync(0);

    expect(tones).toHaveLength(0);
  });

  const settings = { desktop: true, sound: true, callSound: true, ringtone: "classic" } as const;

  it("turns message sounds and the ringtone off separately", () => {
    sounds.saveNotificationSettings({ ...settings, sound: false });
    sounds.playNotificationSound();
    expect(tones).toHaveLength(0);
    sounds.startRingtone()();
    expect(tones.length).toBeGreaterThan(0);

    tones.length = 0;
    sounds.saveNotificationSettings({ ...settings, callSound: false });
    sounds.startRingtone()();
    expect(tones).toHaveLength(0);
    sounds.playNotificationSound();
    expect(tones).toHaveLength(2);
  });

  it("rings with the chosen ringtone, each one different", () => {
    const lengths = sounds.RINGTONES.map(({ id }) => {
      tones.length = 0;
      sounds.saveNotificationSettings({ ...settings, ringtone: id });
      sounds.startRingtone()();
      return tones.length;
    });

    expect(lengths.every((length) => length > 0)).toBe(true);
    expect(new Set(lengths).size).toBe(sounds.RINGTONES.length);
  });

  it("lets me hear a sound that is off, one at a time", () => {
    sounds.saveNotificationSettings({ ...settings, sound: false, callSound: false });

    sounds.previewSound("classic");
    const ring = tones.at(-1)!;
    const stops = ring.stop.mock.calls.length;
    sounds.previewSound("message");

    expect(ring.stop.mock.calls.length).toBe(stops + 1);
    expect(tones.length).toBeGreaterThan(2);
  });
});
