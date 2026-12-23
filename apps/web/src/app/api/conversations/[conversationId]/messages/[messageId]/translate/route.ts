import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { checkConversationMembership, membershipErrorResponse } from "@/lib/chat/membership";
import { companionReady } from "@/lib/companion/config";
import { sharedRateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { translateText } from "@/lib/translate";

interface RouteContext {
  params: Promise<{
    conversationId: string;
    messageId: string;
  }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/conversations/[conversationId]/messages/[messageId]/translate
 * ============================================================
 *
 * Translate a message I can see: Khmer → English, anything else
 * → Khmer. data { text, to: "km" | "en" }. Nothing is saved:
 * the translation is only for me.
 */
export async function POST(_request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  if (!companionReady()) {
    return jsonError("Translation isn't available yet.", 503);
  }

  // Shared by all servers: every translation costs money.
  const limited = await sharedRateLimitResponse("translate", user.id);

  if (limited) {
    return limited;
  }

  const { conversationId, messageId } = await params;
  const supabase = createSupabaseAdminClient();

  const membership = await checkConversationMembership(supabase, conversationId, user.id);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const { data: message, error } = await supabase
    .from("messages")
    .select("id, content, deleted_at")
    .eq("id", messageId)
    .eq("conversation_id", conversationId)
    .maybeSingle();

  if (error) {
    console.error("Failed to load the message to translate:", error.message);
    return jsonError("Failed to load message", 500);
  }

  const text = typeof message?.content === "string" ? message.content.trim() : "";

  if (!message || message.deleted_at || !text) {
    return jsonError("Message not found", 404);
  }

  const translation = await translateText(text);

  if (translation.kind === "declined") {
    return jsonError("This message can't be translated.", 422);
  }

  if (translation.kind === "failed") {
    return jsonError("Could not translate the message. Please try again.", 502);
  }

  return NextResponse.json({ success: true, data: { text: translation.text, to: translation.to } });
}
