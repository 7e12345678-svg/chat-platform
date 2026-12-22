import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import { loadConversationSummaries } from "@/lib/chat/conversations";
import { companionReady } from "@/lib/companion/config";
import { startCompanionChat } from "@/lib/companion/start";
import { checkSharedRateLimit } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

/**
 * ============================================================
 * POST /api/companion
 * ============================================================
 *
 * Body { adult: true, language: "km" | "en" }
 *
 * Open my chat with the AI («មិត្ត AI»), after its introduction:
 * `adult` is the person saying they are 18 or older. `language`
 * is for the greeting. data is the chat, like
 * POST /api/conversations.
 */
export async function POST(request: Request) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  if (!companionReady()) {
    return jsonError("The AI can't answer yet. Coming soon.", 503);
  }

  const body = await request.json().catch(() => null);

  if (body?.adult !== true) {
    return jsonError("The AI is only for people who are 18 or older.", 400);
  }

  // Deleting a chat also deletes the count of today's messages.
  // Shared by all servers: every AI chat costs money.
  if (await checkSharedRateLimit("companionStart", user.id)) {
    return jsonError("You opened this chat too many times today. Please try again tomorrow.", 429);
  }

  const supabase = createSupabaseAdminClient();
  const conversationId = await startCompanionChat(supabase, user.id, body.language === "km" ? "km" : "en");

  if (!conversationId) {
    return jsonError("Could not start the conversation", 500);
  }

  const result = await loadConversationSummaries(supabase, user.id, [conversationId]);

  if (!result.ok || result.data.length === 0) {
    return jsonError("Could not start the conversation", 500);
  }

  return NextResponse.json({ success: true, data: result.data[0] }, { status: 201 });
}
