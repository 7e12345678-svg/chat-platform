import type { Message } from "@/components/layout/ChatArea";
import { isImageType } from "@/lib/chat/attachments";
import type { UnsentMessage, UploadedFile } from "@/lib/chat/unsent-store";
import { uploadToSignedUrl } from "@/lib/posts-client";

/* ============================================================
 * ONE TRY TO SEND A MESSAGE: its file first, then the message
 *
 * The message keeps its id, so trying again is always safe: the
 * server saves it once (POST /api/conversations/…/messages).
 * ============================================================ */

/** The message is small: longer than this, and the answer isn't coming. */
const ANSWER_TIMEOUT_MS = 30_000;

export type SendResult =
  | { kind: "sent"; message: Message }
  /** No answer, or asked to come back later: worth another try. */
  | { kind: "unanswered"; retryAfterMs?: number }
  /** The server said no. `reason` is for the person (a t() key). */
  | { kind: "refused"; reason: string }
  | { kind: "signed-out" };

type Failure = Exclude<SendResult, { kind: "sent" }>;

export interface SendSteps {
  /** The server answered: the file is on its way now. */
  onUploading: () => void;
  /** The file is in storage, the next try can start from there. False: don't send the message after all. */
  onUploaded: (file: UploadedFile) => boolean;
}

async function post<T>(url: string, body: object): Promise<{ kind: "ok"; data: T } | Failure> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ANSWER_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const result = await response.json();
    const retryAfter = response.status === 429 ? Number(response.headers.get("Retry-After")) : 0;

    if (response.ok && result?.success) return { kind: "ok", data: result.data as T };
    if (response.status === 401) return { kind: "signed-out" };
    if (retryAfter) return { kind: "unanswered", retryAfterMs: retryAfter * 1000 };
    return { kind: "refused", reason: result?.message || "Failed to send message" };
  } catch {
    // No connection, too slow, or not an answer from our server.
    return { kind: "unanswered" };
  } finally {
    clearTimeout(timer);
  }
}

async function upload(
  chat: string,
  file: File,
  onUploading: () => void,
): Promise<{ kind: "ok"; data: UploadedFile } | Failure> {
  // Straight to storage: too big a file for our own server (4.5 MB).
  const place = await post<{ path: string; signedUrl: string }>(`${chat}/uploads`, {
    name: file.name,
    type: file.type,
    size: file.size,
  });

  if (place.kind !== "ok") return place;
  onUploading();

  try {
    await uploadToSignedUrl(place.data.signedUrl, file);
  } catch (error) {
    return error instanceof TypeError ? { kind: "unanswered" } : { kind: "refused", reason: "Upload failed. Please try again." };
  }

  return { kind: "ok", data: { path: place.data.path, name: file.name.slice(0, 200), size: file.size, type: file.type } };
}

/** One of my own GIFs: copied into the chat, then sent as a photo. */
async function copyGif(chat: string, gifId: string): Promise<{ kind: "ok"; data: UploadedFile } | Failure> {
  const copy = await post<{ path: string }>(`${chat}/gif`, { gifId });
  return copy.kind === "ok" ? { kind: "ok", data: { path: copy.data.path, name: "gif.gif", size: 0, type: "image/gif" } } : copy;
}

export async function sendMessage(
  message: Omit<UnsentMessage, "userId">,
  { onUploading, onUploaded }: SendSteps,
): Promise<SendResult> {
  const chat = `/api/conversations/${encodeURIComponent(message.conversationId)}`;
  let file = message.upload;

  if (!file && (message.file || message.myGif)) {
    const uploaded = message.file
      ? await upload(chat, message.file, onUploading)
      : await copyGif(chat, message.myGif!.id);
    if (uploaded.kind !== "ok") return uploaded;

    file = uploaded.data;
    if (!onUploaded(file)) return { kind: "unanswered" };
  }

  const isImage = file && isImageType(file.type);
  const answer = await post<Message>(`${chat}/messages`, {
    id: message.id,
    text: message.text,
    ...(message.replyTo ? { replyToId: message.replyTo.id } : {}),
    ...(message.sticker ? { sticker: message.sticker } : {}),
    ...(message.gifUrl ? { gifUrl: message.gifUrl } : {}),
    ...(message.location ? { location: message.location } : {}),
    ...(file && isImage ? { imagePath: file.path } : {}),
    ...(file && !isImage ? { file } : {}),
    ...(file && !isImage && message.voiceDurationMs ? { voiceDurationMs: Math.round(message.voiceDurationMs) } : {}),
  });

  return answer.kind === "ok" ? { kind: "sent", message: answer.data } : answer;
}
