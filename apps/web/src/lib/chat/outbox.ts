import type { Message } from "@/components/layout/ChatArea";
import { isImageType, validateAttachment } from "@/lib/chat/attachments";
import { LOCATION_PREVIEW } from "@/lib/chat/location";
import { LOCAL_MESSAGE_PREFIX, localMessageId } from "@/lib/chat/messages";
import { sendMessage, type SendResult } from "@/lib/chat/send-message";
import { forgetUnsent, keepUnsent, readUnsent, type UnsentMessage } from "@/lib/chat/unsent-store";
import { shrinkPhoto } from "@/lib/shrink-photo";

/* ============================================================
 * MY MESSAGES ON THEIR WAY
 *
 * A message shows up right away and is kept in this browser
 * until it is sent, also when the app closes. Then:
 *
 * - it is saved: the server's message takes the copy's place
 * - no answer (weak connection): it waits, and is sent again by
 *   itself. Its id stays the same, so it is saved only once
 * - refused (blocked, too big, …): "Not sent", and why. A tap
 *   tries again
 *
 * Messages that wait go in the order they were written, and new
 * ones in that chat go behind them. A file on its way holds up
 * nothing that is written meanwhile.
 * ============================================================ */

/** Pauses between tries while there's no answer; the last one repeats. */
const PAUSES_MS = [3_000, 10_000, 30_000];
/** "I'm on my way" makes no sense two days later: then it waits for a tap. */
const BY_ITSELF_MS = 24 * 60 * 60_000;

export type NewMessage = Omit<UnsentMessage, "id" | "userId" | "createdAt" | "upload" | "refused">;

export interface OutboxOptions {
  /** Put the copy of a message on screen, or what changed about it. */
  show: (conversationId: string, copy: Message) => void;
  /** The server saved it. */
  replace: (conversationId: string, copyId: string, saved: Message) => void;
  remove: (conversationId: string, copyId: string) => void;
  onRefused: (reason: string) => void;
  onSignedOut: () => void;
}

export interface Outbox {
  /** Who is signed in is known now: keep their messages, and bring back what wasn't sent. */
  start: (userId: string) => Promise<void>;
  send: (message: NewMessage) => void;
  /** Everything that waits, now: the connection is back. */
  resend: () => void;
  /** A tap on one that waits or was refused. */
  retry: (copyId: string) => void;
  /** Don't send it after all. */
  discard: (copyId: string) => void;
  discardChat: (conversationId: string) => void;
  stop: () => void;
}

interface Entry {
  message: Omit<UnsentMessage, "userId">;
  state: "sending" | "waiting" | "failed";
  /** A try is under way. */
  busy: boolean;
  /** When it was written, or last asked for with a tap. */
  askedAt: number;
  previewUrl: string | null;
  /** The photo is small enough to send. Resolves to what is wrong with it, or null. */
  ready: Promise<string | null>;
}

