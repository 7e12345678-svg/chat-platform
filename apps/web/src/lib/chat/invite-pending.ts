import { inviteCodeFromSearch, JOIN_PARAM } from "@/lib/chat/invites-shared";

/* ============================================================
 * AN INVITE LINK OPENED BEFORE SIGNING IN (browser)
 *
 * /?join=<code> sends a signed-out person to the login page
 * with the code still in the address. The login and sign-up
 * pages remember it here, so it still works after any way of
 * signing in (password, phone, Google…), which all end on /.
 * ============================================================ */

const STORAGE_KEY = "chat:pending-invite";
/** An old remembered link is not opened by surprise. */
const MAX_AGE_MS = 60 * 60_000;

/** On the login / sign-up page: remember ?join= from the address. */
export function rememberInviteFromAddress(search: string = window.location.search, now: number = Date.now()): void {
  const code = inviteCodeFromSearch(search);
  if (!code) return;

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ code, at: now }));
  } catch {
    // Private mode without storage: the link has to be opened again.
  }
}

function takeRemembered(now: number): string | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    window.localStorage.removeItem(STORAGE_KEY);
    if (!stored) return null;

    const { code, at } = JSON.parse(stored) as { code?: unknown; at?: unknown };
    const fresh = typeof at === "number" && now - at >= 0 && now - at < MAX_AGE_MS;
    return fresh ? inviteCodeFromSearch(`?${JOIN_PARAM}=${String(code)}`) : null;
  } catch {
    return null;
  }
}

/**
 * In the app, once: the invite code from the address (then
 * removed from the address bar) or the one remembered at login.
 */
export function takeInviteCode(now: number = Date.now()): string | null {
  const url = new URL(window.location.href);
  const fromAddress = inviteCodeFromSearch(url.search);
  const remembered = takeRemembered(now);

  if (url.searchParams.has(JOIN_PARAM)) {
    url.searchParams.delete(JOIN_PARAM);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }

  return fromAddress ?? remembered;
}
