import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { isUuid } from "@/lib/profiles/profile";

/* ============================================================
 * REPORTS + ADMIN
 *
 * Anyone can report a message, a post or a user. Admins
 * (profiles.is_admin, set by hand in SQL) review reports on
 * /admin and can delete messages and posts or ban accounts.
 * ============================================================ */

export const REPORT_REASONS = [
  { id: "spam", label: "Spam or scam" },
  { id: "harassment", label: "Harassment or bullying" },
  { id: "hate", label: "Hate speech" },
  { id: "violence", label: "Violence or threats" },
  { id: "sexual", label: "Sexual content" },
  { id: "self_harm", label: "Self-harm" },
  { id: "other", label: "Something else" },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]["id"];

export const ReportInputSchema = z
  .object({
    reason: z.enum(REPORT_REASONS.map((item) => item.id) as [ReportReason, ...ReportReason[]]),
    details: z
      .string()
      .transform((value) => value.trim())
      .pipe(z.string().max(1000, "Details are too long"))
      .optional(),
    messageId: z.string().refine(isUuid, "Invalid message").optional(),
    userId: z.string().refine(isUuid, "Invalid user").optional(),
    postId: z.string().refine(isUuid, "Invalid post").optional(),
  })
  .refine(
    (value) => Boolean(value.messageId || value.userId || value.postId),
    "Choose a message, post or user to report",
  )
  .refine((value) => !(value.messageId && value.postId), "Report one thing at a time");

export type ReportInput = z.infer<typeof ReportInputSchema>;

export type ReportStatus = "open" | "resolved" | "dismissed";

export interface AdminReport {
  id: string;
  reason: ReportReason;
  details: string | null;
  status: ReportStatus;
  resolution: string | null;
  createdAt: string;
  resolvedAt: string | null;
  messageId: string | null;
  conversationId: string | null;
  messageSnapshot: string | null;
  /** Current state of the message (null if gone). */
  messageDeleted: boolean | null;
  postId: string | null;
  /** The post is gone (null when the report has no post). */
  postDeleted: boolean | null;
  reporter: { id: string; name: string } | null;
  target: { id: string; name: string; username: string; bannedAt: string | null } | null;
}

/** Ban for ~100 years (Supabase Auth ban_duration). */
export const BAN_DURATION = "876000h";

export type AdminAction = "dismiss" | "resolve" | "delete_message" | "delete_post" | "ban" | "unban";

export const AdminActionSchema = z.object({
  action: z.enum(["dismiss", "resolve", "delete_message", "delete_post", "ban", "unban"]),
  note: z
    .string()
    .transform((value) => value.trim())
    .pipe(z.string().max(500))
    .optional(),
});

/** Is this user an admin? False on any error. */
export async function isAdmin(supabase: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("profiles")
    .select("is_admin")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    console.error("Failed to check admin:", error);
    return false;
  }

  return Boolean(data?.is_admin);
}

/** Admin gate for API routes: the user, or a ready error response status. */
export async function requireAdmin(
  supabase: SupabaseClient,
  user: { id: string } | null,
): Promise<{ ok: true; userId: string } | { ok: false; status: 401 | 403; message: string }> {
  if (!user) {
    return { ok: false, status: 401, message: "Authentication required" };
  }

  if (!(await isAdmin(supabase, user.id))) {
    return { ok: false, status: 403, message: "Admins only" };
  }

  return { ok: true, userId: user.id };
}

export interface ReportRow {
  id: string;
  post_id?: string | null;
  reporter_id: string | null;
  target_user_id: string | null;
  message_id: string | null;
  conversation_id: string | null;
  reason: ReportReason;
  details: string | null;
  message_snapshot: string | null;
  status: ReportStatus;
  resolution: string | null;
  resolved_at: string | null;
  created_at: string;
}

export const REPORT_SELECT =
  "id, reporter_id, target_user_id, message_id, post_id, conversation_id, reason, details, message_snapshot, status, resolution, resolved_at, created_at";

/** Rows → AdminReport with names and the message's current state. */
export async function toAdminReports(supabase: SupabaseClient, rows: ReportRow[]): Promise<AdminReport[]> {
  const userIds = [
    ...new Set(rows.flatMap((row) => [row.reporter_id, row.target_user_id]).filter(isUuid)),
  ];
  const messageIds = [...new Set(rows.map((row) => row.message_id).filter(isUuid))];
  const postIds = [...new Set(rows.map((row) => row.post_id ?? null).filter(isUuid))];

  const [profilesResult, messagesResult, postsResult] = await Promise.all([
    userIds.length > 0
      ? supabase.from("profiles").select("id, username, display_name, banned_at").in("id", userIds)
      : Promise.resolve({ data: [], error: null }),
    messageIds.length > 0
      ? supabase.from("messages").select("id, deleted_at").in("id", messageIds)
      : Promise.resolve({ data: [], error: null }),
    postIds.length > 0
      ? supabase.from("posts").select("id").in("id", postIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const livePosts = new Set(((postsResult.data ?? []) as { id: string }[]).map((row) => row.id));

  const profiles = new Map(
    ((profilesResult.data ?? []) as { id: string; username: string; display_name: string | null; banned_at: string | null }[]).map(
      (row) => [row.id, row],
    ),
  );
  const messages = new Map(
    ((messagesResult.data ?? []) as { id: string; deleted_at: string | null }[]).map((row) => [row.id, row]),
  );

  return rows.map((row) => {
    const reporter = row.reporter_id ? profiles.get(row.reporter_id) : undefined;
    const target = row.target_user_id ? profiles.get(row.target_user_id) : undefined;
    const message = row.message_id ? messages.get(row.message_id) : undefined;

    return {
      id: row.id,
      reason: row.reason,
      details: row.details,
      status: row.status,
      resolution: row.resolution,
      createdAt: row.created_at,
      resolvedAt: row.resolved_at,
      messageId: row.message_id,
      conversationId: row.conversation_id,
      messageSnapshot: row.message_snapshot,
      messageDeleted: row.message_id ? (message ? Boolean(message.deleted_at) : true) : null,
      postId: row.post_id ?? null,
      postDeleted: row.post_id ? !livePosts.has(row.post_id) : null,
      reporter: reporter ? { id: reporter.id, name: reporter.display_name || reporter.username } : null,
      target: target
        ? {
            id: target.id,
            name: target.display_name || target.username,
            username: target.username,
            bannedAt: target.banned_at,
          }
        : null,
    };
  });
}
