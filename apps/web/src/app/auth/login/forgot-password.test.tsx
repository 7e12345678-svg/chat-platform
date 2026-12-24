import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

// Has its own tests; here it would only ask which providers are on.
vi.mock("@/components/auth/SocialLogin", () => ({ SocialLogin: () => <p>Other ways</p> }));

import LoginPage from "./page";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

it("opens from the sign-in form with the email that was typed", async () => {
  render(<LoginPage />);
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "dara@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));

  expect(await screen.findByRole("heading", { name: "Forgot your password?" })).toBeInTheDocument();
  expect(screen.getByLabelText("Email")).toHaveValue("dara@example.com");
  expect(screen.queryByRole("heading", { name: "Welcome back" })).toBeNull();
  expect(screen.queryByLabelText("Password")).toBeNull();
  expect(screen.queryByText("Other ways")).toBeNull();
});

it("opens from /auth/login?reset=1 (Settings), and closing it cleans the address", async () => {
  window.history.replaceState(null, "", "/auth/login?reset=1");
  render(<LoginPage />);

  await screen.findByRole("heading", { name: "Forgot your password?" });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "sok@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Back to sign in" }));

  expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
  expect(screen.getByLabelText("Email")).toHaveValue("sok@example.com");
  expect(window.location.search).toBe("");
});
