import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { isUuid, mapProfileRow, PROFILE_SELECT, type ProfileRow } from "@/lib/profiles/profile";
import { canViewStories, STORY_BUCKET } from "@/lib/stories";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ storyId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

async function loadStory(storyId: string) {
  const supabase = createSupabaseAdminClient();

  if (!isUuid(storyId)) {
    return { supabase, story: null, error: null };
  }

  const { data, error } = await supabase
    .from("stories")
    .select("id, user_id, image_path, expires_at")
    .eq("id", storyId)
    .maybeSingle();

  return {
    supabase,
    story: data as { id: string; user_id: string; image_path: string | null; expires_at: string } | null,
    error,
  };
}

/**
 * GET /api/stories/[storyId]   (owner only)
 * data: viewers [{ user, viewedAt, reaction }], newest first.
 */
export async function GET(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { storyId } = await params;
  const { supabase, story, error } = await loadStory(storyId);

  if (error) {
    console.error("Failed to load story:", error);
    return jsonError("Failed to load viewers", 500);
  }

  if (!story || story.user_id !== user.id) {
    return jsonError("Story not found", 404);
  }

  const [{ data: views }, { data: reactionRows }] = await Promise.all([
    supabase
      .from("story_views")
      .select("viewer_id, viewed_at")
      .eq("story_id", story.id)
      .order("viewed_at", { ascending: false }),
    supabase.from("story_reactions").select("user_id, emoji").eq("story_id", story.id),
  ]);

  const reactions = new Map(
    ((reactionRows ?? []) as { user_id: string; emoji: string }[]).map((row) => [row.user_id, row.emoji]),
  );

  const rows = (views ?? []) as { viewer_id: string; viewed_at: string }[];

  if (rows.length === 0) {
    return NextResponse.json({ success: true, data: [] });
  }

  const { data: profiles } = await supabase
    .from("profiles")
    .select(PROFILE_SELECT)
    .in(
      "id",
      rows.map((row) => row.viewer_id),
    );

  const byId = new Map(((profiles ?? []) as ProfileRow[]).map((row) => [row.id, mapProfileRow(row)]));

  return NextResponse.json({
    success: true,
    data: rows
      .filter((row) => byId.has(row.viewer_id))
      .map((row) => ({
        user: byId.get(row.viewer_id),
        viewedAt: row.viewed_at,
        reaction: reactions.get(row.viewer_id) ?? null,
      })),
  });
}

/**
 * POST /api/stories/[storyId]   mark it as seen by me.
 */
export async function POST(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { storyId } = await params;
  const { supabase, story, error } = await loadStory(storyId);

  if (error) {
    console.error("Failed to load story:", error);
    return jsonError("Failed to update story", 500);
  }

  if (
    !story ||
    Date.parse(story.expires_at) <= Date.now() ||
    !(await canViewStories(supabase, user.id, story.user_id))
  ) {
    return jsonError("Story not found", 404);
  }

  // My own views are not counted.
  if (story.user_id !== user.id) {
    const { error: viewError } = await supabase
      .from("story_views")
      .upsert(
        { story_id: story.id, viewer_id: user.id },
        { onConflict: "story_id,viewer_id", ignoreDuplicates: true },
      );

    if (viewError) {
      console.error("Failed to save story view:", viewError);
      return jsonError("Failed to update story", 500);
    }
  }

  return NextResponse.json({ success: true });
}

/**
 * DELETE /api/stories/[storyId]   (owner only)
 */
export async function DELETE(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const { storyId } = await params;
  const { supabase, story, error } = await loadStory(storyId);

  if (error) {
    console.error("Failed to load story:", error);
    return jsonError("Failed to delete story", 500);
  }

  if (!story || story.user_id !== user.id) {
    return jsonError("Story not found", 404);
  }

  const { error: deleteError } = await supabase.from("stories").delete().eq("id", story.id);

  if (deleteError) {
    console.error("Failed to delete story:", deleteError);
    return jsonError("Failed to delete story", 500);
  }

  if (story.image_path) {
    await supabase.storage.from(STORY_BUCKET).remove([story.image_path]);
  }

  return NextResponse.json({ success: true });
}
