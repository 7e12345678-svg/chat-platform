/* ============================================================
 * REACTIONS TO CHAT MESSAGES
 * ============================================================ */

/** One emoji under a message. */
export interface ReactionSummary {
  emoji: string;
  count: number;
  /** I am one of them. */
  reacted: boolean;
}

interface ReactionRow {
  message_id: string;
  emoji: string;
  user_id: string;
}

/** Rows (oldest first) → what is shown under each message. The emoji used first stays in front. */
export function summarizeReactions(
  rows: ReactionRow[],
  userId: string,
): Record<string, ReactionSummary[]> {
  const byMessage: Record<string, ReactionSummary[]> = {};

  for (const row of rows) {
    const reactions = (byMessage[row.message_id] ??= []);
    const isMine = row.user_id === userId;
    const existing = reactions.find((reaction) => reaction.emoji === row.emoji);

    if (existing) {
      existing.count += 1;
      existing.reacted ||= isMine;
    } else {
      reactions.push({ emoji: row.emoji, count: 1, reacted: isMine });
    }
  }

  return byMessage;
}

/** I tapped an emoji: to react with it, or to take it back. */
export interface MyReaction {
  messageId: string;
  emoji: string;
  reacted: boolean;
}

/**
 * The reactions the server told about, with my own taps on top: what is
 * shown before it has answered. Taps it already knows change nothing.
 */
export function withMyReactions(
  saved: Record<string, ReactionSummary[]>,
  taps: MyReaction[],
): Record<string, ReactionSummary[]> {
  return taps.reduce((current, { messageId, emoji, reacted }) => {
    const reactions = current[messageId] ?? [];
    const existing = reactions.find((reaction) => reaction.emoji === emoji);

    if ((existing?.reacted ?? false) === reacted) {
      return current;
    }

    const changed = existing
      ? reactions.map((reaction) =>
          reaction === existing
            ? { emoji, count: reaction.count + (reacted ? 1 : -1), reacted }
            : reaction,
        )
      : [...reactions, { emoji, count: 1, reacted }];

    return { ...current, [messageId]: changed.filter((reaction) => reaction.count > 0) };
  }, saved);
}
