import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { rememberInviteFromAddress, takeInviteCode } from "./invite-pending";

const CODE = "Ab3_-Ab3_-Ab3_-x";
const OTHER = "Zz9_-Zz9_-Zz9_-y";
const HOUR = 60 * 60_000;

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("invite links opened before signing in", () => {
  it("remembers the code from the login page and hands it to the app once", () => {
    rememberInviteFromAddress(`?join=${CODE}`, 1000);

    expect(takeInviteCode(2000)).toBe(CODE);
    expect(takeInviteCode(3000)).toBeNull();
  });

  it("forgets a code remembered more than an hour ago", () => {
    rememberInviteFromAddress(`?join=${CODE}`, 0);

    expect(takeInviteCode(HOUR + 1)).toBeNull();
  });

  it("ignores anything that isn't an invite code", () => {
    rememberInviteFromAddress("?join=../../etc", 0);
    rememberInviteFromAddress("?mfa=1", 0);

    expect(window.localStorage.length).toBe(0);
  });

  it("takes the code from the address, removes it there, and prefers it to a remembered one", () => {
    rememberInviteFromAddress(`?join=${OTHER}`, 0);
    window.history.replaceState(null, "", `/?join=${CODE}&c=chat1`);

    expect(takeInviteCode(1)).toBe(CODE);
    expect(window.location.search).toBe("?c=chat1");
    // The remembered one was used up too.
    expect(takeInviteCode(2)).toBeNull();
  });
});
