import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AccountSettings } from "./AccountSettings";

const signsInWith = (hasPassword: boolean, methods: string[]) =>
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ success: true, data: { hasPassword, methods } })));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AccountSettings: a forgotten current password", () => {
  it("leads to a code by email", () => {
    signsInWith(true, ["email"]);
    render(<AccountSettings onAccountDeleted={vi.fn()} />);

    expect(screen.getByRole("link", { name: "Forgot your current password?" })).toHaveAttribute(
      "href",
      "/auth/login?reset=1",
    );
  });

  it("isn't offered to people who sign in with Google", async () => {
    signsInWith(false, ["google"]);
    render(<AccountSettings onAccountDeleted={vi.fn()} />);

    await screen.findByText(/You sign in with Google/);
    expect(screen.queryByRole("link", { name: "Forgot your current password?" })).toBeNull();
  });
});
