import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearOfflineData } from "@/lib/offline";

import { forgetUnsent, keepUnsent, readUnsent, type UnsentMessage } from "./unsent-store";

const ME = "11111111-1111-4111-8111-111111111111";
const DARA = "22222222-2222-4222-8222-222222222222";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const unsent = (id: string, more: Partial<UnsentMessage> = {}): UnsentMessage => ({
  id,
  userId: ME,
  conversationId: "c1",
  createdAt: minutesAgo(1),
  text: `Message ${id}`,
  ...more,
});

const idsOf = async (userId = ME) => (await readUnsent(userId)).map(({ id }) => id);

beforeEach(() => vi.stubGlobal("indexedDB", new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

describe("messages that aren't sent yet", () => {
  it("are still there the next time the app opens", async () => {
    const reply = { id: "m1", sender: "other" as const, senderId: DARA, text: "Where?" };
    await keepUnsent(unsent("a", { replyTo: reply }));

    expect(await readUnsent(ME)).toEqual([unsent("a", { replyTo: reply, createdAt: expect.any(String) as never })]);
  });

  it("keep their photo or file", async () => {
    const photo = new File(["the bytes of a photo"], "ផ្សារ.jpg", { type: "image/jpeg", lastModified: 5 });
    await keepUnsent(unsent("a", { text: "", file: photo }));

    const [kept] = await readUnsent(ME);
    expect(kept.file).toBeInstanceOf(File);
    expect(kept.file).toMatchObject({ name: "ផ្សារ.jpg", type: "image/jpeg", size: photo.size, lastModified: 5 });
    expect(new TextDecoder().decode(await kept.file!.arrayBuffer())).toBe("the bytes of a photo");
  });

  it("come back in the order they were written", async () => {
    await keepUnsent(unsent("second", { createdAt: minutesAgo(1) }));
    await keepUnsent(unsent("first", { createdAt: minutesAgo(2) }));

    expect(await idsOf()).toEqual(["first", "second"]);
  });

  it("are kept once, as they were last", async () => {
    await keepUnsent(unsent("a"));
    await keepUnsent(unsent("a", { refused: true }));

    expect(await readUnsent(ME)).toMatchObject([{ id: "a", refused: true }]);
  });

  it("are gone once they are sent, also when that was faster than keeping the file", async () => {
    void keepUnsent(unsent("a", { file: new File(["x".repeat(100_000)], "a.pdf", { type: "application/pdf" }) }));
    await forgetUnsent("a");

    expect(await idsOf()).toEqual([]);
  });

  it("are only given to the person who wrote them", async () => {
    await keepUnsent(unsent("mine"));
    await keepUnsent(unsent("theirs", { userId: DARA }));

    expect(await idsOf(ME)).toEqual(["mine"]);
    expect(await idsOf(DARA)).toEqual(["theirs"]);
  });

  it("don't stay for ever", async () => {
    await keepUnsent(unsent("old", { createdAt: minutesAgo(31 * 24 * 60) }));
    await keepUnsent(unsent("last-week", { createdAt: minutesAgo(7 * 24 * 60) }));

    expect(await idsOf()).toEqual(["last-week"]);
  });

  it("are wiped on sign-out, like everything personal", async () => {
    await keepUnsent(unsent("a"));
    await clearOfflineData();

    expect(await idsOf()).toEqual([]);
  });

  it.each([
    ["there is no such storage", undefined],
    ["the browser refuses it", { open: () => { throw new DOMException("denied", "SecurityError"); } }],
  ])("do no harm when %s", async (_why, storage) => {
    vi.stubGlobal("indexedDB", storage);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await keepUnsent(unsent("a"));
    await forgetUnsent("a");
    expect(await idsOf()).toEqual([]);
    await clearOfflineData();
    warn.mockRestore();
  });
});
