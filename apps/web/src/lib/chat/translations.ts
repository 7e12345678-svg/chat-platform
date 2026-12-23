import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { needsTranslation, type TranslateLanguage } from "@/lib/chat/translate-shared";
import { translateText } from "@/lib/translate";

/* ============================================================
 * TRANSLATING MESSAGES, AND KEEPING THE TRANSLATIONS (server)
 *
 * Claude translates a message once per language: the answer is
 * kept in message_translations (migration 20270109000000) with
 * the SHA-256 of the text it was made from, so it only counts
 * while the message still says that. Until the migration is
 * run nothing is kept and every request asks Claude again.
 *
 * The routes check first that the messages are in a chat the
 * person is in. What people write never goes into the logs.
 * ============================================================ */

/** Columns that tell text people wrote from previews of other messages. */
export const TRANSLATABLE_SELECT = "id, content, deleted_at, sticker, gif_url, has_poll, call_info, location";

export interface TranslatableRow {
  id: string;
  content: string | null;
  deleted_at: string | null;
  sticker?: string | null;
  gif_url?: string | null;
  has_poll?: boolean | null;
  call_info?: unknown;
  location?: unknown;
}

export type MessageTranslationResult =
  | { kind: "text"; text: string }
  /** Claude won't translate this message. */
  | { kind: "declined" }
  | { kind: "failed" };

/** Claude requests running at once for one person. */
const CONCURRENCY = 5;

const MISSING_TABLE = new Set(["PGRST205", "42P01"]);

const isMissingTable = (error: { code?: string } | null) => Boolean(error?.code && MISSING_TABLE.has(error.code));

/**
 * The text to translate, or null: deleted, empty, or a sticker,
 * GIF, poll, call or place, whose content is only a preview.
 */
export function translatableText(row: TranslatableRow | null): string | null {
  if (!row || row.deleted_at) return null;
  if (row.sticker || row.gif_url || row.has_poll || row.call_info || row.location) return null;

  const text = typeof row.content === "string" ? row.content.trim() : "";
  return text || null;
}

export function sourceHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Run `work` on every item, at most `limit` at a time. */
async function eachAtMost<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;

  const worker = async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await work(item);
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** Kept translations into `to` that were made from these very texts. */
async function readKept(
  supabase: SupabaseClient,
  messages: { id: string; text: string }[],
  to: TranslateLanguage,
): Promise<Map<string, string>> {
  const kept = new Map<string, string>();

  if (messages.length === 0) return kept;

  const { data, error } = await supabase
    .from("message_translations")
    .select("message_id, source_hash, content")
    .eq("language", to)
    .in(
      "message_id",
      messages.map((message) => message.id),
    );

  if (error) {
    if (!isMissingTable(error)) {
      console.error("Failed to load kept translations:", error.code ?? "", error.message);
    }

    return kept;
  }

  const hashes = new Map(messages.map((message) => [message.id, sourceHash(message.text)]));

  for (const row of (data ?? []) as { message_id: string; source_hash: string; content: string }[]) {
    if (hashes.get(row.message_id) === row.source_hash && row.content) {
      kept.set(row.message_id, row.content);
    }
  }

  return kept;
}

/**
 * Translate these messages into `to`, kept ones first.
 *
 * `allowClaude` is asked once, only when some message needs
 * Claude (the routes check their rate limit there). When it says
 * no, those messages are left out and `limited` is true.
 * Messages with nothing to translate come back as they are.
 */
export async function translateMessages(
  supabase: SupabaseClient,
  messages: { id: string; text: string }[],
  to: TranslateLanguage,
  { from = null, allowClaude }: { from?: TranslateLanguage | null; allowClaude: () => Promise<boolean> },
): Promise<{ results: Map<string, MessageTranslationResult>; limited: boolean }> {
  const results = new Map<string, MessageTranslationResult>();
  const worded = messages.filter((message) => needsTranslation(message.text, to));

  for (const message of messages) {
    if (!worded.includes(message)) results.set(message.id, { kind: "text", text: message.text });
  }

  const kept = await readKept(supabase, worded, to);
  const missing = worded.filter((message) => !kept.has(message.id));

  for (const [id, text] of kept) results.set(id, { kind: "text", text });

  if (missing.length === 0) return { results, limited: false };
  if (!(await allowClaude())) return { results, limited: true };

  const fresh: { message_id: string; language: TranslateLanguage; source_hash: string; content: string; created_at: string }[] = [];

  await eachAtMost(missing, CONCURRENCY, async (message) => {
    const translation = await translateText(message.text, to, from);

    if (translation.kind !== "text") {
      results.set(message.id, translation);
      return;
    }

    results.set(message.id, { kind: "text", text: translation.text });
    fresh.push({
      message_id: message.id,
      language: to,
      source_hash: sourceHash(message.text),
      content: translation.text,
      created_at: new Date().toISOString(),
    });
  });

  if (fresh.length > 0) {
    // In message order, so the same batch always writes the same way.
    fresh.sort((a, b) => missing.findIndex((m) => m.id === a.message_id) - missing.findIndex((m) => m.id === b.message_id));

    const { error } = await supabase.from("message_translations").upsert(fresh, { onConflict: "message_id,language" });

    if (error && !isMissingTable(error)) {
      console.error("Failed to keep translations:", error.code ?? "", error.message);
    }
  }

  return { results, limited: false };
}
