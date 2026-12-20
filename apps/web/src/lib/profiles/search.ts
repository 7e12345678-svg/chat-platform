import type { SupabaseClient } from "@supabase/supabase-js";

import { getBlockedUserIds } from "@/lib/chat/blocks";
import { isCompanion } from "@/lib/companion/shared";
import { mapProfileRow, PROFILE_SELECT, type Profile, type ProfileRow } from "@/lib/profiles/profile";

export const MAX_PEOPLE_QUERY_LENGTH = 50;
export const MAX_PEOPLE_RESULTS = 20;

/** Escape LIKE wildcards so user input is matched literally. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/** "  @Dara " → "Dara" (at most 50 characters). */
export function cleanPeopleQuery(raw: string): string {
  return raw.trim().replace(/^@/, "").slice(0, MAX_PEOPLE_QUERY_LENGTH);
}

/**
 * People whose username or display name contains `query`, except
 * the viewer, anyone blocked either way and the AI (not a person).
 * Usernames first.
 */
export async function searchProfiles(
  supabase: SupabaseClient,
  viewerId: string,
  query: string,
  limit = MAX_PEOPLE_RESULTS,
): Promise<Profile[]> {
  if (!query) {
    return [];
  }

  const pattern = `%${escapeLikePattern(query)}%`;

  // Two simple queries instead of one .or() filter: values in
  // .or() are not escaped, so commas or parentheses in the
  // search text could change the filter.
  const [byUsername, byDisplayName, blockedIds] = await Promise.all([
    supabase.from("profiles").select(PROFILE_SELECT).ilike("username", pattern).neq("id", viewerId).order("username").limit(limit),
    supabase
      .from("profiles")
      .select(PROFILE_SELECT)
      .ilike("display_name", pattern)
      .neq("id", viewerId)
      .order("display_name")
      .limit(limit),
    getBlockedUserIds(supabase, viewerId),
  ]);

  if (byUsername.error || byDisplayName.error) {
    throw new Error(`Failed to search users: ${(byUsername.error ?? byDisplayName.error)?.message}`);
  }

  const results = new Map<string, Profile>();

  for (const row of [...(byUsername.data as ProfileRow[]), ...(byDisplayName.data as ProfileRow[])]) {
    if (!results.has(row.id) && !blockedIds.has(row.id) && !isCompanion(row.id)) {
      results.set(row.id, mapProfileRow(row));
    }
  }

  return [...results.values()].slice(0, limit);
}
