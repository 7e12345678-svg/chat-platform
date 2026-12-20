import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCATION_PREVIEW, readLocation, type MessageLocation } from "@/lib/chat/location";

import { readCallInfo, type CallInfo } from "@/lib/calls/call-info";
import { readStoryRef, type ApiStoryRef, type StoryRef } from "@/lib/chat/story-ref";

import type { ApiPoll, PollOption } from "./rich";

/* ============================================================
 * MESSAGE ROWS → API MESSAGES
 *
 * Shared by GET / POST / DELETE of the messages route so every
 * response has the same shape:
 * - private images and files get short-lived signed URLs
 * - replies carry a small preview of the original message
 * - deleted messages keep their place but lose their content
 * ============================================================ */

export const MESSAGE_SELECT =
  "id, conversation_id, sender_id, content, image_url, status, created_at, deleted_at, reply_to_id, file_path, file_name, file_size, file_type, voice_duration_ms, forwarded, pinned_at, pinned_by, mentions, sticker, gif_url, has_poll, call_info, story_ref, location";

export const IMAGE_BUCKET = "message-images";
export const FILE_BUCKET = "message-files";

/** Signed URLs live for one hour. */
const SIGNED_URL_SECONDS = 60 * 60;

export interface MessageRow {
  id: string;
  conversation_id: string;
  sender_id: string;
  content: string | null;
  image_url: string | null;
  status: string;
  created_at: string;
  deleted_at?: string | null;
  reply_to_id?: string | null;
  file_path?: string | null;
  file_name?: string | null;
  file_size?: number | null;
  file_type?: string | null;
  voice_duration_ms?: number | null;
  forwarded?: boolean | null;
  pinned_at?: string | null;
  pinned_by?: string | null;
  mentions?: string[] | null;
  sticker?: string | null;
  gif_url?: string | null;
  has_poll?: boolean | null;
  call_info?: unknown;
  story_ref?: unknown;
  location?: unknown;
}

export interface ApiMessageFile {
  name: string;
  size: number;
  type: string;
  url: string | null;
  /** Set for recorded voice messages. */
  voiceDurationMs?: number | null;
}

export interface ApiMessageReply {
  id: string;
  sender: "me" | "other";
  senderId: string;
  text: string;
}

export interface ApiMessage {
  id: string;
  sender: "me" | "other";
  senderId: string;
  text: string;
  imageUrl: string | null;
  file: ApiMessageFile | null;
  replyTo?: ApiMessageReply;
  deleted: boolean;
  /** Copied from another message. */
  forwarded: boolean;
  /** ISO time it was pinned, or null. */
  pinnedAt: string | null;
  /** User ids @mentioned in the text. */
  mentions: string[];
  /** Big emoji sticker (no bubble). */
  sticker: string | null;
  /** Tenor GIF URL. */
  gifUrl: string | null;
  /** Poll with live results (group chats). */
  poll: ApiPoll | null;
  /** Preview text for stickers, GIFs and polls (e.g. "📊 Lunch?"). */
  summary?: string;
  /** Call history bubble. */
  callInfo?: CallInfo;
  /** Reply / reaction to a story. */
  storyRef?: ApiStoryRef;
  /** Shared point on the map. */
  location?: MessageLocation;
  createdAt: string;
  time: string;
  status: "sent" | "delivered" | "read";
}

