/* ============================================================
 * HELP & SUPPORT: shared by the server and the browser
 *
 * Table: supabase/migrations/20270111000000_support_requests.sql
 * ============================================================ */

export type SupportTopic = "bug" | "account" | "question" | "idea";
export type SupportStatus = "open" | "answered" | "closed";

export const SUPPORT_TOPICS: { id: SupportTopic; label: string }[] = [
  { id: "question", label: "A question" },
  { id: "bug", label: "Something doesn't work" },
  { id: "account", label: "My account" },
  { id: "idea", label: "An idea" },
];

export const SUPPORT_STATUSES: { id: SupportStatus; label: string }[] = [
  { id: "open", label: "Waiting for an answer" },
  { id: "answered", label: "Answered" },
  { id: "closed", label: "Closed" },
];

export const MAX_SUPPORT_LENGTH = 2000;

/** /?support=1 opens Help & support (from the "answered" notification). */
export const SUPPORT_PARAM = "support";

export interface SupportRequest {
  id: string;
  topic: SupportTopic;
  message: string;
  status: SupportStatus;
  reply: string | null;
  createdAt: string;
  repliedAt: string | null;
}

export interface AdminSupportRequest extends SupportRequest {
  user: { name: string; username: string } | null;
  userAgent: string | null;
}
