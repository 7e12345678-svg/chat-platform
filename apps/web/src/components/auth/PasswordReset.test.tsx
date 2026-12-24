import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocaleForTests } from "@/lib/i18n";

import PasswordReset from "./PasswordReset";

const EMAIL = "dara@example.com";
const fetchMock = vi.fn<(address: string, init: RequestInit) => Promise<Response>>();
const onBack = vi.fn();

const answer = (status = 200, message?: string) =>
  new Response(JSON.stringify(status === 200 ? { success: true } : { success: false, message }), { status });
const sent = () => fetchMock.mock.calls.map(([address, init]) => [address, JSON.parse(String(init.body))]);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

/** Ask for a code and wait for the next step. */
async function askForCode() {
  render(<PasswordReset email={EMAIL} onBack={onBack} />);
  press("Send code");
  await screen.findByLabelText("Code from the email");
}

beforeEach(() => {
  onBack.mockReset();
  fetchMock.mockReset().mockImplementation(async () => answer());
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  setLocaleForTests("en");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("PasswordReset", () => {
  it("goes from the email to a new password and back to signing in", async () => {
    render(<PasswordReset email=" Dara@Example.com" onBack={onBack} />);
    press("Send code");

    await screen.findByLabelText("Code from the email");
    expect(sent()).toEqual([["/api/auth/reset", { action: "send", email: EMAIL }]]);
    // Not "we sent it": that would tell anyone who has an account.
    expect(screen.getByRole("status")).toHaveTextContent(`If an account uses ${EMAIL}, a code is on its way.`);

    type("Code from the email", "123 456");
    type("New password", "a-new-password");
    press("Change password");

    expect(await screen.findByRole("heading", { name: "Your password is changed" })).toBeInTheDocument();
    expect(sent()[1]).toEqual([
      "/api/auth/reset",
      { action: "change", email: EMAIL, code: "123456", password: "a-new-password" },
    ]);

    press("Sign in");
    expect(onBack).toHaveBeenCalledWith(EMAIL);
  });

  it("stays on the email, and says why, when no code could be sent", async () => {
    fetchMock.mockImplementation(async () => answer(503, "The email couldn't be sent. Try again later."));
    render(<PasswordReset email={EMAIL} onBack={onBack} />);
    press("Send code");

    expect(await screen.findByRole("alert")).toHaveTextContent("The email couldn't be sent. Try again later.");
    expect(screen.getByLabelText("Email")).toHaveValue(EMAIL);
  });

  it("asks for an email first", async () => {
    render(<PasswordReset onBack={onBack} />);

    for (const button of ["Send code", "I already have a code"]) {
      press(button);
      expect(await screen.findByRole("alert")).toHaveTextContent("Enter a valid email");
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("takes a code that came earlier, without sending another", async () => {
    render(<PasswordReset email={EMAIL} onBack={onBack} />);
    press("I already have a code");

    expect(await screen.findByLabelText("Code from the email")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Send a new code" })).toBeEnabled();
  });

  it("offers another code after a minute", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await askForCode();

    expect(screen.getByRole("button", { name: /^Send a new code in \d+ s$/ })).toBeDisabled();

    for (let second = 0; second < 60; second += 1) {
      await act(() => vi.advanceTimersByTimeAsync(1000));
    }

    press("Send a new code");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(sent()[1][1]).toEqual({ action: "send", email: EMAIL });
  });

  it("checks what was typed before using up the code", async () => {
    await askForCode();
    type("Code from the email", "123");
    type("New password", "a-new-password");
    press("Change password");
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter the code from the email");

    type("Code from the email", "123456");
    type("New password", "short");
    press("Change password");
    expect(await screen.findByRole("alert")).toHaveTextContent("Password must be at least 8 characters");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps what was typed when the code is wrong", async () => {
    await askForCode();
    fetchMock.mockImplementation(async () => answer(401, "That code is wrong or has expired"));
    type("Code from the email", "123456");
    type("New password", "a-new-password");
    press("Change password");

    expect(await screen.findByRole("alert")).toHaveTextContent("That code is wrong or has expired");
    expect(screen.getByLabelText("New password")).toHaveValue("a-new-password");
  });

  it.each([
    ["3512", "Too many tries. Try again in 59 min."],
    ["20", "Too many tries. Try again in 1 min."],
    [null, "Too many tries. Please try again later."],
  ])("says how long to wait after too many tries (Retry-After: %s)", async (seconds, text) => {
    fetchMock.mockImplementation(async () => {
      const response = answer(429, "Too many requests.");
      if (seconds) response.headers.set("Retry-After", seconds);
      return response;
    });
    render(<PasswordReset email={EMAIL} onBack={onBack} />);
    press("Send code");

    expect((await screen.findByRole("alert")).textContent).toBe(text);
  });

  it("can show the new password", async () => {
    await askForCode();
    expect(screen.getByLabelText("New password")).toHaveAttribute("type", "password");
    press("Show password");
    expect(screen.getByLabelText("New password")).toHaveAttribute("type", "text");
  });

  it("goes back one step at a time", async () => {
    await askForCode();
    press("Use a different email");
    expect(screen.getByLabelText("Email")).toHaveValue(EMAIL);

    press("Back to sign in");
    expect(onBack).toHaveBeenCalledWith(EMAIL);
  });

  it("speaks Khmer", () => {
    setLocaleForTests("km");
    render(<PasswordReset onBack={onBack} />);
    expect(screen.getByRole("heading").textContent).toMatch(/[\u1780-\u17ff]/);
  });
});
