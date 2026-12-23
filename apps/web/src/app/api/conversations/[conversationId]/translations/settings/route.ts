import { NextResponse } from "next/server";
import { z } from "zod";

import { requireUser } from "@/lib/auth/requireUser";
import { checkConversationMembership, membershipErrorResponse } from "@/lib/chat/membership";
import { isTranslateLanguage, type AutoTranslate, type TranslateLanguage } from "@/lib/chat/translate-shared";
import { companionReady } from "@/lib/companion/config";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ conversationId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

const NOT_READY = "Auto-translate isn't ready yet. Please try again later.";

/** The migration with the table hasn't been run yet. */
const MISSING_TABLE = new Set(["PGRST205", "42P01"]);
const isMissingTable = (error: { code?: string } | null) => Boolean(error?.code && MISSING_TABLE.has(error.code));

const language = z.string().refine(isTranslateLanguage, "Pick a language to translate into.");
const AutoTranslateSchema = z.object({ from: language.nullish(), to: language });

/**
 * Signed in and in the chat: the user id, or the response to
 * send instead.
 */
async function member(params: RouteContext["params"]) {
  const user = await requireUser();

  if (!user) {
    return { ok: false, response: jsonError("Authentication required", 401) } as const;
  }

  const { conversationId } = await params;
  const supabase = createSupabaseAdminClient();
  const membership = await checkConversationMembership(supabase, conversationId, user.id);

  if (!membership.ok) {
    return { ok: false, response: membershipErrorResponse(membership) } as const;
  }

  return { ok: true, userId: user.id, conversationId, supabase } as const;
}

/**
 * ============================================================
 * GET /api/conversations/[conversationId]/translations/settings
 * ============================================================
 *
 * My auto-translate in this chat: data { from, to }, or null
 * when it is off. Nobody else sees it.
 */
export async function GET(_request: Request, { params }: RouteContext) {
  const me = await member(params);

  if (!me.ok) {
    return me.response;
  }

  const { data, error } = await me.supabase
    .from("chat_translation_settings")
    .select("from_language, to_language")
    .eq("user_id", me.userId)
    .eq("conversation_id", me.conversationId)
    .maybeSingle();

  if (error) {
    if (isMissingTable(error)) {
      return NextResponse.json({ success: true, data: null });
    }

    console.error("Failed to load auto-translate:", error.code ?? "", error.message);
    return jsonError("Failed to load auto-translate", 500);
  }

  const to = data?.to_language;
  const from = data?.from_language;
  const setting: AutoTranslate | null = isTranslateLanguage(to)
    ? { from: isTranslateLanguage(from) && from !== to ? from : null, to }
    : null;

  return NextResponse.json({ success: true, data: setting });
}

/**
 * ============================================================
 * PUT /api/conversations/[conversationId]/translations/settings
 * ============================================================
 *
 * Body: { from?: language | null, to: language }
 *
 * Turn auto-translate on (or change its languages): messages
 * from the others show in `to`, for me only. data { from, to }
 */
export async function PUT(request: Request, { params }: RouteContext) {
  const user = await requireUser();

  if (!user) {
    return jsonError("Authentication required", 401);
  }

  if (!companionReady()) {
    return jsonError("Translation isn't available yet.", 503);
  }

  const parsed = AutoTranslateSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid settings", 400);
  }

  const me = await member(params);

  if (!me.ok) {
    return me.response;
  }

  const to = parsed.data.to as TranslateLanguage;
  const from = parsed.data.from && parsed.data.from !== to ? (parsed.data.from as TranslateLanguage) : null;

  const { error } = await me.supabase.from("chat_translation_settings").upsert(
    {
      user_id: me.userId,
      conversation_id: me.conversationId,
      from_language: from,
      to_language: to,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,conversation_id" },
  );

  if (error) {
    if (isMissingTable(error)) {
      return jsonError(NOT_READY, 503);
    }

    console.error("Failed to save auto-translate:", error.code ?? "", error.message);
    return jsonError("Failed to save auto-translate", 500);
  }

  return NextResponse.json({ success: true, data: { from, to } satisfies AutoTranslate });
}

/**
 * ============================================================
 * DELETE /api/conversations/[conversationId]/translations/settings
 * ============================================================
 *
 * Turn auto-translate off in this chat. data: null
 */
export async function DELETE(_request: Request, { params }: RouteContext) {
  const me = await member(params);

  if (!me.ok) {
    return me.response;
  }

  const { error } = await me.supabase
    .from("chat_translation_settings")
    .delete()
    .eq("user_id", me.userId)
    .eq("conversation_id", me.conversationId);

  if (error && !isMissingTable(error)) {
    console.error("Failed to turn off auto-translate:", error.code ?? "", error.message);
    return jsonError("Failed to turn off auto-translate", 500);
  }

  return NextResponse.json({ success: true, data: null });
}
