/* ============================================================
 * SCHEDULED MESSAGES (browser and server)
 *
 * A text message the sender writes now and the server sends
 * later. Until then only the sender sees it.
 * ============================================================ */

export interface ApiScheduledMessage {
  id: string;
  text: string;
  /** ISO time it will be sent. */
  sendAt: string;
  createdAt: string;
}

export const MAX_SCHEDULED_TEXT = 4000;
/** Waiting messages one person may have in one chat. */
export const MAX_SCHEDULED_PER_CHAT = 100;
/** The picker asks for at least a minute from now. */
export const MIN_SCHEDULE_AHEAD_MS = 60 * 1000;
export const MAX_SCHEDULE_AHEAD_MS = 60 * 24 * 60 * 60 * 1000;

/** A phone clock may be off a little: the server gives this much room. */
const CLOCK_SLACK_MS = 24 * 60 * 60 * 1000;

/**
 * Why this time can't be used, or null. The server (`lenient`)
 * only asks for a time in the future and gives a day of room at
 * the far end, so a phone clock that is a little off doesn't
 * refuse a time its own picker allowed.
 */
export function scheduleTimeProblem(iso: unknown, now = Date.now(), lenient = false): string | null {
  const time = typeof iso === "string" ? Date.parse(iso) : Number.NaN;

  if (Number.isNaN(time)) return "Pick a time to send it";
  if (time < now + (lenient ? 0 : MIN_SCHEDULE_AHEAD_MS)) return "Pick a time at least 1 minute from now";
  if (time > now + MAX_SCHEDULE_AHEAD_MS + (lenient ? CLOCK_SLACK_MS : 0)) return "You can schedule up to 60 days ahead";
  return null;
}

export interface QuickTime {
  /** English text for t(). */
  label: string;
  at: Date;
}

/**
 * The usual choices: in an hour, this evening (while it's still
 * at least an hour away) and tomorrow morning.
 */
export function quickScheduleTimes(now: Date): QuickTime[] {
  const inAnHour = new Date(now.getTime() + 60 * 60 * 1000);
  inAnHour.setSeconds(0, 0);

  const evening = new Date(now);
  evening.setHours(20, 0, 0, 0);

  const tomorrowMorning = new Date(now);
  tomorrowMorning.setDate(now.getDate() + 1);
  tomorrowMorning.setHours(9, 0, 0, 0);

  return [
    { label: "In 1 hour", at: inAnHour },
    ...(evening.getTime() - now.getTime() >= 60 * 60 * 1000 ? [{ label: "Tonight at 8 PM", at: evening }] : []),
    { label: "Tomorrow at 9 AM", at: tomorrowMorning },
  ];
}

/** Rows come back in this order: the next one to go first. */
export function sortScheduled(items: ApiScheduledMessage[]): ApiScheduledMessage[] {
  return [...items].sort((a, b) => Date.parse(a.sendAt) - Date.parse(b.sendAt) || a.id.localeCompare(b.id));
}
