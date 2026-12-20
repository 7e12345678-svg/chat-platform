import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { loadSuggestions } from "@/lib/social";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * GET /api/users/suggestions
 * data: FeedPerson[]: friends of friends, people who follow me, then recently
 * active people.
 */
export async function GET() {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  try {
    return NextResponse.json({ success: true, data: await loadSuggestions(createSupabaseAdminClient(), user.id) });
  } catch (error) {
    console.error("Failed to load suggestions:", error);
    return jsonError("Failed to load suggestions", 500);
  }
}
