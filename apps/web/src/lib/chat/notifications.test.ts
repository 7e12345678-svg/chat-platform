import { afterEach, describe, expect, it, vi } from "vitest";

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

describe("formatDocumentTitle", () => {
  it("prefixes the unread count", () => {
    expect(formatDocumentTitle("Chat Platform", 0)).toBe("Chat Platform");
    expect(formatDocumentTitle("Chat Platform", 3)).toBe("(3) Chat Platform");
    expect(formatDocumentTitle("Chat Platform", 150)).toBe("(99+) Chat Platform");
  });
});
