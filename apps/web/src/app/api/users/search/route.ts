import { NextResponse } from "next/server";
import { rateLimitResponse } from "@/lib/rate-limit";

import { requireUser } from "@/lib/auth/requireUser";
import { cleanPeopleQuery, searchProfiles } from "@/lib/profiles/search";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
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

  const query = cleanPeopleQuery(new URL(request.url).searchParams.get("q") ?? "");

  if (!query) {
    return NextResponse.json({ success: true, data: [] });
  }

  try {
    const people = await searchProfiles(createSupabaseAdminClient(), user.id, query);
    return NextResponse.json({ success: true, data: people });
  } catch (error) {
    console.error("Failed to search users:", error);
    return jsonError("Failed to search users", 500);
  }
}
