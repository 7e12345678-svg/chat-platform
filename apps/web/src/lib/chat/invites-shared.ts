/* ============================================================
 * GROUP INVITE LINKS (browser and server)
 *
 * A link is the app's address with ?join=<code>. The code is 16
 * characters of base64url: 96 random bits, so it can't be
 * guessed (and the server limits how many a person may try).
 * ============================================================ */

export const JOIN_PARAM = "join";

const INVITE_CODE = /^[A-Za-z0-9_-]{16}$/;

export function isInviteCode(value: unknown): value is string {
  return typeof value === "string" && INVITE_CODE.test(value);
}

/** "https://chat.example/?join=Ab3…" */
export function inviteLink(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, "")}/?${JOIN_PARAM}=${encodeURIComponent(code)}`;
}

/** The code from a pasted link or address search, if it is one. */
export function inviteCodeFromSearch(search: string): string | null {
  const code = new URLSearchParams(search).get(JOIN_PARAM);
  return isInviteCode(code) ? code : null;
}
