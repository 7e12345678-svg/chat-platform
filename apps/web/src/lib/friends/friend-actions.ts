/* ============================================================
 * FRIEND + BLOCK ACTIONS (browser side)
 * ============================================================
 *
 * Each call resolves with an error message, or null on success.
 */

async function send(url: string, init: RequestInit): Promise<string | null> {
  try {
    const response = await fetch(url, init);
    const result = await response.json().catch(() => null);

    if (!response.ok || !result?.success) {
      return result?.message || "Something went wrong";
    }

    return null;
  } catch {
    return "Network error. Please try again.";
  }
}

const jsonInit = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const friendActions = {
  /** Send a request (or accept theirs if they already asked). */
  sendRequest: (userId: string) =>
    send("/api/friends/requests", jsonInit("POST", { userId })),

  accept: (requestId: string) =>
    send(
      `/api/friends/requests/${encodeURIComponent(requestId)}`,
      jsonInit("PATCH", { action: "accept" }),
    ),

  /** Decline, cancel or unfriend. */
  remove: (requestId: string) =>
    send(
      `/api/friends/requests/${encodeURIComponent(requestId)}`,
      jsonInit("DELETE"),
    ),

  block: (userId: string) => send("/api/blocks", jsonInit("POST", { userId })),

  unblock: (userId: string) =>
    send(`/api/blocks/${encodeURIComponent(userId)}`, jsonInit("DELETE")),
};

/* ------------------------------------------------------------
 * Relationship with one person, from the friends overview.
 * ------------------------------------------------------------ */

export type Relationship =
  | { kind: "none" }
  | { kind: "friend"; requestId: string }
  | { kind: "outgoing"; requestId: string }
  | { kind: "incoming"; requestId: string }
  | { kind: "blocked" };

interface OverviewLike {
  friends: { id: string; requestId: string }[];
  incoming: { id: string; user: { id: string } }[];
  outgoing: { id: string; user: { id: string } }[];
  blocked: { id: string }[];
}

export function getRelationship(
  overview: OverviewLike | null,
  userId: string,
): Relationship {
  if (!overview) {
    return { kind: "none" };
  }

  if (overview.blocked.some((user) => user.id === userId)) {
    return { kind: "blocked" };
  }

  const friend = overview.friends.find((user) => user.id === userId);

  if (friend) {
    return { kind: "friend", requestId: friend.requestId };
  }

  const incoming = overview.incoming.find((item) => item.user.id === userId);

  if (incoming) {
    return { kind: "incoming", requestId: incoming.id };
  }

  const outgoing = overview.outgoing.find((item) => item.user.id === userId);

  if (outgoing) {
    return { kind: "outgoing", requestId: outgoing.id };
  }

  return { kind: "none" };
}
