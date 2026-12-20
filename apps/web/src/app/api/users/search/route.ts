import { NextResponse } from "next/server";
import { rateLimitResponse } from "@/lib/rate-limit";

import { requireUser } from "@/lib/auth/requireUser";
import { getBlockedUserIds } from "@/lib/chat/blocks";
import {
  mapProfileRow,
  PROFILE_SELECT,
  type Profile,
  type ProfileRow,
} from "@/lib/profiles/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

const MAX_QUERY_LENGTH = 50;
const MAX_RESULTS = 20;

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/** Escape LIKE wildcards so user input is matched literally. */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/**
 * ============================================================
 * GET /api/users/search?q=<text>
 * ============================================================
 *
 * Find other users by username or display name.
 * A leading "@" is ignored, so "@dara" and "dara" both work.
 * The signed-in user is never included.
 */
export async function GET(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("search", user.id);

  if (limited) {
    return limited;
  }

  const rawQuery = new URL(request.url).searchParams.get("q") ?? "";
  const query = rawQuery.trim().replace(/^@/, "").slice(0, MAX_QUERY_LENGTH);

  if (!query) {
    return NextResponse.json({ success: true, data: [] });
  }

  const pattern = `%${escapeLikePattern(query)}%`;

  const supabase = createSupabaseAdminClient();

  // Two simple queries instead of one .or() filter: values in
  // .or() are not escaped, so commas or parentheses in the
  // search text could change the filter.
  const [byUsername, byDisplayName, blockedIds] = await Promise.all([
    supabase
      .from("profiles")
      .select(PROFILE_SELECT)
      .ilike("username", pattern)
      .neq("id", user.id)
      .order("username")
      .limit(MAX_RESULTS),
    supabase
      .from("profiles")
      .select(PROFILE_SELECT)
      .ilike("display_name", pattern)
      .neq("id", user.id)
      .order("display_name")
      .limit(MAX_RESULTS),
    getBlockedUserIds(supabase, user.id),
  ]);

  if (byUsername.error || byDisplayName.error) {
    console.error(
      "Failed to search users:",
      byUsername.error ?? byDisplayName.error,
    );
    return jsonError("Failed to search users", 500);
  }

  const results = new Map<string, Profile>();

  for (const row of [
    ...(byUsername.data as ProfileRow[]),
    ...(byDisplayName.data as ProfileRow[]),
  ]) {
    // People blocked either way don't show up in search.
    if (!results.has(row.id) && !blockedIds.has(row.id)) {
      results.set(row.id, mapProfileRow(row));
    }
  }

  return NextResponse.json({
    success: true,
    data: [...results.values()].slice(0, MAX_RESULTS),
  });
}
