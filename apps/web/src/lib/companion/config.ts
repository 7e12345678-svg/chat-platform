/* ============================================================
 * «មិត្ត AI»: SETTINGS (server only)
 *
 *   ANTHROPIC_API_KEY         without it the AI is off: no
 *                             accounts, no requests, no cost
 *   COMPANION_MODEL           which Claude answers
 *   COMPANION_DAILY_MESSAGES  per person and day
 *
 * The monthly ceiling is a spend limit in the Claude Console.
 * ============================================================ */

const DEFAULT_MODEL = "claude-haiku-5-5";
const DEFAULT_DAILY_MESSAGES = 50;

/** Can the AI answer? */
export function companionReady(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

export function companionModel(): string {
  return process.env.COMPANION_MODEL?.trim() || DEFAULT_MODEL;
}

export function dailyMessages(): number {
  const limit = Number(process.env.COMPANION_DAILY_MESSAGES);

  return Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_DAILY_MESSAGES;
}
