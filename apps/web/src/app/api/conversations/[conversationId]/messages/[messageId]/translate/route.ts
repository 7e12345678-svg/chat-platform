import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { checkConversationMembership, membershipErrorResponse } from "@/lib/chat/membership";
import { isTranslateLanguage } from "@/lib/chat/translate-shared";
import { TRANSLATABLE_SELECT, translatableText, translateMessages, type TranslatableRow } from "@/lib/chat/translations";
import { companionReady } from "@/lib/companion/config";
import { sharedRateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { translateTarget } from "@/lib/translate";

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
 * Body (optional): { to: "km" | "en" | "fr" | "es" | "pt-BR" }
 *
 * Translate a message I can see into `to`; without it, Khmer →
 * English and anything else → Khmer. data { text, to }. The
 * translation is only shown to me; it is kept, so asking again
 * (or someone else asking for the same language) is free.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  if (!companionReady()) {
    return jsonError("Translation isn't available yet.", 503);
  }

  const body = (await request.json().catch(() => null)) as { to?: unknown } | null;
  const picked = body?.to;

  if (picked !== undefined && !isTranslateLanguage(picked)) {
    return jsonError("Pick a language to translate into.", 400);
  }

  const { conversationId, messageId } = await params;
  const supabase = createSupabaseAdminClient();

  const membership = await checkConversationMembership(supabase, conversationId, user.id);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const { data: message, error } = await supabase
    .from("messages")
    .select(TRANSLATABLE_SELECT)
    .eq("id", messageId)
    .eq("conversation_id", conversationId)
    .maybeSingle();

  if (error) {
    console.error("Failed to load the message to translate:", error.message);
    return jsonError("Failed to load message", 500);
  }

  const text = translatableText(message as TranslatableRow | null);

  if (!text) {
    return jsonError("Message not found", 404);
  }

  const to = picked ?? translateTarget(text);
  let limited: Response | null = null;

  const { results } = await translateMessages(supabase, [{ id: messageId, text }], to, {
    // Shared by all servers: every Claude translation costs money.
    allowClaude: async () => {
      limited = await sharedRateLimitResponse("translate", user.id);
      return !limited;
    },
  });

  if (limited) {
    return limited;
  }

  const translation = results.get(messageId);

  if (translation?.kind === "declined") {
    return jsonError("This message can't be translated.", 422);
  }

  if (translation?.kind !== "text") {
    return jsonError("Could not translate the message. Please try again.", 502);
  }

  return NextResponse.json({ success: true, data: { text: translation.text, to } });
}
