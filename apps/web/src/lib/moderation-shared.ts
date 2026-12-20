/* ============================================================
 * REPORTS: the part the browser uses too
 *
 * No zod or database code here. The server side is moderation.ts.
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

export type AdminAction = "dismiss" | "resolve" | "delete_message" | "delete_post" | "ban" | "unban";
