import { NextResponse } from "next/server";
import { z } from "zod";

import { requireUser } from "@/lib/auth/requireUser";
import { ensureDirectConversation } from "@/lib/chat/direct";
import { MESSAGE_SELECT, toApiMessages, type MessageRow } from "@/lib/chat/message-api";
import { STORY_REACTIONS, type StoryRef } from "@/lib/chat/story-ref";
import { isUuid } from "@/lib/profiles/profile";
import { notifyNewMessage, schedulePush } from "@/lib/push";
import { rateLimitResponse } from "@/lib/rate-limit";
import { canViewStories, STORY_SELECT, type StoryRow } from "@/lib/stories";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ storyId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

const ReplySchema = z.union([
  z.object({ text: z.string().trim().min(1, "Write a reply").max(2000, "Reply is too long") }).strict(),
  z
    .object({
      emoji: z.enum(STORY_REACTIONS as unknown as [string, ...string[]], { message: "Unknown reaction" }),
    })
    .strict(),
]);

/**
 * ============================================================
 * POST /api/stories/[storyId]/reply
 * ============================================================
 *
 * Body { text } → reply, or { emoji } → quick reaction.
 *
 * Sent as a direct message to the story's owner (the chat is
 * created if needed) with a small copy of the story. A reaction
 * is also saved so the owner sees it in the viewers list.
 * 201, data: { conversationId, message }
 */
export async function POST(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  const limited = rateLimitResponse("sendMessage", user.id);

  if (limited) {
    return limited;
  }

  const { storyId } = await params;
  const parsed = ReplySchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid reply", 400);
  }

  if (!isUuid(storyId)) {
    return jsonError("Story not found", 404);
  }

  const supabase = createSupabaseAdminClient();

  const { data: storyData, error: storyError } = await supabase
    .from("stories")
    .select(STORY_SELECT)
    .eq("id", storyId)
    .maybeSingle();

  if (storyError) {
    console.error("Failed to load story:", storyError);
    return jsonError("Could not send the reply", 500);
  }

  const story = storyData as StoryRow | null;

  if (
    !story ||
    Date.parse(story.expires_at) <= Date.now() ||
    !(await canViewStories(supabase, user.id, story.user_id))
  ) {
    return jsonError("Story not found", 404);
  }

  if (story.user_id === user.id) {
    return jsonError("You can't reply to your own story", 400);
  }

  const { data: owner } = await supabase
    .from("profiles")
    .select("display_name")
    .eq("id", story.user_id)
    .maybeSingle();

  const conversationId = await ensureDirectConversation(
    supabase,
    user.id,
    story.user_id,
    owner?.display_name ?? "Conversation",
  );

  if (!conversationId) {
    return jsonError("Could not send the reply", 500);
  }

  const emoji = "emoji" in parsed.data ? parsed.data.emoji : null;
  const text = "text" in parsed.data ? parsed.data.text : null;

  if (emoji) {
    const [{ error: reactionError }] = await Promise.all([
      supabase
        .from("story_reactions")
        .upsert(
          { story_id: story.id, user_id: user.id, emoji, created_at: new Date().toISOString() },
          { onConflict: "story_id,user_id" },
        ),
      // Reacting means it was seen.
      supabase
        .from("story_views")
        .upsert(
          { story_id: story.id, viewer_id: user.id },
          { onConflict: "story_id,viewer_id", ignoreDuplicates: true },
        ),
    ]);

    if (reactionError) {
      console.error("Failed to save story reaction:", reactionError);
      return jsonError("Could not send the reaction", 500);
    }
  }

  const storyRef: StoryRef = {
    storyId: story.id,
    ownerId: story.user_id,
    kind: story.kind,
    text: story.text,
    background: story.background ?? "indigo",
    imagePath: story.image_path,
    ...(emoji ? { reaction: emoji } : {}),
  };

  const { data: message, error: messageError } = await supabase
    .from("messages")
    .insert({
      conversation_id: conversationId,
      sender_id: user.id,
      content: text ?? emoji,
      story_ref: storyRef,
      status: "sent",
    })
    .select(MESSAGE_SELECT)
    .single();

  if (messageError || !message) {
    console.error("Failed to save story reply:", messageError);
    return jsonError("Could not send the reply", 500);
  }

  schedulePush(() =>
    notifyNewMessage(supabase, {
      conversationId,
      senderId: user.id,
      preview: emoji ? `Reacted ${emoji} to your story` : `Replied to your story: ${text}`,
    }),
  );

  const [apiMessage] = await toApiMessages(supabase, [message as MessageRow], user.id);

  return NextResponse.json({ success: true, data: { conversationId, message: apiMessage } }, { status: 201 });
}
