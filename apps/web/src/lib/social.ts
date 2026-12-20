import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { getAudience } from "@/lib/posts";
import { MAX_BIO_LENGTH, type FeedPerson, type HashtagResult, type SocialProfile } from "@/lib/posts-shared";
import { isUuid, mapProfileRow, PROFILE_SELECT, type Profile, type ProfileRow } from "@/lib/profiles/profile";

/* ============================================================
 * SOCIAL PROFILES + FOLLOW
 *
 * A profile page: cover photo, bio and counts. Following someone
 * puts their public posts in my home feed; friends see each
 * other's friends-only posts as before.
 * ============================================================ */

export const SOCIAL_PROFILE_SELECT = `${PROFILE_SELECT}, bio, cover_url`;

export const BioSchema = z
  .string()
  .transform((value) => value.trim())
  .pipe(z.string().max(MAX_BIO_LENGTH, `Bio can be at most ${MAX_BIO_LENGTH} characters`));

export const FollowInputSchema = z.object({ following: z.boolean() });

type Row = ProfileRow & { bio?: string | null; cover_url?: string | null };

async function count(query: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> {
  const { count: value, error } = await query;

  if (error) {
    console.error("Failed to count:", error);
    return 0;
  }

  return value ?? 0;
}

/** Find a profile by id or by username ("dara" or "@dara"). */
export async function findProfileRow(supabase: SupabaseClient, idOrUsername: string): Promise<Row | null> {
  const key = idOrUsername.trim().replace(/^@/, "").toLowerCase();

  if (!key || key.length > 40) {
    return null;
  }

  const { data, error } = await supabase
    .from("profiles")
    .select(SOCIAL_PROFILE_SELECT)
    .eq(isUuid(key) ? "id" : "username", key)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to load profile: ${error.message}`);
  }

  return (data as Row | null) ?? null;
}

/** Profile page data as `viewerId` sees it; null if missing or blocked. */
export async function loadSocialProfile(
  supabase: SupabaseClient,
  viewerId: string,
  idOrUsername: string,
): Promise<SocialProfile | null> {
  const row = await findProfileRow(supabase, idOrUsername);

  if (!row) {
    return null;
  }

  const audience = await getAudience(supabase, viewerId);

  if (audience.blocked.has(row.id)) {
    return null;
  }

  const isMe = row.id === viewerId;
  let posts = supabase
    .from("posts")
    .select("id", { count: "exact", head: true })
    .eq("user_id", row.id)
    .eq("is_draft", false)
    .lte("created_at", new Date().toISOString());

  if (!isMe && !audience.friendIds.includes(row.id)) {
    posts = posts.eq("visibility", "public");
  }

  const [postCount, friendCount, followerCount, followingCount, followsMe] = await Promise.all([
    count(posts),
    count(
      supabase
        .from("friend_requests")
        .select("id", { count: "exact", head: true })
        .eq("status", "accepted")
        .or(`requester_id.eq.${row.id},addressee_id.eq.${row.id}`),
    ),
    count(supabase.from("follows").select("follower_id", { count: "exact", head: true }).eq("followee_id", row.id)),
    count(supabase.from("follows").select("followee_id", { count: "exact", head: true }).eq("follower_id", row.id)),
    isMe
      ? Promise.resolve(0)
      : count(
          supabase
            .from("follows")
            .select("follower_id", { count: "exact", head: true })
            .eq("follower_id", row.id)
            .eq("followee_id", viewerId),
        ),
  ]);

  return {
    ...mapProfileRow(row),
    bio: row.bio ?? null,
    coverUrl: row.cover_url ?? null,
    postCount,
    friendCount,
    followerCount,
    followingCount,
    isFollowing: !isMe && audience.followingIds.includes(row.id),
    followsMe: followsMe > 0,
    isMe,
  };
}

/* ============================================================
 * SEARCH + SUGGESTIONS
 * ============================================================ */

export const MAX_SUGGESTIONS = 12;

/** Add follow state (both ways) to people for the viewer. */
export async function toFeedPeople(
  supabase: SupabaseClient,
  viewerId: string,
  people: Profile[],
  mutualCounts: Map<string, number> = new Map(),
): Promise<FeedPerson[]> {
  if (people.length === 0) {
    return [];
  }

  const ids = people.map((person) => person.id);
  const [mine, theirs] = await Promise.all([
    supabase.from("follows").select("followee_id").eq("follower_id", viewerId).in("followee_id", ids),
    supabase.from("follows").select("follower_id").eq("followee_id", viewerId).in("follower_id", ids),
  ]);

  const following = new Set(((mine.data ?? []) as { followee_id: string }[]).map((row) => row.followee_id));
  const followers = new Set(((theirs.data ?? []) as { follower_id: string }[]).map((row) => row.follower_id));

  return people.map((person) => ({
    ...person,
    isFollowing: following.has(person.id),
    followsMe: followers.has(person.id),
    mutualCount: mutualCounts.get(person.id) ?? 0,
  }));
}

/** Hashtags of public posts starting with `prefix` (empty: most used). */
export async function searchHashtags(
  supabase: SupabaseClient,
  prefix: string,
  limit = 10,
): Promise<HashtagResult[]> {
  const { data, error } = await supabase.rpc("search_hashtags", { p_prefix: prefix, p_limit: limit });

  if (error) {
    console.error("Failed to search hashtags:", error);
    return [];
  }

  return ((data ?? []) as { tag: string; post_count: number | string }[]).map((row) => ({
    tag: row.tag,
    postCount: Number(row.post_count),
  }));
}

/**
 * People you may know: friends of your friends (most friends in
 * common first), then people who follow you. Never yourself, your
 * friends, people you already follow or anyone blocked.
 */
export async function loadSuggestions(supabase: SupabaseClient, viewerId: string): Promise<FeedPerson[]> {
  const audience = await getAudience(supabase, viewerId);
  const skip = new Set([viewerId, ...audience.friendIds, ...audience.followingIds, ...audience.blocked]);
  const mutual = new Map<string, number>();

  if (audience.friendIds.length > 0) {
    const list = `(${audience.friendIds.join(",")})`;
    const { data, error } = await supabase
      .from("friend_requests")
      .select("requester_id, addressee_id")
      .eq("status", "accepted")
      .or(`requester_id.in.${list},addressee_id.in.${list}`)
      .limit(2000);

    if (error) {
      console.error("Failed to load friends of friends:", error);
    }

    const friends = new Set(audience.friendIds);

    for (const row of (data ?? []) as { requester_id: string; addressee_id: string }[]) {
      // The friend's other side is the candidate.
      for (const [friend, other] of [
        [row.requester_id, row.addressee_id],
        [row.addressee_id, row.requester_id],
      ]) {
        if (friends.has(friend) && !skip.has(other)) {
          mutual.set(other, (mutual.get(other) ?? 0) + 1);
        }
      }
    }
  }

  const ranked = [...mutual.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);

  if (ranked.length < MAX_SUGGESTIONS) {
    const { data } = await supabase
      .from("follows")
      .select("follower_id")
      .eq("followee_id", viewerId)
      .order("created_at", { ascending: false })
      .limit(50);

    for (const row of (data ?? []) as { follower_id: string }[]) {
      if (!skip.has(row.follower_id) && !ranked.includes(row.follower_id)) {
        ranked.push(row.follower_id);
      }
    }
  }

  const ids = ranked.slice(0, MAX_SUGGESTIONS);

  if (ids.length === 0) {
    return [];
  }

  const { data: rows, error } = await supabase.from("profiles").select(PROFILE_SELECT).in("id", ids);

  if (error) {
    throw new Error(`Failed to load suggestions: ${error.message}`);
  }

  const byId = new Map(((rows ?? []) as ProfileRow[]).map((row) => [row.id, mapProfileRow(row)]));
  const people = ids.map((id) => byId.get(id)).filter((person): person is Profile => Boolean(person));

  return toFeedPeople(supabase, viewerId, people, mutual);
}
