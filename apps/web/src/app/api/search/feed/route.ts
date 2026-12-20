import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import type { FeedSearchResult } from "@/lib/posts-shared";
import { cleanPeopleQuery, searchProfiles } from "@/lib/profiles/search";
import { rateLimitResponse } from "@/lib/rate-limit";
import { searchHashtags, toFeedPeople } from "@/lib/social";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

const PEOPLE_LIMIT = 8;
const TAG_LIMIT = 8;

/**
 * GET /api/search/feed?q=<text>
 * data: { people, tags }
 *
 * People by name or @username, and #hashtags starting with the
 * text. "#tra" searches hashtags only, "@da" people only. With no
 * text: the most used hashtags. Posts are searched with
 * GET /api/posts?feed=explore&q=<text> (paged).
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

  const raw = (new URL(request.url).searchParams.get("q") ?? "").trim();
  const onlyTags = raw.startsWith("#");
  const onlyPeople = raw.startsWith("@");
  const tagPrefix = raw
    .replace(/^#/, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_]/gu, "")
    .slice(0, 50);
  const peopleQuery = cleanPeopleQuery(raw.replace(/^#/, ""));
  const supabase = createSupabaseAdminClient();

  try {
    const [people, tags] = await Promise.all([
      onlyTags || !peopleQuery
        ? Promise.resolve([])
        : searchProfiles(supabase, user.id, peopleQuery, PEOPLE_LIMIT).then((found) => toFeedPeople(supabase, user.id, found)),
      onlyPeople || (raw && !tagPrefix) ? Promise.resolve([]) : searchHashtags(supabase, tagPrefix, TAG_LIMIT),
    ]);

    const data: FeedSearchResult = { people, tags };
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error("Failed to search:", error);
    return jsonError("Search failed", 500);
  }
}
