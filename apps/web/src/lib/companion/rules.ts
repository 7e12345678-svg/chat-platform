import type { SupabaseClient } from "@supabase/supabase-js";

import { companionReady, dailyMessages } from "@/lib/companion/config";
import { needsHelp } from "@/lib/companion/texts";

/* ============================================================
 * «មិត្ត AI»: WHAT CAN BE SENT TO IT (server only)
 * ============================================================ */

/** It reads words (a sticker is one). It can't look, listen or open things. */
const UNREADABLE = ["imagePath", "file", "gifUrl", "location", "forwardFromId"];

const DAY_MS = 24 * 60 * 60_000;
const PHNOM_PENH_OFFSET_MS = 7 * 60 * 60_000;

/** Last midnight in Phnom Penh (UTC+7, no summer time). */
export function startOfToday(now: number = Date.now()): Date {
  return new Date(Math.floor((now + PHNOM_PENH_OFFSET_MS) / DAY_MS) * DAY_MS - PHNOM_PENH_OFFSET_MS);
}

async function reachedDailyLimit(supabase: SupabaseClient, conversationId: string, userId: string): Promise<boolean> {
  const { count, error } = await supabase
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversationId)
    .eq("sender_id", userId)
    .gte("created_at", startOfToday().toISOString());

  if (error) {
    console.error("Could not count today's messages to the AI:", error);
  }

  return (count ?? 0) >= dailyMessages();
}

export type CompanionMessageCheck =
  /** helpOnly: don't ask Claude, only give the help numbers. */
  | { ok: true; helpOnly: boolean }
  | { ok: false; status: number; message: string };

/** May this (the body of POST …/messages) be sent to the AI? */
export async function checkCompanionMessage(
  supabase: SupabaseClient,
  conversationId: string,
  userId: string,
  body: Record<string, unknown> | null,
): Promise<CompanionMessageCheck> {
  if (UNREADABLE.some((field) => body?.[field])) {
    return { ok: false, status: 400, message: "The AI can only read text and stickers." };
  }

  // Someone in danger gets the help numbers, whatever else is wrong.
  const inDanger = typeof body?.text === "string" && needsHelp(body.text);

  if (!companionReady()) {
    return inDanger ? { ok: true, helpOnly: true } : { ok: false, status: 503, message: "The AI can't answer right now. Please try again later." };
  }

  if (await reachedDailyLimit(supabase, conversationId, userId)) {
    return inDanger
      ? { ok: true, helpOnly: true }
      : { ok: false, status: 429, message: "You reached today's limit for the AI. You can write again after midnight." };
  }

  return { ok: true, helpOnly: false };
}
