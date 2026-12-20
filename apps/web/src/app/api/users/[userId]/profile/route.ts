import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { loadSocialProfile } from "@/lib/social";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ userId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * GET /api/users/[userId]/profile   (id or username)
 * data: SocialProfile — cover, bio, counts, follow state.
 */
export async function GET(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { userId } = await params;

  try {
    const profile = await loadSocialProfile(createSupabaseAdminClient(), user.id, decodeURIComponent(userId));

    return profile
      ? NextResponse.json({ success: true, data: profile })
      : jsonError("User not found", 404);
  } catch (error) {
    console.error("Failed to load profile:", error);
    return jsonError("Failed to load the profile", 500);
  }
}
