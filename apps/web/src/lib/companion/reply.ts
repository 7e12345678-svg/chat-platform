import type { SupabaseClient } from "@supabase/supabase-js";

import { companionModel } from "@/lib/companion/config";
import { aboutNow, SYSTEM_PROMPT, toTurns, type HistoryRow, type Turn } from "@/lib/companion/prompt";
import { COMPANION_ID } from "@/lib/companion/shared";
import { DECLINED, HELP, languageOf, needsHelp, UNAVAILABLE } from "@/lib/companion/texts";
import { notifyNewMessage, previewForPush } from "@/lib/push";

/* ============================================================
 * «មិត្ត AI»: THE ANSWER (server only)
 *
 * Runs after the person's message was saved and answered for.
 * People often send a few short messages in a row: it waits a
 * moment, and only the newest message gets an answer, to all of
 * them. What people write never goes into the logs.
 * ============================================================ */

/** For the rest of "hi" · "are you there?" · "I have a question". */
const WAIT_MS = 1500;
const MAX_HISTORY = 40;
const MAX_MESSAGE_LENGTH = 4000;
/** Thinking counts too, and Khmer needs several tokens per word. */
const MAX_TOKENS = 3000;
const CLAUDE_TIMEOUT_MS = 40_000;
/** Help numbers given this recently aren't added again. */
const RECENT_MESSAGES = 6;

interface ReplyTo {
  conversationId: string;
  userId: string;
  /** The message to answer. */
  messageId: string;
  /** Don't ask Claude, only give the help numbers. */
  helpOnly: boolean;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The latest messages that weren't taken back, oldest first. */
async function loadHistory(supabase: SupabaseClient, conversationId: string): Promise<HistoryRow[]> {
  const { data, error } = await supabase
    .from("messages")
    .select("id, sender_id, content, reply_to_id")
    .eq("conversation_id", conversationId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(MAX_HISTORY);

  if (error) {
    throw new Error(`Could not load the chat with the AI: ${error.message}`);
  }

  return ((data ?? []) as HistoryRow[]).reverse();
}

/** "Typing…" in the open chat (see subscribeToTyping). */
async function showTyping(supabase: SupabaseClient, conversationId: string, isTyping: boolean): Promise<void> {
  const channel = supabase.channel(`typing:${conversationId}`);

  try {
    await channel.httpSend("typing", { userId: COMPANION_ID, isTyping });
  } catch (error) {
    // Only a nicety: the answer matters more.
    console.warn("Could not show that the AI is typing:", error instanceof Error ? error.message : "unknown");
  } finally {
    await supabase.removeChannel(channel);
  }
}

async function markRead(supabase: SupabaseClient, conversationId: string, userId: string): Promise<void> {
  const { error } = await supabase
    .from("messages")
    .update({ status: "read", updated_at: new Date().toISOString() })
    .eq("conversation_id", conversationId)
    .eq("sender_id", userId)
    .in("status", ["sent", "delivered"]);

  if (error) {
    console.error("Could not mark messages to the AI as read:", error);
  }
}

async function loadName(supabase: SupabaseClient, userId: string): Promise<string> {
  const { data } = await supabase.from("profiles").select("display_name").eq("id", userId).maybeSingle();

  return (data?.display_name as string | undefined) ?? "";
}

type Answer = { kind: "text"; text: string } | { kind: "declined" } | { kind: "failed" };

async function askClaude(turns: Turn[], displayName: string): Promise<Answer> {
  // Loaded here, so ordinary chats never pay for it.
  const { default: Anthropic } = await import("@anthropic-ai/sdk");

  try {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: CLAUDE_TIMEOUT_MS, maxRetries: 1 });

    const message = await client.messages.create({
      model: companionModel(),
      max_tokens: MAX_TOKENS,
      // Enough for a chat, and the quickest.
      output_config: { effort: "low" },
      system: [
        { type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
        { type: "text", text: aboutNow(displayName) },
      ],
      messages: turns,
    });

    if (message.stop_reason === "refusal") {
      return { kind: "declined" };
    }

    const text = message.content
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("")
      .trim();

    if (!text) {
      console.error(`Claude gave no words (${message.stop_reason})`);
      return { kind: "failed" };
    }

    return { kind: "text", text };
  } catch (error) {
    // Not the message: it can repeat what the person wrote.
    if (error instanceof Anthropic.APIError) {
      console.error(`Claude can't answer: ${error.status ?? "no connection"} ${error.type ?? ""} ${error.requestID ?? ""}`.trim());
    } else {
      console.error(`Claude can't answer: ${error instanceof Error ? error.name : "unknown error"}`);
    }

    return { kind: "failed" };
  }
}

/** What to send: Claude's words, or ours when there are none, with the help numbers when they are needed. */
function compose(answer: Answer, rows: HistoryRow[], userId: string): string {
  const written = rows.filter((row) => row.sender_id === userId).map((row) => row.content ?? "");
  const language = languageOf(written.at(-1) ?? "", languageOf(written.join(" ")));

  const lastAnswer = rows.findLastIndex((row) => row.sender_id === COMPANION_ID);
  const inDanger = rows.slice(lastAnswer + 1).some((row) => needsHelp(row.content ?? ""));

  if (answer.kind !== "text") {
    return inDanger ? HELP[language] : (answer.kind === "declined" ? DECLINED : UNAVAILABLE)[language];
  }

  const hasNumbers = (text: string | null) => text?.includes("1280") ?? false;
  const given = hasNumbers(answer.text) || rows.slice(-RECENT_MESSAGES).some((row) => row.sender_id === COMPANION_ID && hasNumbers(row.content));

  if (!inDanger || given) {
    return answer.text.slice(0, MAX_MESSAGE_LENGTH);
  }

  const help = `\n\n${HELP[language]}`;
  return answer.text.slice(0, MAX_MESSAGE_LENGTH - help.length) + help;
}

async function say(supabase: SupabaseClient, conversationId: string, text: string): Promise<void> {
  const { error } = await supabase
    .from("messages")
    .insert({ conversation_id: conversationId, sender_id: COMPANION_ID, content: text, status: "sent" });

  if (error) {
    console.error("Could not save the AI's answer:", error.message);
    return;
  }

  await notifyNewMessage(supabase, { conversationId, senderId: COMPANION_ID, preview: previewForPush({ content: text }) });
}

export async function replyAsCompanion(
  supabase: SupabaseClient,
  { conversationId, userId, messageId, helpOnly }: ReplyTo,
  waitMs: number = WAIT_MS,
): Promise<void> {
  const isNewest = (rows: HistoryRow[]) => rows.findLast((row) => row.sender_id === userId)?.id === messageId;

  if (helpOnly) {
    const rows = await loadHistory(supabase, conversationId);
    await markRead(supabase, conversationId, userId);
    await say(supabase, conversationId, compose({ kind: "failed" }, rows, userId));
    return;
  }

  await wait(waitMs);
  const rows = await loadHistory(supabase, conversationId);

  if (!isNewest(rows)) {
    return;
  }

  let overtaken = false;

  try {
    const [displayName] = await Promise.all([
      loadName(supabase, userId),
      markRead(supabase, conversationId, userId),
      showTyping(supabase, conversationId, true),
    ]);

    const answer = await askClaude(toTurns(rows, userId), displayName);

    // Another message came meanwhile: its answer will cover this one.
    overtaken = !isNewest(await loadHistory(supabase, conversationId));

    if (!overtaken) {
      await say(supabase, conversationId, compose(answer, rows, userId));
    }
  } finally {
    if (!overtaken) {
      await showTyping(supabase, conversationId, false);
    }
  }
}
