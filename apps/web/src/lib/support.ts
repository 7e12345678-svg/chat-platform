import { z } from "zod";

import {
  MAX_SUPPORT_LENGTH,
  SUPPORT_TOPICS,
  type SupportRequest,
  type SupportStatus,
  type SupportTopic,
} from "@/lib/support-shared";

/* HELP & SUPPORT (server only) */

export * from "@/lib/support-shared";

const text = z
  .string()
  .transform((value) => value.trim())
  .pipe(z.string().min(1, "Write a message first").max(MAX_SUPPORT_LENGTH, "The message is too long"));

export const SupportInputSchema = z.object({
  topic: z.enum(SUPPORT_TOPICS.map((item) => item.id) as [SupportTopic, ...SupportTopic[]]),
  message: text,
});

export const SupportActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reply"), reply: text }),
  z.object({ action: z.literal("close") }),
]);

export interface SupportRow {
  id: string;
  user_id: string;
  topic: SupportTopic;
  message: string;
  user_agent: string | null;
  status: SupportStatus;
  reply: string | null;
  replied_at: string | null;
  created_at: string;
}

export const SUPPORT_SELECT = "id, user_id, topic, message, user_agent, status, reply, replied_at, created_at";

export function toSupportRequest(row: SupportRow): SupportRequest {
  return {
    id: row.id,
    topic: row.topic,
    message: row.message,
    status: row.status,
    reply: row.reply,
    createdAt: row.created_at,
    repliedAt: row.replied_at,
  };
}
