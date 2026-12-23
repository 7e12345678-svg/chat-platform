import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.hoisted(() => ({ state: "on", sendTestPush: vi.fn(), enablePush: vi.fn(), disablePush: vi.fn() }));
const previewSound = vi.hoisted(() => vi.fn());

vi.mock("@/lib/push-client", () => ({ ...push, getPushState: async () => push.state }));
vi.mock("@/lib/chat/notifications", async (original) => ({
  ...(await original<typeof import("@/lib/chat/notifications")>()),
  previewSound,
}));

import { getNotificationSettings } from "@/lib/chat/notifications";

import { NotificationSettings } from "./NotificationSettings";

const onDevice = (userAgent: string) => vi.stubGlobal("navigator", Object.create(navigator, { userAgent: { value: userAgent } }));

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  push.state = "on";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("NotificationSettings", () => {
  it("turns message and call sounds off separately", async () => {
    render(<NotificationSettings />);

    await userEvent.click(screen.getByRole("switch", { name: /Message sound/ }));
    expect(getNotificationSettings()).toMatchObject({ sound: false, callSound: true });

    await userEvent.click(screen.getByRole("switch", { name: /Call sound/ }));
    expect(getNotificationSettings()).toMatchObject({ sound: false, callSound: false });
  });

  it("plays a ringtone when it is chosen, and keeps it", async () => {
    render(<NotificationSettings />);

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Ringtone" }), "Bell");

    expect(previewSound).toHaveBeenCalledWith("bell");
    expect(getNotificationSettings().ringtone).toBe("bell");
  });

  it("has a button to hear each sound", async () => {
    render(<NotificationSettings />);

    await userEvent.click(screen.getByRole("button", { name: "Test message sound" }));
    expect(previewSound).toHaveBeenLastCalledWith("message");
    await userEvent.click(screen.getByRole("button", { name: "Test ringtone" }));
    expect(previewSound).toHaveBeenLastCalledWith("classic");
  });

  it("sends a test notification and says how it went", async () => {
    let finish: (failure: string | null) => void = () => undefined;
    push.sendTestPush.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    render(<NotificationSettings />);
    const button = await screen.findByRole<HTMLButtonElement>("button", { name: "Send a test notification" });

    await userEvent.click(button);
    expect(screen.getByRole("status").textContent).toMatch(/lock your phone/);
    expect(button.disabled).toBe(true);

    finish(null);
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/^Sent/));

    await userEvent.click(button);
    finish("It could not be sent");
    expect((await screen.findByRole("alert")).textContent).toBe("It could not be sent");
  });

  it("offers no test while push is off", async () => {
    push.state = "off";
    render(<NotificationSettings />);

    await screen.findByText("Get messages and calls when the app is closed");
    expect(screen.queryByRole("button", { name: "Send a test notification" })).toBeNull();
  });

  it.each([
    ["unsupported", "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)", /Add to Home Screen/],
    ["denied", "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)", /iPhone Settings/],
    ["denied", "Mozilla/5.0 (Macintosh)", /site settings/i],
    ["not-configured", "Mozilla/5.0 (Macintosh)", /VAPID/],
  ])("explains what to do when push is %s on %s", async (state, userAgent, help) => {
    onDevice(userAgent);
    push.state = state;
    render(<NotificationSettings />);

    const steps = await screen.findByRole("list", { name: "How to turn it on" });
    expect(steps.textContent).toMatch(help);
    expect(screen.getByRole<HTMLInputElement>("switch", { name: /Push notifications/ }).disabled).toBe(true);
  });
});
