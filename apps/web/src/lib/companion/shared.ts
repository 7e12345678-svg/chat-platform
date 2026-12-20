/* ============================================================
 * «មិត្ត AI»: WHO IT IS (safe for the browser)
 *
 * An AI anyone can chat with. It has a normal account with this
 * fixed id, made by the server the first time someone starts a
 * chat with it (start.ts). It is never a person: every list of
 * people has to leave it out.
 * ============================================================ */

export const COMPANION_ID = "6f0d2c1e-9b57-4e3a-a41c-2d7e5a90c3b8";
export const COMPANION_USERNAME = "mitt_ai";
export const COMPANION_NAME = "មិត្ត AI";
export const COMPANION_AVATAR = "/mitt-ai.svg";

export function isCompanion(userId: string | null | undefined): boolean {
  return userId === COMPANION_ID;
}

/** Is this the key (conversations.direct_key) of someone's chat with the AI? */
export function isCompanionChat(directKey: string | null | undefined): boolean {
  return directKey?.split(":").includes(COMPANION_ID) ?? false;
}

/** Spaces, zero-width characters and capitals don't make it another name. */
const plain = (name: string) => name.normalize("NFC").replace(/[\s\u200b-\u200d\u2060\ufeff]/g, "").toLowerCase();

/** The AI's own name, which nobody else may use. */
export function isCompanionName(name: string): boolean {
  return plain(name) === plain(COMPANION_NAME);
}
