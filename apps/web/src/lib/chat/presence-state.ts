type PresenceState = Record<string, unknown[]>;

/**
 * User ids with at least one open tab, from a presence state
 * keyed by user id.
 */
export function getOnlineUserIds(state: PresenceState): string[] {
  return Object.entries(state)
    .filter(([, entries]) => Array.isArray(entries) && entries.length > 0)
    .map(([userId]) => userId);
}
