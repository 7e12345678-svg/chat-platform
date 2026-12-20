import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth/requireUser";
import {
  AdminActionSchema,
  BAN_DURATION,
  REPORT_SELECT,
  requireAdmin,
  toAdminReports,
} from "@/lib/moderation";
import { FILE_BUCKET, IMAGE_BUCKET } from "@/lib/chat/message-api";
import { mediaPaths, removePostFiles, type PostMedia } from "@/lib/posts";
import { isUuid } from "@/lib/profiles/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

interface RouteContext {
  params: Promise<{ reportId: string }>;
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

type Supabase = ReturnType<typeof createSupabaseAdminClient>;

/** Delete a message for everyone (like its sender would). */
async function deleteMessage(supabase: Supabase, messageId: string): Promise<boolean> {
  const { data: row, error } = await supabase
    .from("messages")
    .select("id, image_url, file_path, deleted_at")
    .eq("id", messageId)
    .maybeSingle();

  if (error) {
    console.error("Failed to load reported message:", error);
    return false;
  }

  if (!row || row.deleted_at) {
    return true;
  }

  const now = new Date().toISOString();
  const { error: updateError } = await supabase
    .from("messages")
    .update({
      deleted_at: now,
      content: null,
      image_url: null,
      file_path: null,
      file_name: null,
      file_size: null,
      file_type: null,
      sticker: null,
      gif_url: null,
      location: null,
      story_ref: null,
      updated_at: now,
    })
    .eq("id", messageId);

  if (updateError) {
    console.error("Failed to delete reported message:", updateError);
    return false;
  }

  if (row.image_url) await supabase.storage.from(IMAGE_BUCKET).remove([row.image_url]);
  if (row.file_path) await supabase.storage.from(FILE_BUCKET).remove([row.file_path]);

  return true;
}

/** Delete a post and its files. */
async function deletePost(supabase: Supabase, postId: string): Promise<boolean> {
  const { data: row, error } = await supabase.from("posts").select("id, media").eq("id", postId).maybeSingle();

  if (error) {
    console.error("Failed to load reported post:", error);
    return false;
  }

  if (!row) {
    return true;
  }

  const { error: deleteError } = await supabase.from("posts").delete().eq("id", postId);

  if (deleteError) {
    console.error("Failed to delete reported post:", deleteError);
    return false;
  }

  await removePostFiles(supabase, mediaPaths(row as { media: PostMedia[] | null }));

  return true;
}

/** Ban or unban an account (sign-in blocked; sessions ended). */
async function setBanned(supabase: Supabase, userId: string, banned: boolean): Promise<boolean> {
  const { error } = await supabase.auth.admin.updateUserById(userId, {
    ban_duration: banned ? BAN_DURATION : "none",
  });

  if (error) {
    console.error("Failed to update ban:", error);
    return false;
  }

  const { error: profileError } = await supabase
    .from("profiles")
    .update({ banned_at: banned ? new Date().toISOString() : null })
    .eq("id", userId);

  if (profileError) {
    console.error("Failed to mark profile banned:", profileError);
  }

  if (banned) {
    const { error: revokeError } = await supabase.rpc("revoke_all_user_sessions", { p_user_id: userId });

    if (revokeError) {
      console.error("Failed to end sessions of banned user:", revokeError);
    }
  }

  return true;
}

/**
 * ============================================================
 * POST /api/admin/reports/[reportId]
 * ============================================================
 *
 * Admins only. Body { action, note? }
 *   dismiss         nothing wrong: close the report
 *   resolve         handled: close the report
 *   delete_message  delete the reported message + resolve
 *   delete_post     delete the reported post + resolve
 *   ban / unban     ban (or unban) the reported user (+ resolve)
 * data: AdminReport (updated)
 */
export async function POST(request: Request, { params }: RouteContext) {
  const supabase = createSupabaseAdminClient();
  const gate = await requireAdmin(supabase, await requireUser());

  if (!gate.ok) {
    return jsonError(gate.message, gate.status);
  }

  const { reportId } = await params;

  if (!isUuid(reportId)) {
    return jsonError("Report not found", 404);
  }

  const parsed = AdminActionSchema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return jsonError("Unknown action", 400);
  }

  const { action, note } = parsed.data;

  const { data: report, error } = await supabase
    .from("reports")
    .select(REPORT_SELECT)
    .eq("id", reportId)
    .maybeSingle();

  if (error) {
    console.error("Failed to load report:", error);
    return jsonError("Failed to update report", 500);
  }

  if (!report) {
    return jsonError("Report not found", 404);
  }

  if (action === "delete_message") {
    if (!report.message_id) {
      return jsonError("This report has no message", 400);
    }

    if (!(await deleteMessage(supabase, report.message_id))) {
      return jsonError("Could not delete the message", 500);
    }
  }

  if (action === "delete_post") {
    if (!report.post_id) {
      return jsonError("This report has no post", 400);
    }

    if (!(await deletePost(supabase, report.post_id))) {
      return jsonError("Could not delete the post", 500);
    }
  }

  if (action === "ban" || action === "unban") {
    if (!report.target_user_id) {
      return jsonError("This report has no user", 400);
    }

    if (report.target_user_id === gate.userId) {
      return jsonError("You can't ban yourself", 400);
    }

    if (!(await setBanned(supabase, report.target_user_id, action === "ban"))) {
      return jsonError("Could not update the ban", 500);
    }
  }

  const resolution =
    note ||
    {
      dismiss: "Dismissed",
      resolve: "Resolved",
      delete_message: "Message deleted",
      delete_post: "Post deleted",
      ban: "User banned",
      unban: "User unbanned",
    }[action];

  const closes = action !== "unban";

  const { data: updated, error: updateError } = await supabase
    .from("reports")
    .update(
      closes
        ? {
            status: action === "dismiss" ? "dismissed" : "resolved",
            resolution,
            resolved_by: gate.userId,
            resolved_at: new Date().toISOString(),
          }
        : { resolution },
    )
    .eq("id", reportId)
    .select(REPORT_SELECT)
    .single();

  if (updateError || !updated) {
    console.error("Failed to update report:", updateError);
    return jsonError("Failed to update report", 500);
  }

  const [result] = await toAdminReports(supabase, [updated as Parameters<typeof toAdminReports>[1][number]]);

  return NextResponse.json({ success: true, data: result });
}
