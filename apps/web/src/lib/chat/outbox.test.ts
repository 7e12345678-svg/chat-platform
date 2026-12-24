import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Message } from "@/components/layout/ChatArea";

const uploadToSignedUrl = vi.hoisted(() => vi.fn<(url: string, file: File) => Promise<void>>());
const shrinkPhoto = vi.hoisted(() => vi.fn<(file: File) => Promise<File>>());

vi.mock("@/lib/posts-client", async (original) => ({
  ...(await original<typeof import("@/lib/posts-client")>()),
  uploadToSignedUrl,
}));
vi.mock("@/lib/shrink-photo", () => ({ shrinkPhoto }));

import { replaceLocalMessage, upsertMessage } from "./messages";
import { createOutbox, type Outbox } from "./outbox";
import { readUnsent } from "./unsent-store";

const ME = "11111111-1111-4111-8111-111111111111";
const DARA = "22222222-2222-4222-8222-222222222222";

type Connection =
  | "good"
  /** Nothing gets through. */
  | "none"
  /** The server gets it, but its answer doesn't come back. */
  | "answers-lost"
  /** Requests hang. */
  | "silent";

/** What the server saved, in order. It takes each id once, like the real one. */
let saved: { id: string; conversationId: string; body: Record<string, unknown> }[];
let connection: Connection;
let refusal: { status: number; message: string; retryAfter?: number } | null;
let requests: string[];
let outboxes: Outbox[];
/** What is on screen, per chat. */
let screen: Record<string, Message[]>;
const onRefused = vi.fn();
const onSignedOut = vi.fn();

const answer = (status: number, body: object, headers = {}) => new Response(JSON.stringify(body), { status, headers });

async function server(url: string, init: RequestInit) {
  requests.push(url);
  if (connection === "none") throw new TypeError("Failed to fetch");
  if (connection === "silent") {
    await new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
  }
  if (refusal) {
    const { status, message, retryAfter } = refusal;
    return answer(status, { success: false, message }, retryAfter ? { "Retry-After": String(retryAfter) } : {});
  }

  const [, conversationId, what] = /conversations\/([^/]+)\/(\w+)$/.exec(url)!;
  const body = JSON.parse(String(init.body));
  if (what === "gif") return answer(201, { success: true, data: { path: `me/${conversationId}/${body.gifId}-gif.gif` } });
  if (what === "uploads") {
    return answer(200, { success: true, data: { path: `me/${conversationId}/${body.name}`, signedUrl: "https://storage.test/put" } });
  }

  if (!saved.some(({ id }) => id === body.id)) saved.push({ id: body.id, conversationId, body });
  if (connection === "answers-lost") throw new TypeError("Failed to fetch");

  const data = { id: body.id, sender: "me", senderId: ME, text: body.text, createdAt: new Date().toISOString(), status: "sent" };
  return answer(201, { success: true, data });
}

/** Let everything run that is under way, and `ms` pass. */
const pass = async (ms = 0) => {
  await vi.advanceTimersByTimeAsync(ms);
  // The browser's storage answers in its own time.
  for (let turn = 0; turn < 40; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  await vi.advanceTimersByTimeAsync(0);
};

/** The app opens. `closed()` is it being closed, with whatever was under way. */
function openApp() {
  screen = {};
  const outbox = createOutbox({
    show: (chat, copy) => (screen[chat] = upsertMessage(screen[chat] ?? [], copy)),
    replace: (chat, copyId, message) => (screen[chat] = replaceLocalMessage(screen[chat] ?? [], copyId, message)),
    remove: (chat, copyId) => (screen[chat] = (screen[chat] ?? []).filter(({ id }) => id !== copyId)),
    onRefused,
    onSignedOut,
  });
  outboxes.push(outbox);
  return outbox;
}

const texts = () => saved.map(({ body }) => body.text);
const shown = (chat = "c1") => (screen[chat] ?? []).map(({ text, status }) => `${text}: ${status}`);
const kept = async () => (await readUnsent(ME)).map(({ text }) => text);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-24T10:00:00Z"), toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("fetch", vi.fn(server));
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:photo", revokeObjectURL: () => undefined }));
  shrinkPhoto.mockReset().mockImplementation(async (file) => file);
  uploadToSignedUrl.mockReset().mockResolvedValue(undefined);
  onRefused.mockReset();
  onSignedOut.mockReset();
  saved = [];
  connection = "good";
  refusal = null;
  requests = [];
  outboxes = [];
});

