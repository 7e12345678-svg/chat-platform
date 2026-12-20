import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import webpush from "web-push";

import { getBlockedUserIds } from "@/lib/chat/blocks";
import { stripFormatting } from "@/lib/chat/format";
import { getMutedUserIds } from "@/lib/chat/organize";

/* ============================================================
 * WEB PUSH (server only)
 *
 * Sends notifications to the browsers people allowed, even when
 * the app is closed. Disabled (no-op) unless VAPID keys are set:
 *   NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
 * Dead subscriptions (404 / 410) are deleted.
 * ============================================================ */

export interface PushPayload {
  title: string;
  body: string;
  /** Same tag replaces the previous notification (per chat). */
  tag?: string;
  url: string;
  conversationId?: string;
  kind: "message" | "call" | "friend" | "activity";
}

/**
 * Browsers' push services. The server POSTs to the endpoint a
 * user gives us, so only these hosts are accepted (no SSRF).
 */
const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  ".push.services.mozilla.com",
  ".push.apple.com",
  ".notify.windows.com",
];

export function isAllowedPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 1000) {
    return false;
  }

  try {
    const url = new URL(value);

    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.port &&
      PUSH_HOSTS.some((host) =>
        host.startsWith(".") ? url.hostname.endsWith(host) : url.hostname === host,
      )
    );
  } catch {
    return false;
  }
}

let configured: boolean | null = null;

function ensureConfigured(): boolean {
  if (configured !== null) {
    return configured;
  }

  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || "mailto:admin@example.com";

  if (!publicKey || !privateKey) {
    configured = false;
    return configured;
  }

  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    configured = true;
  } catch (error) {
    console.error("Invalid VAPID configuration:", error);
    configured = false;
  }

  return configured;
}

interface SubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Send one payload to every subscription of these users. */
export async function sendPushToUsers(
  supabase: SupabaseClient,
  userIds: string[],
  payload: PushPayload,
): Promise<void> {
  if (userIds.length === 0 || !ensureConfigured()) {
    return;
  }

  const { data, error } = await supabase
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .in("user_id", userIds);

  if (error) {
    console.error("Failed to load push subscriptions:", error);
    return;
  }

  const body = JSON.stringify(payload);
  const dead: string[] = [];

  await Promise.all(
    ((data ?? []) as SubscriptionRow[]).map(async (row) => {
      try {
        await webpush.sendNotification(
          { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
          body,
          { TTL: payload.kind === "call" ? 60 : 60 * 60 * 24, urgency: "high", timeout: 5000 },
        );
      } catch (sendError) {
        const status = (sendError as { statusCode?: number }).statusCode;

        if (status === 404 || status === 410) {
          dead.push(row.id);
        } else {
          console.error("Push failed:", status ?? sendError);
        }
      }
    }),
  );

  if (dead.length > 0) {
    await supabase.from("push_subscriptions").delete().in("id", dead);
  }
}

/**
 * Run push work after the response is sent. Outside a request
 * (tests, scripts) it just runs in the background.
 */
export function schedulePush(task: () => Promise<void>) {
  const run = () =>
    task().catch((error) => {
      console.error("Push task failed:", error);
    });

  try {
    after(run);
  } catch {
    void run();
  }
}

/* ---------------- message notifications ---------------- */

export interface NewMessageInfo {
  conversationId: string;
  senderId: string;
  /** Preview text, e.g. "Hello", "📷 Photo", "📊 Lunch?". */
  preview: string;
  /** Members @mentioned (get "mentioned you"). */
  mentions?: string[];
}

function clip(text: string, max: number) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Notify the other members of a conversation about a new message. */
export async function notifyNewMessage(supabase: SupabaseClient, info: NewMessageInfo) {
  if (!ensureConfigured()) {
    return;
  }

  const [{ data: members }, { data: conversation }, { data: sender }, blocked] = await Promise.all([
    supabase
      .from("conversation_members")
      .select("user_id")
      .eq("conversation_id", info.conversationId)
      .neq("user_id", info.senderId),
    supabase.from("conversations").select("kind, name").eq("id", info.conversationId).maybeSingle(),
    supabase.from("profiles").select("display_name, username").eq("id", info.senderId).maybeSingle(),
    getBlockedUserIds(supabase, info.senderId),
  ]);

  const recipients = ((members ?? []) as { user_id: string }[])
    .map((member) => member.user_id)
    .filter((id) => !blocked.has(id));

  if (recipients.length === 0) {
    return;
  }

  const senderName = sender?.display_name || sender?.username || "Someone";
  const isGroup = conversation?.kind === "group";
  const title = isGroup ? `${senderName} · ${conversation?.name || "Group"}` : senderName;
  const base = {
    tag: `chat-${info.conversationId}`,
    url: `/?c=${encodeURIComponent(info.conversationId)}`,
    conversationId: info.conversationId,
    kind: "message" as const,
  };

  // Muted chats stay silent, except when someone @mentions you.
  const muted = await getMutedUserIds(supabase, info.conversationId, recipients);
  const mentioned = new Set(info.mentions ?? []);
  const others = recipients.filter((id) => !mentioned.has(id) && !muted.has(id));
  const tagged = recipients.filter((id) => mentioned.has(id));

  await Promise.all([
    sendPushToUsers(supabase, others, { ...base, title, body: clip(info.preview, 140) }),
    sendPushToUsers(supabase, tagged, {
      ...base,
      title: `${senderName} mentioned you${isGroup ? ` in ${conversation?.name || "a group"}` : ""}`,
      body: clip(info.preview, 140),
    }),
  ]);
}

/** Short preview of a saved message row for a notification. */
export function previewForPush(row: {
  content?: string | null;
  image_url?: string | null;
  file_name?: string | null;
  voice_duration_ms?: number | null;
}): string {
  if (row.content) return stripFormatting(row.content);
  if (row.image_url) return "📷 Photo";
  if (row.voice_duration_ms != null) return "🎤 Voice message";
  if (row.file_name) return `📎 ${row.file_name}`;
  return "New message";
}
