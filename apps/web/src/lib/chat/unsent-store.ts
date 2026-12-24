import type { MessageReply } from "@/components/layout/ChatArea";
import type { MessageLocation } from "@/lib/chat/location";

/* ============================================================
 * MESSAGES THAT AREN'T SENT YET, KEPT IN THIS BROWSER
 *
 * So nothing is lost when the app closes before a message got
 * through. IndexedDB, because it can hold photos and files.
 *
 * Private like the chats themselves: each message belongs to the
 * person who wrote it, and clearOfflineData() wipes them all on
 * sign-out. Where nothing can be kept (private mode, no space
 * left) sending works the same, as long as the page is open.
 * ============================================================ */

/** Where a file is in storage, as POST .../messages wants to know it. */
export interface UploadedFile {
  path: string;
  name: string;
  size: number;
  type: string;
}

export interface UnsentMessage {
  /** The id it gets on the server, the same for every try. */
  id: string;
  userId: string;
  conversationId: string;
  /** ISO time it was written. */
  createdAt: string;
  text: string;
  replyTo?: MessageReply;
  sticker?: string;
  gifUrl?: string;
  location?: MessageLocation;
  /** One of my own GIFs. */
  myGif?: { id: string; url: string };
  file?: File;
  voiceDurationMs?: number;
  /** The file or GIF is in storage already: the next try doesn't do it again. */
  upload?: UploadedFile;
  /** The server said no: only sent again when asked to. */
  refused?: boolean;
}

/**
 * The bytes instead of the File: a phone may delete the photo a
 * File points to, and Safari can't always keep one.
 */
type KeptMessage = Omit<UnsentMessage, "file"> & {
  file?: { name: string; type: string; lastModified: number; bytes: ArrayBuffer };
};

const DATABASE = "chat-unsent";
const STORE = "messages";
const KEEP_MS = 30 * 24 * 60 * 60_000;

/** Opened for each use: iPhones break a connection while the app sleeps. */
function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function use<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await openDatabase();

  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

let last: Promise<unknown> = Promise.resolve();

/**
 * One after the other: a message is never kept after it was forgotten.
 * Never rejects; `otherwise` is the answer when it didn't work.
 */
function inOrder<T>(work: () => Promise<T>, otherwise: T): Promise<T> {
  if (typeof indexedDB === "undefined") return Promise.resolve(otherwise);

  const result = last.then(work).catch((error: unknown) => {
    console.warn("Unsent messages can't be kept in this browser:", error);
    return otherwise;
  });

  last = result;
  return result;
}

/** Keep a message, or what changed about it. */
export function keepUnsent({ file, ...message }: UnsentMessage): Promise<void> {
  return inOrder(async () => {
    const kept: KeptMessage = file
      ? { ...message, file: { name: file.name, type: file.type, lastModified: file.lastModified, bytes: await file.arrayBuffer() } }
      : message;

    await use("readwrite", (store) => store.put(kept));
  }, undefined);
}

export function forgetUnsent(id: string): Promise<void> {
  return inOrder(() => use("readwrite", (store) => store.delete(id)), undefined);
}

export function clearUnsent(): Promise<void> {
  return inOrder(() => use("readwrite", (store) => store.clear()), undefined);
}

/** This person's messages, oldest first. */
export async function readUnsent(userId: string): Promise<UnsentMessage[]> {
  const all = await inOrder(() => use<KeptMessage[]>("readonly", (store) => store.getAll()), []);
  const tooOld = ({ createdAt }: KeptMessage) => Date.now() - Date.parse(createdAt) > KEEP_MS;

  all.filter(tooOld).forEach(({ id }) => void forgetUnsent(id));

  return all
    .filter((message) => message.userId === userId && !tooOld(message))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .map(({ file, ...message }) =>
      file ? { ...message, file: new File([file.bytes], file.name, { type: file.type, lastModified: file.lastModified }) } : message,
    );
}
