import type { SupabaseClient } from "@supabase/supabase-js";

import {
  mapProfileRow,
  PROFILE_SELECT,
  type Profile,
  type ProfileRow,
} from "@/lib/profiles/profile";

/* ============================================================
 * FRIENDS
 * ============================================================ */

export interface FriendRequestRow {
  id: string;
  requester_id: string;
  addressee_id: string;
  status: "pending" | "accepted";
  created_at: string;
}

export interface FriendRequest {
  id: string;
  user: Profile;
  createdAt: string;
}

export interface FriendsOverview {
  friends: (Profile & { requestId: string })[];
  incoming: FriendRequest[];
  outgoing: FriendRequest[];
  blocked: Profile[];
}

export const FRIEND_REQUEST_SELECT =
  "id, requester_id, addressee_id, status, created_at";

/** The friend_requests row between two users, if any. */
export async function findFriendRequest(
  supabase: SupabaseClient,
  userA: string,
  userB: string,
): Promise<{ ok: true; row: FriendRequestRow | null } | { ok: false }> {
  const { data, error } = await supabase
    .from("friend_requests")
    .select(FRIEND_REQUEST_SELECT)
    .in("requester_id", [userA, userB])
    .in("addressee_id", [userA, userB])
    .maybeSingle();

  if (error) {
    console.error("Failed to load friend request:", error);
    return { ok: false };
  }

  return { ok: true, row: (data as FriendRequestRow | null) ?? null };
}

/** Friends, pending requests (both ways) and blocked users. */
export async function loadFriendsOverview(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ ok: true; data: FriendsOverview } | { ok: false }> {
  const [asRequester, asAddressee, blocks] = await Promise.all([
    supabase
      .from("friend_requests")
      .select(FRIEND_REQUEST_SELECT)
      .eq("requester_id", userId),
    supabase
      .from("friend_requests")
      .select(FRIEND_REQUEST_SELECT)
      .eq("addressee_id", userId),
    supabase.from("blocks").select("blocked_id").eq("blocker_id", userId),
  ]);

  if (asRequester.error || asAddressee.error || blocks.error) {
    console.error(
      "Failed to load friends:",
      asRequester.error ?? asAddressee.error ?? blocks.error,
    );
    return { ok: false };
  }

  const rows = [
    ...((asRequester.data ?? []) as FriendRequestRow[]),
    ...((asAddressee.data ?? []) as FriendRequestRow[]),
  ];
  const blockedIds = ((blocks.data ?? []) as { blocked_id: string }[]).map(
    (row) => row.blocked_id,
  );

  const otherIds = [
    ...new Set([
      ...rows.map((row) =>
        row.requester_id === userId ? row.addressee_id : row.requester_id,
      ),
      ...blockedIds,
    ]),
  ];

  const profiles = new Map<string, Profile>();

  if (otherIds.length > 0) {
    const { data, error } = await supabase
      .from("profiles")
      .select(PROFILE_SELECT)
      .in("id", otherIds);

    if (error) {
      console.error("Failed to load friend profiles:", error);
      return { ok: false };
    }

    for (const row of (data ?? []) as ProfileRow[]) {
      profiles.set(row.id, mapProfileRow(row));
    }
  }

  const overview: FriendsOverview = {
    friends: [],
    incoming: [],
    outgoing: [],
    blocked: blockedIds.flatMap((id) => {
      const profile = profiles.get(id);
      return profile ? [profile] : [];
    }),
  };

  for (const row of rows) {
    const otherId =
      row.requester_id === userId ? row.addressee_id : row.requester_id;
    const user = profiles.get(otherId);

    if (!user || blockedIds.includes(otherId)) {
      continue;
    }

    if (row.status === "accepted") {
      overview.friends.push({ ...user, requestId: row.id });
    } else if (row.requester_id === userId) {
      overview.outgoing.push({ id: row.id, user, createdAt: row.created_at });
    } else {
      overview.incoming.push({ id: row.id, user, createdAt: row.created_at });
    }
  }

  overview.friends.sort((a, b) => a.displayName.localeCompare(b.displayName));
  overview.incoming.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  overview.outgoing.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return { ok: true, data: overview };
}