export function formatMessageTime(createdAt: string): string {
  return new Date(createdAt).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Short text describing a message, for reply previews. */
export function describeMessage(row: MessageRow): string {
  if (row.deleted_at) {
    return "Deleted message";
  }

  if (row.content) {
    return row.content;
  }

  if (row.sticker) {
    return row.sticker;
  }

  if (row.gif_url) {
    return "GIF";
  }

  if (readLocation(row.location)) {
    return LOCATION_PREVIEW;
  }

  if (row.image_url) {
    return "📷 Photo";
  }

  if (row.voice_duration_ms !== null && row.voice_duration_ms !== undefined) {
    return "🎤 Voice message";
  }

  if (row.file_name) {
    return `📎 ${row.file_name}`;
  }

  return "";
}

function toStatus(value: string): ApiMessage["status"] {
  return value === "read" || value === "delivered" ? value : "sent";
}

/** Signed URLs for many paths of one bucket, keyed by path. */
async function signPaths(
  supabase: SupabaseClient,
  bucket: string,
  paths: string[],
  options?: { download?: boolean },
): Promise<Map<string, string>> {
  const unique = [...new Set(paths)];
  const urls = new Map<string, string>();

  if (unique.length === 0) {
    return urls;
  }

  // Files are downloaded (Content-Disposition: attachment) so
  // an uploaded HTML/PDF is never rendered inline.
  if (options?.download) {
    await Promise.all(
      unique.map(async (path) => {
        const fileName = path.split("/").pop() ?? "file";
        const { data, error } = await supabase.storage
          .from(bucket)
          .createSignedUrl(path, SIGNED_URL_SECONDS, {
            download: fileName.replace(/^[0-9a-f-]{36}-/, ""),
          });

        if (error) {
          console.error("Failed to sign file URL:", error);
        } else if (data?.signedUrl) {
          urls.set(path, data.signedUrl);
        }
      }),
    );

    return urls;
  }

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrls(unique, SIGNED_URL_SECONDS);

  if (error) {
    console.error(`Failed to sign ${bucket} URLs:`, error);
    return urls;
  }

  for (const item of data ?? []) {
    if (item.path && item.signedUrl) {
      urls.set(item.path, item.signedUrl);
    }
  }

  return urls;
}

interface PollRow {
  id: string;
  message_id: string;
  question: string;
  options: PollOption[];
  allow_multiple: boolean;
  closed_at: string | null;
  created_by: string | null;
}

/** Polls (with votes) of the given messages, keyed by message id. */
export async function loadPolls(
  supabase: SupabaseClient,
  messageIds: string[],
  viewerId: string,
): Promise<Map<string, ApiPoll>> {
  const polls = new Map<string, ApiPoll>();

  if (messageIds.length === 0) {
    return polls;
  }

  const { data: pollRows, error } = await supabase
    .from("polls")
    .select("id, message_id, question, options, allow_multiple, closed_at, created_by")
    .in("message_id", messageIds);

  if (error) {
    console.error("Failed to load polls:", error);
    return polls;
  }

  const rows = (pollRows ?? []) as PollRow[];

  if (rows.length === 0) {
    return polls;
  }

  const { data: voteRows, error: votesError } = await supabase
    .from("poll_votes")
    .select("poll_id, user_id, option_id")
    .in(
      "poll_id",
      rows.map((row) => row.id),
    );

  if (votesError) {
    console.error("Failed to load poll votes:", votesError);
  }

  const votes = (voteRows ?? []) as { poll_id: string; user_id: string; option_id: string }[];

  for (const row of rows) {
    const pollVotes = votes.filter((vote) => vote.poll_id === row.id);
    const options = Array.isArray(row.options) ? row.options : [];

    polls.set(row.message_id, {
      id: row.id,
      question: row.question,
      allowMultiple: row.allow_multiple,
      closed: Boolean(row.closed_at),
      createdBy: row.created_by,
      options: options.map((option) => {
        const voterIds = pollVotes
          .filter((vote) => vote.option_id === option.id)
          .map((vote) => vote.user_id);

        return { id: option.id, text: option.text, votes: voterIds.length, voterIds };
      }),
      myVotes: pollVotes
        .filter((vote) => vote.user_id === viewerId)
        .map((vote) => vote.option_id),
      totalVoters: new Set(pollVotes.map((vote) => vote.user_id)).size,
    });
  }

  return polls;
}

/**
 * Convert message rows for the given viewer. Reply targets that
 * are not in `rows` are loaded (same conversation only).
 */
export async function toApiMessages(
  supabase: SupabaseClient,
  rows: MessageRow[],
  viewerId: string,
): Promise<ApiMessage[]> {
  const byId = new Map(rows.map((row) => [row.id, row]));

  const missingReplyIds = [
    ...new Set(
      rows
        .map((row) => row.reply_to_id)
        .filter((id): id is string => Boolean(id) && !byId.has(id!)),
    ),
  ];

  const visible = rows.filter((row) => !row.deleted_at);

  const storyRefs = new Map<string, StoryRef>();

  for (const row of visible) {
    const ref = readStoryRef(row.story_ref);
    if (ref) storyRefs.set(row.id, ref);
  }

  // Independent lookups: all in one round trip.
  const [replyResult, imageUrls, fileUrls, polls, liveStories] = await Promise.all([
    missingReplyIds.length > 0
      ? supabase.from("messages").select(MESSAGE_SELECT).in("id", missingReplyIds)
      : null,
    signPaths(
      supabase,
      IMAGE_BUCKET,
      visible.map((row) => row.image_url).filter((p): p is string => Boolean(p)),
    ),
    signPaths(
      supabase,
      FILE_BUCKET,
      visible.map((row) => row.file_path).filter((p): p is string => Boolean(p)),
      { download: true },
    ),
    loadPolls(
      supabase,
      visible.filter((row) => row.has_poll).map((row) => row.id),
      viewerId,
    ),
    loadLiveStoryImages(supabase, [...storyRefs.values()]),
  ]);

  if (replyResult?.error) {
    console.error("Failed to load replied messages:", replyResult.error);
  } else {
    for (const row of (replyResult?.data ?? []) as MessageRow[]) {
      byId.set(row.id, row);
    }
  }

  return rows.map((row): ApiMessage => {
    const deleted = Boolean(row.deleted_at);
    // Stickers, GIFs and polls keep only a preview in `content`.
    const callInfo = deleted ? null : readCallInfo(row.call_info);
    const location = deleted ? null : readLocation(row.location);
    const isRich = Boolean(row.sticker || row.gif_url || row.has_poll || callInfo || location);
    const replyRow = row.reply_to_id ? byId.get(row.reply_to_id) : undefined;

    // Replies only show messages of the same conversation.
    const replyTo =
      replyRow && replyRow.conversation_id === row.conversation_id
        ? {
            id: replyRow.id,
            sender:
              replyRow.sender_id === viewerId
                ? ("me" as const)
                : ("other" as const),
            senderId: replyRow.sender_id,
            text: describeMessage(replyRow),
          }
        : undefined;

    return {
      id: row.id,
      sender: row.sender_id === viewerId ? "me" : "other",
      senderId: row.sender_id,
      text: deleted || isRich ? "" : (row.content ?? ""),
      imageUrl:
        !deleted && row.image_url ? (imageUrls.get(row.image_url) ?? null) : null,
      file:
        !deleted && row.file_path && row.file_name
          ? {
              name: row.file_name,
              size: row.file_size ?? 0,
              type: row.file_type ?? "application/octet-stream",
              url: fileUrls.get(row.file_path) ?? null,
              voiceDurationMs: row.voice_duration_ms ?? null,
            }
          : null,
      ...(replyTo && !deleted ? { replyTo } : {}),
      deleted,
      forwarded: Boolean(row.forwarded),
      pinnedAt: deleted ? null : (row.pinned_at ?? null),
      mentions: deleted ? [] : (row.mentions ?? []),
      sticker: deleted ? null : (row.sticker ?? null),
      gifUrl: deleted ? null : (row.gif_url ?? null),
      poll: deleted ? null : (polls.get(row.id) ?? null),
      ...(isRich && !deleted && row.content ? { summary: row.content } : {}),
      ...(callInfo ? { callInfo } : {}),
      ...(location ? { location } : {}),
      ...(storyRefs.has(row.id) ? { storyRef: toApiStoryRef(storyRefs.get(row.id)!, liveStories) } : {}),
      createdAt: row.created_at,
      time: formatMessageTime(row.created_at),
      status: toStatus(row.status),
    };
  });
}

/* ---------------- story replies ---------------- */

const STORY_BUCKET = "stories";

/**
 * Which referenced stories are still live, with signed image
 * URLs for those that have one (id → url or null).
 */
async function loadLiveStoryImages(
  supabase: SupabaseClient,
  refs: StoryRef[],
): Promise<Map<string, string | null>> {
  const live = new Map<string, string | null>();
  const storyIds = [...new Set(refs.map((ref) => ref.storyId))];

  if (storyIds.length === 0) {
    return live;
  }

  const { data, error } = await supabase
    .from("stories")
    .select("id, image_path")
    .in("id", storyIds)
    .gt("expires_at", new Date().toISOString());

  if (error) {
    console.error("Failed to load replied stories:", error);
    return live;
  }

  const rows = (data ?? []) as { id: string; image_path: string | null }[];
  const paths = rows.map((row) => row.image_path).filter((path): path is string => Boolean(path));
  const urls = await signPaths(supabase, STORY_BUCKET, paths);

  for (const row of rows) {
    live.set(row.id, row.image_path ? (urls.get(row.image_path) ?? null) : null);
  }

  return live;
}

function toApiStoryRef(ref: StoryRef, live: Map<string, string | null>): ApiStoryRef {
  const isLive = live.has(ref.storyId);

  return {
    storyId: ref.storyId,
    ownerId: ref.ownerId,
    kind: ref.kind,
    text: ref.text,
    background: ref.background,
    imageUrl: isLive ? (live.get(ref.storyId) ?? null) : null,
    expired: !isLive,
    ...(ref.reaction ? { reaction: ref.reaction } : {}),
  };
}
