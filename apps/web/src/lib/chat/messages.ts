import { t } from "@/lib/i18n";
import { LOCATION_PREVIEW, readLocation } from "@/lib/chat/location";
import type { Message } from "@/components/layout/ChatArea";
import { readCallInfo } from "@/lib/calls/call-info";
import { readChatEvent, THEME_EVENT_PREVIEW, THEME_RESET_PREVIEW } from "@/lib/chat/chat-themes";
import { stripFormatting } from "@/lib/chat/format";
import { isGifImageUrl } from "@/lib/chat/rich";

/** The text is only a link to a post (/?post=<id>), as Share sends it. */
export function isSharedPostText(text: string): boolean {
  return /^https?:\/\/[^\s/?#]+\/\?post=[0-9a-f-]{36}$/i.test(text.trim());
}

/** One-line text for previews, replies and notifications. */
export function describeMessageForPreview(message: Message): string {
  if (message.deleted) {
    return "🚫 Message deleted";
  }

  if (message.text) {
    return isSharedPostText(message.text) ? `↗ ${t("Shared a post")}` : stripFormatting(message.text);
  }

  if (message.sticker) {
    return message.sticker;
  }

  if (message.gifUrl) {
    return "GIF";
  }

  if (message.location) {
    return t(LOCATION_PREVIEW);
  }

  if (message.poll) {
    return `📊 ${message.poll.question}`;
  }

  if (message.event) {
    return `🎨 ${t(message.event.theme ? THEME_EVENT_PREVIEW : THEME_RESET_PREVIEW)}`;
  }

  if (message.summary) {
    return message.summary;
  }

  if (message.imageUrl) {
    return isGifImageUrl(message.imageUrl) ? "GIF" : "📷 Photo";
  }

  if (message.file?.voiceDurationMs != null) {
    return "🎤 Voice message";
  }

  if (message.file) {
    return `📎 ${message.file.name}`;
  }

  return "";
}

interface RealtimeMessage {
  id: string;
  conversation_id: string;
  sender_id: string;
  content: string | null;
  image_url?: string | null;
  status: "sent" | "delivered" | "read";
  created_at: string;
  deleted_at?: string | null;
  reply_to_id?: string | null;
  file_path?: string | null;
  file_name?: string | null;
  voice_duration_ms?: number | null;
  forwarded?: boolean | null;
  pinned_at?: string | null;
  mentions?: string[] | null;
  sticker?: string | null;
  gif_url?: string | null;
  has_poll?: boolean | null;
  call_info?: unknown;
  story_ref?: unknown;
  location?: unknown;
}

/**
 * Realtime rows have storage paths, not signed URLs, and no
 * reply preview: such messages must be re-read from the API.
 */
export function needsHydration(message: RealtimeMessage): boolean {
  return (
    !message.deleted_at &&
    Boolean(
      message.image_url ||
        message.file_path ||
        message.reply_to_id ||
        // Poll data (options, votes) lives in other tables.
        message.has_poll ||
        // Story replies need a signed image URL.
        message.story_ref,
    )
  );
}

export function appendMessage(
  messages: Message[],
  message: Message,
): Message[] {
  if (messages.some((item) => item.id === message.id)) {
    return messages;
  }

  return [...messages, message];
}

/** Prefix of messages shown before the server saved them. */
export const LOCAL_MESSAGE_PREFIX = "local-";

/**
 * The copy on screen of my message `id` until the server saved it.
 * The app makes the id, so the two are known to be the same message.
 */
export function localMessageId(id: string): string {
  return `${LOCAL_MESSAGE_PREFIX}${id}`;
}

/** Shown right away while sending, or failed to send. */
export function isPendingMessage(message: Pick<Message, "id">): boolean {
  return message.id.startsWith(LOCAL_MESSAGE_PREFIX);
}

const sentAt = (message: Pick<Message, "createdAt">) =>
  Date.parse(message.createdAt ?? "");

/**
 * Add a message where it belongs by the server's time: one that
 * took longer to arrive (a photo) goes before those sent after it.
 * Sending copies have this device's time, which may be wrong, so
 * they are not compared. `at`: where its sending copy was.
 */
function insertInOrder(
  messages: Message[],
  message: Message,
  at = messages.length,
): Message[] {
  let index = at;

  if (!isPendingMessage(message)) {
    const newer = messages.findIndex(
      (item) => !isPendingMessage(item) && sentAt(item) > sentAt(message),
    );
    const lastSaved = messages.findLastIndex((item) => !isPendingMessage(item));

    index = newer !== -1 ? newer : Math.max(at, lastSaved + 1);
  }

  return [...messages.slice(0, index), message, ...messages.slice(index)];
}

/**
 * The server saved my message: it takes the place of its sending copy.
 * `hasOlder`: the chat has older messages that aren't loaded.
 */
export function replaceLocalMessage(
  messages: Message[],
  localId: string,
  saved: Message,
  { hasOlder = false }: { hasOlder?: boolean } = {},
): Message[] {
  const index = messages.findIndex((item) => item.id === localId);
  const others = messages.filter((item) => item.id !== localId);
  const oldest = others.find((item) => !isPendingMessage(item));

  // It was saved long ago (only the answer got lost) and comes with its
  // page: older pages are loaded from the oldest message shown here.
  if (hasOlder && oldest && sentAt(saved) < sentAt(oldest)) {
    return others;
  }

  return index === -1 || others.some((item) => item.id === saved.id)
    ? upsertMessage(others, saved)
    : insertInOrder(others, saved, index);
}

export function upsertMessage(
  messages: Message[],
  message: Message,
): Message[] {
  const existingIndex = messages.findIndex(
    (item) => item.id === message.id,
  );

  if (existingIndex === -1) {
    const copyId = localMessageId(message.id);

    // My saved message arrived (realtime can beat the POST
    // response): it takes the place of its copy.
    if (messages.some((item) => item.id === copyId)) {
      return replaceLocalMessage(messages, copyId, message);
    }

    // The copy of a message that is there already.
    if (isPendingMessage(message) && messages.some((item) => localMessageId(item.id) === message.id)) {
      return messages;
    }

    return insertInOrder(messages, message);
  }

  // Merge instead of replace: realtime rows carry no signed
  // imageUrl or reply data, so keep what is already loaded
  // (otherwise an image disappears when its status changes).
  return messages.map((item) =>
    item.id === message.id
      ? {
          ...item,
          ...message,
          imageUrl:
            message.imageUrl !== undefined
              ? message.imageUrl
              : item.imageUrl,
          file:
            message.file !== undefined ? message.file : item.file,
          poll: message.poll !== undefined ? message.poll : item.poll,
          // A deleted message keeps no reply preview.
          replyTo: message.deleted
            ? undefined
            : (message.replyTo ?? item.replyTo),
        }
      : item,
  );
}

/**
 * The newest page again, after a pause: what was missed is added and
 * changes are taken over, while older pages that were loaded before stay.
 * null when so much was missed that the two don't connect.
 */
export function addNewestPage(
  loaded: Message[],
  page: Message[],
): Message[] | null {
  const start = loaded.findIndex((message) => message.id === page[0]?.id);

  if (start === -1) {
    return null;
  }

  const ids = new Set(page.flatMap(({ id }) => [id, localMessageId(id)]));
  const newest = sentAt(page[page.length - 1]);

  return [
    ...loaded.slice(0, start),
    ...page,
    // Still being sent, or it came in while the page was loading.
    ...loaded
      .slice(start)
      .filter(
        (message) =>
          !ids.has(message.id) &&
          (isPendingMessage(message) || sentAt(message) > newest),
      ),
  ];
}

/**
 * The newest page instead of what was loaded. Kept: my messages that
 * are still sending / not sent, and what Realtime brought while the
 * page was loading (the server may have looked just before).
 * `knownBefore`: ids that were loaded when the page was asked for.
 */
export function replaceWithPage(
  loaded: Message[],
  page: Message[],
  knownBefore: ReadonlySet<string>,
): Message[] {
  const ids = new Set(page.map((message) => message.id));
  const newest = page.length > 0 ? sentAt(page[page.length - 1]) : -Infinity;

  return loaded
    .filter(
      (message) =>
        isPendingMessage(message) ||
        (!ids.has(message.id) && !knownBefore.has(message.id) && sentAt(message) >= newest),
    )
    .reduce(upsertMessage, page);
}

export function mapRealtimeMessage(
  message: RealtimeMessage,
  currentUserId?: string,
): Message {
  return {
    id: message.id,
    sender:
      message.sender_id === "me" ||
      (
        currentUserId !== undefined &&
        message.sender_id === currentUserId
      )
        ? "me"
        : "other",

    senderId: message.sender_id,

    // Stickers, GIFs, polls and locations keep only a preview in content.
    text:
      message.sticker || message.gif_url || message.has_poll || message.call_info || message.location
        ? ""
        : (message.content ?? ""),

    sticker: message.sticker ?? null,

    gifUrl: message.gif_url ?? null,

    ...(readLocation(message.location) && !message.deleted_at
      ? { location: readLocation(message.location)! }
      : {}),

    ...((message.sticker || message.gif_url || message.has_poll || message.call_info || message.location) &&
    message.content
      ? { summary: message.content }
      : {}),

    ...(readCallInfo(message.call_info) && !message.deleted_at
      ? { callInfo: readCallInfo(message.call_info)! }
      : {}),

    ...(readChatEvent(message.call_info) && !message.deleted_at
      ? { event: readChatEvent(message.call_info)! }
      : {}),

    time: new Date(
      message.created_at,
    ).toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
    }),

    createdAt: message.created_at,

    status: message.status,

    deleted: Boolean(message.deleted_at),

    forwarded: Boolean(message.forwarded),

    pinnedAt: message.deleted_at ? null : (message.pinned_at ?? null),

    mentions: message.deleted_at ? [] : (message.mentions ?? []),

    // Deleted messages lose their attachments; otherwise leave
    // imageUrl/file undefined so upsertMessage keeps them.
    ...(message.deleted_at
      ? { text: "", imageUrl: null, file: null, sticker: null, gifUrl: null, poll: null, location: undefined }
      : {}),
  };
}