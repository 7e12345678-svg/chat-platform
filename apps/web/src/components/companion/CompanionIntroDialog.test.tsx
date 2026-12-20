import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { COMPANION_NAME } from "@/lib/companion/shared";
import { setLocaleForTests } from "@/lib/i18n";

import { CompanionIntroDialog } from "./CompanionIntroDialog";

afterEach(() => {
  cleanup();
  setLocaleForTests("en");
});

const start = () => screen.queryByRole("button", { name: "I'm 18 or older, start chatting" });

describe("the introduction of the AI", () => {
  it("says what it is and where the words go, before the first message", () => {
    render(<CompanionIntroDialog ready onClose={vi.fn()} onStart={vi.fn()} />);

    const dialog = screen.getByRole("dialog", { name: COMPANION_NAME });
    expect(dialog.textContent).toContain("not a person");
    expect(dialog.textContent).toContain("Claude");
    expect(dialog.textContent).toContain("Anthropic");
    expect(dialog.textContent).toContain("18 or older");
    expect(dialog.textContent).toContain("Your other chats are never sent");
  });

  it("is in Khmer for people who use the app in Khmer", () => {
    setLocaleForTests("km");
    render(<CompanionIntroDialog ready={false} onClose={vi.fn()} onStart={vi.fn()} />);

    const text = screen.getByRole("dialog").textContent!;
    expect(text).toContain("មិនមែនមនុស្ស");
    expect(text).toContain("ឆាប់ៗនេះ");
    // Names stay as they are; everything else is Khmer.
    expect(text.replace(/AI|Claude|Anthropic/g, "")).not.toMatch(/[A-Za-z]{3,}/);
  });

  it("can't be started while there is no AI behind it", async () => {
    const onStart = vi.fn();
    render(<CompanionIntroDialog ready={false} onClose={vi.fn()} onStart={onStart} />);

    expect(start()).toBeNull();
    const soon = screen.getByRole<HTMLButtonElement>("button", { name: "Coming soon" });
    expect(soon.disabled).toBe(true);
    await userEvent.click(soon);
    expect(onStart).not.toHaveBeenCalled();
  });

  it("is only something to read then: no \"Not now\", as there is nothing to start", async () => {
    const onClose = vi.fn();
    render(<CompanionIntroDialog ready={false} onClose={onClose} onStart={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("starts once, however often it is tapped", async () => {
    const onStart = vi.fn(() => new Promise<void>(() => undefined));
    render(<CompanionIntroDialog ready onClose={vi.fn()} onStart={onStart} />);

    await userEvent.click(start()!);
    await userEvent.click(screen.getByRole("button", { name: "Opening…" }));

    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("shows why it didn't work, and lets them try again", async () => {
    render(<CompanionIntroDialog ready onClose={vi.fn()} onStart={vi.fn(async () => "You opened this chat too many times today. Please try again tomorrow.")} />);

    await userEvent.click(start()!);

    expect((await screen.findByRole("alert")).textContent).toContain("too many times today");
    expect(start()).toBeTruthy();
  });

  it("closes with the button, Escape or a tap outside", async () => {
    const onClose = vi.fn();
    render(<CompanionIntroDialog ready onClose={onClose} onStart={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: "Not now" }));
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("dialog").parentElement!);

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(3));
  });
});
