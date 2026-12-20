import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { MemberRole } from "@/lib/chat/membership";
import { isCompanion } from "@/lib/companion/shared";
import {
  isUuid,
  mapProfileRow,
  PROFILE_SELECT,
  type Profile,
  type ProfileRow,
} from "@/lib/profiles/profile";

/* ============================================================
 * GROUP CHATS
 * ============================================================ */

/** Including the creator. */
export const MAX_GROUP_MEMBERS = 50;

export const GroupNameSchema = z
  .string()
  .trim()
  .min(1, "Group name is required")
  .max(50, "Group name must be at most 50 characters");

export interface GroupMember {
  user: Profile;
  role: MemberRole;
  joinedAt: string | null;
  /** When this member last read the conversation (for "Seen by"). */
  lastReadAt?: string | null;
}

interface MemberRow {
  user_id: string;
  role: string | null;
  joined_at: string | null;
  last_read_at?: string | null;
}

export type LoadMembersResult =
  | { ok: true; data: GroupMember[] }
  | { ok: false; message: string };

/**
 * Unique user ids from a request body, or null when the value
 * is not an array of uuids. Without the AI: it isn't a person
 * and can't follow a group.
 */
export function parseUserIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every(isUuid)) {
    return null;
  }

  return [...new Set(value)].filter((id) => !isCompanion(id));
}

/**
 * Members of one conversation with their profiles:
 * owner first, then by join time.
 * Legacy members without a profile (non-uuid ids) are skipped.
 */
export async function loadGroupMembers(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<LoadMembersResult> {
  const { data: memberRows, error: membersError } = await supabase
    .from("conversation_members")
    .select("user_id, role, joined_at, last_read_at")
    .eq("conversation_id", conversationId);

  if (membersError) {
    console.error("Failed to load members:", membersError);
    return { ok: false, message: "Failed to load members" };
  }

  const rows = (memberRows as MemberRow[]).filter((row) =>
    isUuid(row.user_id),
  );

  if (rows.length === 0) {
    return { ok: true, data: [] };
  }

  const { data: profileRows, error: profilesError } = await supabase
    .from("profiles")
    .select(PROFILE_SELECT)
    .in(
      "id",
      rows.map((row) => row.user_id),
    );

  if (profilesError) {
    console.error("Failed to load member profiles:", profilesError);
    return { ok: false, message: "Failed to load members" };
  }

  const profilesById = new Map(
    (profileRows as ProfileRow[]).map((row) => [row.id, mapProfileRow(row)]),
  );

  const members = rows
    .flatMap((row): GroupMember[] => {
      const user = profilesById.get(row.user_id);

      return user
        ? [
            {
              user,
              role: row.role === "owner" ? "owner" : "member",
              joinedAt: row.joined_at,
              lastReadAt: row.last_read_at ?? null,
            },
          ]
        : [];
    })
    .sort((a, b) => {
      if (a.role !== b.role) {
        return a.role === "owner" ? -1 : 1;
      }

      return (a.joinedAt ?? "").localeCompare(b.joinedAt ?? "");
    });

  return { ok: true, data: members };
}

/**
 * How many of `userIds` have a profile (i.e. are real users).
 */
export async function countExistingProfiles(
  supabase: SupabaseClient,
  userIds: string[],
): Promise<{ ok: true; count: number } | { ok: false }> {
  if (userIds.length === 0) {
    return { ok: true, count: 0 };
  }

  const { data, error } = await supabase
    .from("profiles")
    .select("id")
    .in("id", userIds);

  if (error) {
    console.error("Failed to check users:", error);
    return { ok: false };
  }

  return { ok: true, count: (data as unknown[]).length };
}