afterEach(() => {
  outboxes.forEach((outbox) => outbox.stop());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("sending a message", () => {
  it("shows it at once; the saved one takes its place", async () => {
    const outbox = openApp();
    void outbox.start(ME);
    outbox.send({ conversationId: "c1", text: "Hello" });

    expect(shown()).toEqual(["Hello: sending"]);
    await pass();
    expect(shown()).toEqual(["Hello: sent"]);
    expect(await kept()).toEqual([]);
  });

  it("sends stickers, GIFs, places and answers to a message the same way", async () => {
    const outbox = openApp();
    outbox.send({ conversationId: "c1", text: "", sticker: "🎉" });
    outbox.send({ conversationId: "c1", text: "", gifUrl: "https://media.tenor.com/a.gif" });
    outbox.send({ conversationId: "c1", text: "", location: { lat: 11.55, lng: 104.92 } });
    outbox.send({ conversationId: "c1", text: "Yes", replyTo: { id: "m1", sender: "other", text: "Coming?" } });

    expect(screen.c1).toMatchObject([
      { sticker: "🎉" },
      { gifUrl: "https://media.tenor.com/a.gif" },
      { location: { lat: 11.55, lng: 104.92 } },
      { replyTo: { id: "m1" } },
    ]);
    await pass();
    expect(saved.map(({ body }) => ({ ...body, id: "" }))).toEqual([
      { id: "", text: "", sticker: "🎉" },
      { id: "", text: "", gifUrl: "https://media.tenor.com/a.gif" },
      { id: "", text: "", location: { lat: 11.55, lng: 104.92 } },
      { id: "", text: "Yes", replyToId: "m1" },
    ]);
    // Kept when the server's answer leaves it out.
    expect(screen.c1[3].replyTo?.text).toBe("Coming?");
  });
});

describe("a weak connection", () => {
  it("never makes two messages of one whose answer got lost", async () => {
    const outbox = openApp();
    connection = "answers-lost";
    outbox.send({ conversationId: "c1", text: "Hello" });
    await pass();
    expect(shown()).toEqual(["Hello: waiting"]);

    connection = "good";
    await pass(3_000);

    expect(texts()).toEqual(["Hello"]);
    expect(shown()).toEqual(["Hello: sent"]);
    expect(onRefused).not.toHaveBeenCalled();
  });

  it("tries again by itself, less and less often", async () => {
    const outbox = openApp();
    connection = "none";
    outbox.send({ conversationId: "c1", text: "Hello" });
    await pass();

    const triesWithin = async (seconds: number) => {
      const before = requests.length;
      await pass(seconds * 1000);
      return requests.length - before;
    };
    expect(await triesWithin(3)).toBe(1);
    expect(await triesWithin(9)).toBe(0);
    expect(await triesWithin(1)).toBe(1);
    expect(await triesWithin(30)).toBe(1);
    // Then every half a minute, as long as it takes.
    expect(await triesWithin(30)).toBe(1);
    expect(await triesWithin(300)).toBe(10);
    expect(shown()).toEqual(["Hello: waiting"]);
  });

  it("sends at once when the connection is back", async () => {
    const outbox = openApp();
    connection = "none";
    outbox.send({ conversationId: "c1", text: "Hello" });
    await pass(60_000);

    connection = "good";
    outbox.resend();
    await pass();

    expect(shown()).toEqual(["Hello: sent"]);
  });

  it("gives up on a request that gets no answer, and asks again", async () => {
    const outbox = openApp();
    connection = "silent";
    outbox.send({ conversationId: "c1", text: "Hello" });
    await pass(29_000);
    expect(shown()).toEqual(["Hello: sending"]);

    await pass(1_000);
    expect(shown()).toEqual(["Hello: waiting"]);

    connection = "good";
    await pass(3_000);
    expect(shown()).toEqual(["Hello: sent"]);
  });

  it("takes an answer that isn't from our server (a hotel's sign-in page) for none", async () => {
    const outbox = openApp();
    vi.mocked(fetch).mockResolvedValueOnce(new Response("<html>Welcome to our Wi-Fi</html>", { status: 200 }));
    outbox.send({ conversationId: "c1", text: "Hello" });
    await pass();
    expect(shown()).toEqual(["Hello: waiting"]);

    await pass(3_000);
    expect(shown()).toEqual(["Hello: sent"]);
  });

  it("keeps the order in which they were written", async () => {
    const outbox = openApp();
    connection = "none";
    outbox.send({ conversationId: "c1", text: "1" });
    await pass(100);
    outbox.send({ conversationId: "c1", text: "2" });
    outbox.send({ conversationId: "c2", text: "elsewhere" });
    await pass(100);

    connection = "good";
    // Written while others still wait: it goes behind them.
    outbox.send({ conversationId: "c1", text: "3" });
    await pass(30_000);

    expect(saved.filter(({ conversationId }) => conversationId === "c1").map(({ body }) => body.text)).toEqual(["1", "2", "3"]);
    expect(texts()).toContain("elsewhere");
    expect(shown()).toEqual(["1: sent", "2: sent", "3: sent"]);
  });

  it("keeps the order also when the one before is being tried again at that moment", async () => {
    const outbox = openApp();
    connection = "none";
    outbox.send({ conversationId: "c1", text: "1" });
    await pass();
    connection = "silent";
    await pass(3_000);

    connection = "good";
    outbox.send({ conversationId: "c1", text: "2" });
    await pass(60_000);

    expect(texts()).toEqual(["1", "2"]);
    expect(shown()).toEqual(["1: sent", "2: sent"]);
  });

  it("asks once for all of a chat while there is no connection", async () => {
    const outbox = openApp();
    connection = "none";
    ["1", "2", "3"].forEach((text) => outbox.send({ conversationId: "c1", text }));
    await pass();
    requests.length = 0;

    await pass(3_000);
    expect(requests).toHaveLength(1);
    expect(shown()).toEqual(["1: waiting", "2: waiting", "3: waiting"]);
  });

  it("waits as long as the server asks for after too many at once", async () => {
    const outbox = openApp();
    refusal = { status: 429, message: "Too many requests", retryAfter: 9 };
    outbox.send({ conversationId: "c1", text: "Hello" });
    await pass(8_000);
    expect(requests).toHaveLength(1);
    expect(shown()).toEqual(["Hello: waiting"]);

    refusal = null;
    await pass(1_000);
    expect(shown()).toEqual(["Hello: sent"]);
    expect(onRefused).not.toHaveBeenCalled();
  });

  it("tries now on a tap, and shows that it does", async () => {
    const outbox = openApp();
    connection = "none";
    outbox.send({ conversationId: "c1", text: "1" });
    outbox.send({ conversationId: "c1", text: "2" });
    await pass(60_000);

    connection = "silent";
    outbox.retry(screen.c1[1].id);
    await pass();
    expect(shown()).toEqual(["1: waiting", "2: sending"]);
    // The one before it got no answer: this one waits again too.
    await pass(30_000);
    expect(shown()).toEqual(["1: waiting", "2: waiting"]);

    connection = "good";
    outbox.retry(screen.c1[1].id);
    await pass();
    expect(texts()).toEqual(["1", "2"]);
  });
});

describe("closing the app before a message got through", () => {
  const closeAndOpen = () => {
    outboxes.at(-1)!.stop();
    return openApp();
  };

  it("shows it again the next time, and sends it", async () => {
    connection = "none";
    const outbox = openApp();
    void outbox.start(ME);
    outbox.send({ conversationId: "c1", text: "Hello", replyTo: { id: "m1", sender: "other", text: "Hi" } });
    await pass();

    const next = closeAndOpen();
    void next.start(ME);
    await pass();
    expect(shown()).toEqual(["Hello: waiting"]);
    expect(screen.c1[0].replyTo?.text).toBe("Hi");

    connection = "good";
    next.resend();
    await pass();
    expect(shown()).toEqual(["Hello: sent"]);
    expect(await kept()).toEqual([]);
  });

  it("doesn't send it twice when it did get through", async () => {
    connection = "answers-lost";
    const outbox = openApp();
    void outbox.start(ME);
    outbox.send({ conversationId: "c1", text: "Hello" });
    await pass();

    connection = "good";
    void closeAndOpen().start(ME);
    await pass();

    expect(texts()).toEqual(["Hello"]);
    expect(shown()).toEqual(["Hello: sent"]);
  });

  it("keeps one that was written before it was known who is signed in", async () => {
    connection = "none";
    const outbox = openApp();
    outbox.send({ conversationId: "c1", text: "Quick" });
    await pass();
    void outbox.start(ME);
    await pass();

    expect(await kept()).toEqual(["Quick"]);
    expect(shown()).toEqual(["Quick: waiting"]);
  });

  it("only shows it to the person who wrote it", async () => {
    connection = "none";
    const outbox = openApp();
    void outbox.start(ME);
    outbox.send({ conversationId: "c1", text: "Hello" });
    await pass();

    connection = "good";
    void closeAndOpen().start(DARA);
    await pass();

    expect(shown()).toEqual([]);
    expect(saved).toEqual([]);
  });

  it("asks first when it is more than a day old", async () => {
    connection = "none";
    const outbox = openApp();
    void outbox.start(ME);
    outbox.send({ conversationId: "c1", text: "I'm on my way" });
    await pass();
    outbox.stop();

    connection = "good";
    vi.setSystemTime(new Date("2026-12-26T10:00:00Z"));
    const next = openApp();
    void next.start(ME);
    await pass(60_000);
    expect(shown()).toEqual(["I'm on my way: failed"]);
    expect(saved).toEqual([]);

    next.retry(screen.c1[0].id);
    await pass();
    expect(shown()).toEqual(["I'm on my way: sent"]);
  });

  it("sends nothing more after it closed", async () => {
    connection = "none";
    const outbox = openApp();
    outbox.send({ conversationId: "c1", text: "Hello" });
    await pass();
    outbox.stop();

    connection = "good";
    outbox.resend();
    await pass(120_000);
    expect(saved).toEqual([]);
  });
});

describe("a photo or file", () => {
  const photo = () => new File(["straight from the camera"], "camera.jpg", { type: "image/jpeg" });

  it("is shown at once and made smaller before it goes", async () => {
    const small = new File(["small"], "camera.jpg", { type: "image/jpeg" });
    shrinkPhoto.mockResolvedValue(small);
    const outbox = openApp();
    outbox.send({ conversationId: "c1", text: "Look", file: photo() });
    expect(screen.c1).toMatchObject([{ text: "Look", imageUrl: "blob:photo", status: "sending" }]);

    await pass();
    expect(uploadToSignedUrl.mock.calls).toEqual([["https://storage.test/put", small]]);
    expect(saved[0].body).toEqual({ id: saved[0].id, text: "Look", imagePath: "me/c1/camera.jpg" });
  });

  it("sends a voice message with its length", async () => {
    const outbox = openApp();
    outbox.send({ conversationId: "c1", text: "", file: new File(["…"], "voice.webm", { type: "audio/webm" }), voiceDurationMs: 1234.5 });
    expect(screen.c1[0].file).toEqual({ name: "voice.webm", size: 3, type: "audio/webm", url: null, voiceDurationMs: 1234.5 });

    await pass();
    expect(saved[0].body).toMatchObject({
      file: { path: "me/c1/voice.webm", name: "voice.webm", size: 3, type: "audio/webm" },
      voiceDurationMs: 1235,
    });
  });

  it("isn't uploaded a second time when only the message didn't get through", async () => {
    connection = "answers-lost";
    const outbox = openApp();
    void outbox.start(ME);
    outbox.send({ conversationId: "c1", text: "", file: photo() });
    await pass();
    outbox.stop();

    connection = "good";
    void openApp().start(ME);
    await pass();

    expect(uploadToSignedUrl).toHaveBeenCalledTimes(1);
    expect(shrinkPhoto).toHaveBeenCalledTimes(1);
    expect(saved).toHaveLength(1);
    expect(shown()).toEqual([": sent"]);
  });

  it("can be one of my GIFs: copied into the chat once", async () => {
    connection = "answers-lost";
    const outbox = openApp();
    outbox.send({ conversationId: "c1", text: "", myGif: { id: "wave", url: "https://storage.test/wave.gif" } });
    expect(screen.c1).toMatchObject([{ imageUrl: "https://storage.test/wave.gif", status: "sending" }]);
    await pass();
    expect(shown()).toEqual([": waiting"]);

    connection = "good";
    await pass(3_000);
    expect(requests.filter((url) => url.endsWith("/gif"))).toHaveLength(1);
    expect(saved.map(({ body }) => body.imagePath)).toEqual(["me/c1/wave-gif.gif"]);
    expect(shown()).toEqual([": sent"]);
  });

  it("survives closing the app before the upload", async () => {
    connection = "none";
    const outbox = openApp();
    void outbox.start(ME);
    outbox.send({ conversationId: "c1", text: "", file: photo() });
    await pass();
    outbox.stop();

    connection = "good";
    void openApp().start(ME);
    await pass();

    const [, uploaded] = uploadToSignedUrl.mock.calls[0];
    expect(uploaded).toMatchObject({ name: "camera.jpg", type: "image/jpeg" });
    expect(new TextDecoder().decode(await uploaded.arrayBuffer())).toBe("straight from the camera");
    expect(saved).toHaveLength(1);
  });

  it("waits when the connection broke during the upload", async () => {
    uploadToSignedUrl.mockRejectedValueOnce(new TypeError("Upload failed"));
    const outbox = openApp();
    outbox.send({ conversationId: "c1", text: "", file: photo() });
    await pass();
    expect(shown()).toEqual([": waiting"]);

    await pass(3_000);
    expect(shown()).toEqual([": sent"]);
  });

  describe("that waited and is being uploaded now", () => {
    /** `end` finishes the upload, or breaks it with an error. */
    const uploading = async () => {
      connection = "none";
      const outbox = openApp();
      void outbox.start(ME);
      outbox.send({ conversationId: "c1", text: "Look", file: photo() });
      await pass();
      expect(shown()).toEqual(["Look: waiting"]);

      let end: (error?: Error) => void = () => undefined;
      uploadToSignedUrl.mockReturnValueOnce(new Promise((resolve, reject) => (end = (error) => (error ? reject(error) : resolve()))));
      connection = "good";
      outbox.resend();
      await pass();
      return { outbox, end };
    };

    it("no longer says that it waits for a connection", async () => {
      const { end } = await uploading();
      expect(shown()).toEqual(["Look: sending"]);

      end(new TypeError("Upload failed"));
      await pass();
      expect(shown()).toEqual(["Look: waiting"]);

      await pass(3_000);
      expect(shown()).toEqual(["Look: sent"]);
    });

    it("doesn't hold up what I write meanwhile", async () => {
      const { outbox, end } = await uploading();
      outbox.send({ conversationId: "c1", text: "Hello" });
      await pass();
      expect(texts()).toEqual(["Hello"]);

      end();
      await pass();
      expect(texts()).toEqual(["Hello", "Look"]);
    });

    it("isn't sent anymore when I delete it", async () => {
      const { outbox, end } = await uploading();
      outbox.discard(screen.c1[0].id);
      end();
      await pass(60_000);

      expect(saved).toEqual([]);
      expect(shown()).toEqual([]);
      expect(await kept()).toEqual([]);
    });
  });

  it("says so when it is too big, and keeps none of it", async () => {
    const big = Object.defineProperty(new File(["x"], "film.mp4", { type: "video/mp4" }), "size", { value: 11 * 1024 * 1024 });
    const outbox = openApp();
    void outbox.start(ME);
    outbox.send({ conversationId: "c1", text: "", file: big });
    await pass();

    expect(onRefused).toHaveBeenCalledWith("Files must be 10 MB or smaller");
    expect(shown()).toEqual([": failed"]);
    expect(requests).toEqual([]);
    expect(await kept()).toEqual([]);
  });
});

describe("a message the server refuses", () => {
  const refuse = async () => {
    refusal = { status: 403, message: "You can't message this person." };
    const outbox = openApp();
    void outbox.start(ME);
    outbox.send({ conversationId: "c1", text: "Hello" });
    await pass();
    return outbox;
  };

  it("says why, and doesn't try again by itself, also not after a restart", async () => {
    const outbox = await refuse();
    expect(onRefused).toHaveBeenCalledWith("You can't message this person.");
    expect(shown()).toEqual(["Hello: failed"]);

    outbox.resend();
    await pass(120_000);
    outbox.stop();
    void openApp().start(ME);
    await pass(120_000);

    expect(requests).toHaveLength(1);
    expect(shown()).toEqual(["Hello: failed"]);
  });

  it("doesn't hold up the others", async () => {
    connection = "none";
    const outbox = openApp();
    outbox.send({ conversationId: "c1", text: "refused" });
    outbox.send({ conversationId: "c1", text: "fine" });
    await pass();

    connection = "good";
    vi.mocked(fetch).mockResolvedValueOnce(answer(400, { success: false, message: "Invalid reply" }));
    await pass(3_000);
    expect(shown()).toEqual(["refused: failed", "fine: sent"]);
  });

  it("is sent again on a tap", async () => {
    const outbox = await refuse();
    refusal = null;
    outbox.retry(screen.c1[0].id);
    expect(shown()).toEqual(["Hello: sending"]);

    await pass();
    expect(shown()).toEqual(["Hello: sent"]);
  });

  it("uploads its file again on a tap: maybe that was the problem", async () => {
    const outbox = openApp();
    vi.mocked(fetch)
      .mockImplementationOnce(server as typeof fetch)
      .mockResolvedValueOnce(answer(400, { success: false, message: "The upload did not finish. Try again." }));
    outbox.send({ conversationId: "c1", text: "", file: new File(["x"], "a.pdf", { type: "application/pdf" }) });
    await pass();
    expect(shown()).toEqual([": failed"]);

    outbox.retry(screen.c1[0].id);
    await pass();
    expect(uploadToSignedUrl).toHaveBeenCalledTimes(2);
    expect(shown()).toEqual([": sent"]);
  });

  it("goes to the sign-in page when the session is over", async () => {
    refusal = { status: 401, message: "Authentication required" };
    openApp().send({ conversationId: "c1", text: "Hello" });
    await pass(60_000);

    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(onRefused).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
  });
});

describe("deciding not to send it", () => {
  it("takes it off the screen and out of the browser", async () => {
    connection = "none";
    const outbox = openApp();
    void outbox.start(ME);
    outbox.send({ conversationId: "c1", text: "Never mind" });
    outbox.send({ conversationId: "c1", text: "Hello" });
    await pass();
    outbox.discard(screen.c1[0].id);
    expect(shown()).toEqual(["Hello: waiting"]);

    connection = "good";
    await pass(3_000);
    expect(texts()).toEqual(["Hello"]);
    expect(await kept()).toEqual([]);
  });

  it("shows it as sent when it was on its way already", async () => {
    connection = "none";
    const outbox = openApp();
    outbox.send({ conversationId: "c1", text: "Too late" });
    await pass();

    connection = "good";
    outbox.resend();
    outbox.discard(screen.c1[0].id);
    expect(shown()).toEqual([]);
    await pass();
    expect(shown()).toEqual(["Too late: sent"]);
  });

  it("forgets what waits in a chat I left", async () => {
    connection = "none";
    const outbox = openApp();
    void outbox.start(ME);
    outbox.send({ conversationId: "c1", text: "Bye" });
    outbox.send({ conversationId: "c2", text: "Hello" });
    await pass();
    outbox.discardChat("c1");

    connection = "good";
    await pass(3_000);
    expect(texts()).toEqual(["Hello"]);
  });
});
