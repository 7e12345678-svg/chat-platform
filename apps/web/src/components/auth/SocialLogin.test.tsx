import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const signInWithOAuth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/client", () => ({ createSupabaseBrowserClient: () => ({ auth: { signInWithOAuth } }) }));

import { SocialLogin } from "./SocialLogin";

const fetchMock = vi.fn();
const json = (body: unknown, ok = true) => ({ ok, json: async () => body });

function useProviders(google: boolean, apple: boolean, phone: boolean) {
  fetchMock.mockResolvedValue(json({ success: true, data: { google, apple, phone } }));
}

beforeEach(() => {
  signInWithOAuth.mockReset().mockResolvedValue({ error: null });
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SocialLogin", () => {
  it("opens Google and comes back to /auth/callback", async () => {
    useProviders(true, true, true);
    render(<SocialLogin />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));

    await waitFor(() =>
      expect(signInWithOAuth).toHaveBeenCalledWith({
        provider: "google",
        options: { redirectTo: `${window.location.origin}/auth/callback` },
      }),
    );
  });

  it("says so and lets people try again when the network fails", async () => {
    useProviders(true, true, true);
    signInWithOAuth.mockRejectedValueOnce(new Error("offline"));
    render(<SocialLogin />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Network error");
    expect((screen.getByRole("button", { name: "Continue with Google" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("explains a provider that is turned off", async () => {
    useProviders(false, false, false);
    render(<SocialLogin />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    fireEvent.click(screen.getByRole("button", { name: "Continue with Apple" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Apple isn't set up yet");
    expect(signInWithOAuth).not.toHaveBeenCalled();
  });

  it("sends a code to a phone number, then shows a wrong-code error", async () => {
    useProviders(true, true, true);
    render(<SocialLogin />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with phone number" }));

    fetchMock.mockResolvedValueOnce(json({ success: true, data: { phone: "+85512345678" } }));
    fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "012 345 678" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));

    const code = await screen.findByLabelText("6-digit code");
    fetchMock.mockResolvedValueOnce(json({ success: false, message: "That code is wrong or has expired" }, false));
    fireEvent.change(code, { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect((await screen.findByRole("alert")).textContent).toContain("wrong or has expired");
    expect(JSON.parse(fetchMock.mock.lastCall![1].body)).toEqual({ action: "verify", phone: "+85512345678", code: "000000" });
  });
});