/** What is on screen until the server has it. */
function toCopy({ message, state, previewUrl }: Entry, userId: string | null): Message {
  const { id, text, createdAt, replyTo, sticker, gifUrl, location, myGif, file, voiceDurationMs } = message;
  const imageUrl = previewUrl ?? myGif?.url;

  return {
    id: localMessageId(id),
    sender: "me",
    senderId: userId ?? undefined,
    text,
    time: new Date(createdAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
    createdAt,
    status: state,
    ...(replyTo ? { replyTo } : {}),
    ...(sticker ? { sticker, summary: sticker } : {}),
    ...(gifUrl ? { gifUrl, summary: "GIF" } : {}),
    ...(location ? { location, summary: LOCATION_PREVIEW } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(file && !previewUrl
      ? { file: { name: file.name, size: file.size, type: file.type, url: null, voiceDurationMs: voiceDurationMs ?? null } }
      : {}),
  };
}

export function createOutbox(options: OutboxOptions): Outbox {
  const entries = new Map<string, Entry>();
  /** Chats whose waiting messages are being sent, one after the other. */
  const busyChats = new Set<string>();
  let userId: string | null = null;
  let pauses = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const setState = (entry: Entry, state: Entry["state"]) => {
    entry.state = state;
    options.show(entry.message.conversationId, toCopy(entry, userId));
  };

  const keep = ({ message }: Entry) => {
    if (userId && entries.has(message.id)) void keepUnsent({ ...message, userId });
  };

  const add = (message: Entry["message"], state: Entry["state"]): Entry => {
    const { file } = message;
    const entry: Entry = {
      message,
      state,
      busy: false,
      askedAt: Date.parse(message.createdAt),
      previewUrl: file && isImageType(file.type) ? URL.createObjectURL(file) : null,
      ready: Promise.resolve(null),
    };

    entries.set(message.id, entry);
    setState(entry, state);
    return entry;
  };

  const drop = ({ message, previewUrl }: Entry) => {
    entries.delete(message.id);
    void forgetUnsent(message.id);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  };

  /** Once per message: a photo gets smaller, and what can be sent is kept. */
  const prepare = async (entry: Entry): Promise<string | null> => {
    const { file } = entry.message;

    if (file) {
      const small = await shrinkPhoto(file);
      const problem = validateAttachment(small);
      if (problem) return problem;
      entry.message = { ...entry.message, file: small };
    }

    keep(entry);
    return null;
  };

  /** This chat's messages whose turn it is, oldest first. */
  const queue = (conversationId: string) =>
    [...entries.values()]
      .filter((entry) => entry.message.conversationId === conversationId && !entry.busy && entry.state !== "failed")
      .sort((a, b) => Date.parse(a.message.createdAt) - Date.parse(b.message.createdAt));

  const tryLater = (pauseMs = PAUSES_MS[Math.min(pauses, PAUSES_MS.length - 1)]) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      pauses += 1;
      sendWaiting();
    }, pauseMs);
  };

  /** One try. Resolves to whether the next message should be tried now too. */
  const deliver = async (entry: Entry): Promise<boolean> => {
    const { id, conversationId, replyTo } = entry.message;
    entry.busy = true;

    const problem = await entry.ready;
    const result: SendResult = problem
      ? { kind: "refused", reason: problem }
      : await sendMessage(entry.message, {
          onUploading: () => {
            if (entry.state === "waiting" && entries.has(id)) setState(entry, "sending");
          },
          onUploaded: (upload) => {
            entry.message = { ...entry.message, upload };
            keep(entry);
            return entries.has(id);
          },
        });

    entry.busy = false;

    if (result.kind === "sent") {
      drop(entry);
      if (stopped) return false;

      const reply = replyTo && !result.message.replyTo ? { replyTo } : {};
      options.replace(conversationId, localMessageId(id), { ...result.message, ...reply });
      // The connection works: the other chats needn't wait any longer.
      pauses = 0;
      sendWaiting();
      return true;
    }

    // The app closed, or it was deleted meanwhile.
    if (stopped || !entries.has(id)) return !stopped;

    if (result.kind === "refused") {
      entry.message = { ...entry.message, upload: undefined, refused: true };
      if (!problem) keep(entry);
      setState(entry, "failed");
      options.onRefused(result.reason);
      return true;
    }

    queue(conversationId).forEach((waiting) => setState(waiting, "waiting"));
    if (result.kind === "signed-out") options.onSignedOut();
    else tryLater(result.retryAfterMs);
    return false;
  };

  const sendChat = async (conversationId: string) => {
    if (busyChats.has(conversationId)) return;
    busyChats.add(conversationId);

    let next: Entry | undefined = queue(conversationId)[0];
    while (next && !stopped && (await deliver(next))) next = queue(conversationId)[0];

    busyChats.delete(conversationId);
  };

  function sendWaiting() {
    if (stopped) return;
    clearTimeout(timer);

    const chats = new Set<string>();

    for (const entry of entries.values()) {
      if (entry.busy || entry.state === "failed") continue;
      if (Date.now() - entry.askedAt > BY_ITSELF_MS) setState(entry, "failed");
      else chats.add(entry.message.conversationId);
    }

    chats.forEach((conversationId) => void sendChat(conversationId));
  }

  const find = (copyId: string) => entries.get(copyId.slice(LOCAL_MESSAGE_PREFIX.length));

  return {
    async start(id) {
      if (stopped || userId === id) return;
      userId = id;

      // Written before this was known.
      entries.forEach((entry) => void entry.ready.then((problem) => problem ?? keep(entry)));

      for (const message of await readUnsent(id)) {
        if (stopped) return;
        if (!entries.has(message.id)) add(message, message.refused ? "failed" : "waiting");
      }

      sendWaiting();
    },

    send(content) {
      if (stopped) return;

      // Those in line, and one that waits and is being tried again right now.
      const others = [...entries.values()].some(
        ({ message, state, busy }) =>
          message.conversationId === content.conversationId && (state === "waiting" || (state === "sending" && !busy)),
      );
      const entry = add({ ...content, id: crypto.randomUUID(), createdAt: new Date().toISOString() }, "sending");
      entry.ready = prepare(entry);

      if (others) sendWaiting();
      else void deliver(entry);
    },

    resend() {
      pauses = 0;
      sendWaiting();
    },

    retry(copyId) {
      const entry = find(copyId);
      if (!entry || entry.busy) return;

      entry.askedAt = Date.now();
      entry.message = { ...entry.message, refused: undefined };
      setState(entry, "sending");
      pauses = 0;
      sendWaiting();
    },

    discard(copyId) {
      const entry = find(copyId);
      if (!entry) return;

      drop(entry);
      options.remove(entry.message.conversationId, copyId);
    },

    discardChat(conversationId) {
      entries.forEach((entry) => {
        if (entry.message.conversationId === conversationId) drop(entry);
      });
    },

    stop() {
      stopped = true;
      clearTimeout(timer);
      entries.forEach(({ previewUrl }) => previewUrl && URL.revokeObjectURL(previewUrl));
    },
  };
}
