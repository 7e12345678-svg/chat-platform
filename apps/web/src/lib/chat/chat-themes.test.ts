import { afterEach, describe, expect, it } from "vitest";

import { setLocaleForTests } from "@/lib/i18n";

import {
  CHAT_THEMES,
  chatThemeStyle,
  describeThemeEvent,
  isChatThemeId,
  isPhotoAccent,
  readChatEvent,
  themeEventInfo,
} from "./chat-themes";

afterEach(() => setLocaleForTests("en"));

describe("chat theme presets", () => {
  it("has eight ready-made themes with a look for dark and light mode", () => {
    expect(CHAT_THEMES).toHaveLength(8);

    for (const preset of CHAT_THEMES) {
      expect(isChatThemeId(preset.id)).toBe(true);
      expect(preset.dark.background).toMatch(/gradient/);
      expect(preset.light.background).toMatch(/gradient/);
    }
  });

  it("refuses unknown ids", () => {
    expect(isChatThemeId("photo")).toBe(false);
    expect(isChatThemeId("lava")).toBe(false);
    expect(isChatThemeId(null)).toBe(false);
  });

  it("knows the photo accents", () => {
    expect(isPhotoAccent("indigo")).toBe(true);
    expect(isPhotoAccent("#ff0000")).toBe(false);
  });
});

describe("theme events (messages.call_info)", () => {
  it("reads a theme event", () => {
    expect(readChatEvent(themeEventInfo("ocean"))).toEqual({ type: "theme", theme: "ocean" });
    expect(readChatEvent(themeEventInfo("photo"))).toEqual({ type: "theme", theme: "photo" });
    expect(readChatEvent(themeEventInfo(null))).toEqual({ type: "theme", theme: null });
  });

  it("ignores call history and junk", () => {
    expect(readChatEvent({ callId: "c1", status: "ended", video: false })).toBeNull();
    expect(readChatEvent({ event: "theme", theme: "lava" })).toEqual({ type: "theme", theme: null });
    expect(readChatEvent(null)).toBeNull();
    expect(readChatEvent("theme")).toBeNull();
  });

  it("says who changed it", () => {
    expect(describeThemeEvent({ type: "theme", theme: "ocean" }, true, "Dara")).toBe("You changed the theme");
    expect(describeThemeEvent({ type: "theme", theme: "photo" }, false, "Dara")).toBe("Dara changed the theme");
    expect(describeThemeEvent({ type: "theme", theme: null }, false, "Dara")).toBe("Dara reset the theme");
    expect(describeThemeEvent({ type: "theme", theme: null }, true, "Dara")).toBe("You reset the theme");
  });

  it("says it in Khmer", () => {
    setLocaleForTests("km");
    expect(describeThemeEvent({ type: "theme", theme: "ocean" }, false, "Dara")).toContain("Dara");
    expect(describeThemeEvent({ type: "theme", theme: "ocean" }, false, "Dara")).not.toContain("changed");
  });
});

describe("chatThemeStyle", () => {
  it("leaves the default look alone", () => {
    expect(chatThemeStyle(null)).toBeUndefined();
  });

  it("sets both modes for a preset", () => {
    const style = chatThemeStyle({ id: "ocean", accent: null, backgroundUrl: null })!;
    const ocean = CHAT_THEMES.find((preset) => preset.id === "ocean")!;

    expect(style["--ct-bg-dark"]).toBe(ocean.dark.background);
    expect(style["--ct-bg-light"]).toBe(ocean.light.background);
    expect(style["--ct-accent"]).toBe(ocean.accent);
  });

  it("dims a photo so text stays readable", () => {
    const style = chatThemeStyle({ id: "photo", accent: "pink", backgroundUrl: "https://x.test/a.jpg?token=1" })!;

    expect(style["--ct-bg-dark"]).toContain('url("https://x.test/a.jpg?token=1")');
    expect(style["--ct-bg-dark"]).toContain("rgba(0, 0, 0, 0.45)");
    expect(style["--ct-bg-light"]).toContain("rgba(255, 255, 255, 0.55)");
    expect(style["--ct-accent"]).toBe("#db2777");
  });

  it("keeps a URL from breaking out of the CSS value", () => {
    const style = chatThemeStyle({ id: "photo", accent: null, backgroundUrl: 'https://x.test/a"); color: red' })!;

    expect(style["--ct-bg-dark"]).not.toContain('a")');
  });
});
