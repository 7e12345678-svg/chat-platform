import { NextResponse } from "next/server";
import { z } from "zod";

import { requireUser } from "@/lib/auth/requireUser";
import { checkConversationMembership, membershipErrorResponse } from "@/lib/chat/membership";
import { isTranslateLanguage, MAX_TRANSLATE_BATCH, type TranslateLanguage } from "@/lib/chat/translate-shared";
import { TRANSLATABLE_SELECT, translatableText, translateMessages, type TranslatableRow } from "@/lib/chat/translations";
import { companionReady } from "@/lib/companion/config";
import { isUuid } from "@/lib/profiles/profile";
import { sharedRateLimitResponse } from "@/lib/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

// Up to 20 Claude translations, 5 at a time: usually a few seconds.
export const maxDuration = 60;

interface RouteContext {
  params: Promise<{ conversationId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

const language = z.string().refine(isTranslateLanguage, "Pick a language to translate into.");

const TranslationsSchema = z.object({
  messageIds: z.array(z.string().refine(isUuid, "Invalid message")).min(1).max(MAX_TRANSLATE_BATCH),
  to: language,
  from: language.nullish(),
});

/**
 * ============================================================
 * POST /api/conversations/[conversationId]/translations
 * ============================================================
 *
 * Body: { messageIds: uuid[] (1–20), to, from?: language | null }
 *
 * Auto-translate: messages of this chat in `to` (`from` is a
 * hint about what they're written in). Only for me; kept
 * translations come back without asking Claude again.
 *
 * data { translations: { messageId, text }[], limited }
 * Messages that can't be translated (deleted, a sticker or poll,
 * refused, failed) are left out. limited: I translated too much
 * lately, so only kept translations came back.
 */
export async function POST(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  if (!companionReady()) {
    return jsonError("Translation isn't available yet.", 503);
  }

  const parsed = TranslationsSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid request", 400);
  }

  const { conversationId } = await params;
  const to = parsed.data.to as TranslateLanguage;
  const from = parsed.data.from && parsed.data.from !== to ? (parsed.data.from as TranslateLanguage) : null;
  const supabase = createSupabaseAdminClient();

  const membership = await checkConversationMembership(supabase, conversationId, user.id);

  if (!membership.ok) {
    return membershipErrorResponse(membership);
  }

  const { data, error } = await supabase
    .from("messages")
    .select(TRANSLATABLE_SELECT)
    .eq("conversation_id", conversationId)
    .in("id", parsed.data.messageIds);

  if (error) {
    console.error("Failed to load the messages to translate:", error.message);
    return jsonError("Failed to load messages", 500);
  }

  // In the order asked for.
  const rows = new Map(((data ?? []) as TranslatableRow[]).map((row) => [row.id, row]));
  const messages = parsed.data.messageIds.flatMap((id) => {
    const text = translatableText(rows.get(id) ?? null);
    return text ? [{ id, text }] : [];
  });

  const { results, limited } = await translateMessages(supabase, messages, to, {
    from,
    // Shared by all servers: every Claude translation costs money.
    allowClaude: async () => !(await sharedRateLimitResponse("autoTranslate", user.id)),
  });

  const translations = messages.flatMap(({ id }) => {
    const result = results.get(id);
    return result?.kind === "text" ? [{ messageId: id, text: result.text }] : [];
  });

  return NextResponse.json({ success: true, data: { translations, limited } });
}
