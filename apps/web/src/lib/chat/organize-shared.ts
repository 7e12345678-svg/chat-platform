/* ============================================================
 * CHAT ORGANIZATION: the part the browser uses too
 *
 * No zod or database code here. The server side is organize.ts.
 * ============================================================ */

export interface ChatSettings {
  /** ISO time the mute ends; null = not muted. */
  mutedUntil: string | null;
  archivedAt: string | null;
  pinnedAt: string | null;
  folderId: string | null;
}

export interface ChatFolder {
  id: string;
  name: string;
  position: number;
}

export const EMPTY_SETTINGS: ChatSettings = {
  mutedUntil: null,
  archivedAt: null,
  pinnedAt: null,
  folderId: null,
};

export function isMuted(settings: ChatSettings | null | undefined, now: number = Date.now()): boolean {
  if (!settings?.mutedUntil) {
    return false;
  }

  return new Date(settings.mutedUntil).getTime() > now;
}

/**
 * PATCH body. muteMinutes: null = unmute, -1 = forever,
 * otherwise 1 minute … 1 year.
 */
export interface SettingsPatch {
  muteMinutes?: number | null;
  archived?: boolean;
  pinned?: boolean;
  folderId?: string | null;
}
