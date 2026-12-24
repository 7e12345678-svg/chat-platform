import { describe, expect, it } from "vitest";

import {
  addNewestPage,
  replaceWithPage,
  replaceLocalMessage,
  appendMessage,
  describeMessageForPreview,
  isPendingMessage,
  mapRealtimeMessage,
  needsHydration,
  upsertMessage,
} from "../messages";

describe("appendMessage", () => {
  const existingMessage = {
    id: "message-1",
    sender: "me" as const,
    text: "Hello",
    time: "3:00 PM",
    status: "sent" as const,
  };

  it("appends a new message", () => {
    const result = appendMessage([], existingMessage);

    expect(result).toEqual([existingMessage]);
  });

  it("does not append a duplicate message", () => {
    const result = appendMessage(
      [existingMessage],
      existingMessage,
    );

    expect(result).toEqual([existingMessage]);
  });
});

describe("upsertMessage", () => {
  const existingMessage = {
    id: "message-1",
    sender: "me" as const,
    text: "Hello",
    time: "3:00 PM",
    status: "sent" as const,
  };

  it("updates an existing message", () => {
    const updatedMessage = {
      ...existingMessage,
      status: "read" as const,
    };

    const result = upsertMessage(
      [existingMessage],
      updatedMessage,
    );

    expect(result).toEqual([updatedMessage]);
  });

  it("adds a message when it does not exist", () => {
    const newMessage = {
      id: "message-2",
      sender: "other" as const,
      text: "New message",
      time: "3:01 PM",
      status: "sent" as const,
    };

    const result = upsertMessage(
      [existingMessage],
      newMessage,
    );

    expect(result).toEqual([
      existingMessage,
      newMessage,
    ]);
  });
});

describe("mapRealtimeMessage", () => {
  it("maps a database message to frontend Message format", () => {
    const result = mapRealtimeMessage({
      id: "message-2",
      conversation_id: "sopheak",
      sender_id: "user-2",
      content: "Hello realtime",
      status: "sent",
      created_at: "2026-09-17T08:15:00.000Z",
    });

    expect(result).toEqual({
      id: "message-2",
      sender: "other",
      senderId: "user-2",
      deleted: false,
      forwarded: false,
      pinnedAt: null,
      mentions: [],
      sticker: null,
      gifUrl: null,
      text: "Hello realtime",
      time: expect.any(String),
      createdAt: "2026-09-17T08:15:00.000Z",
      status: "sent",
    });
  });

  it("maps sender_id me to me", () => {
    const result = mapRealtimeMessage({
      id: "message-3",
      conversation_id: "sopheak",
      sender_id: "me",
      content: "My message",
      status: "sent",
      created_at: "2026-09-17T08:20:00.000Z",
    });

    expect(result.sender).toBe("me");
  });
});

it("maps the current user's realtime message to me using user id", () => {
  const message = {
    id: "msg-uuid-1",
    conversation_id: "sopheak",
    sender_id: "user-123",
    content: "Hello realtime",
    status: "sent" as const,
    created_at: "2026-09-21T04:00:00.000Z",
  };

  const result = mapRealtimeMessage(
    message,
    "user-123",
  );

  expect(result.sender).toBe("me");
});

describe("upsertMessage keeps loaded fields", () => {
  it("keeps the signed imageUrl when a realtime update has none", () => {
    const loaded = {
      id: "message-3",
      sender: "me" as const,
      text: "",
      time: "10:00 AM",
      imageUrl: "https://example.com/signed.png",
      status: "sent" as const,
    };

    const realtimeUpdate = mapRealtimeMessage({
      id: "message-3",
      conversation_id: "conversation-1",
      sender_id: "user-1",
      content: null,
      status: "read",
      created_at: "2026-09-17T10:00:00.000Z",
    });

    const [result] = upsertMessage([loaded], realtimeUpdate);

    expect(result.status).toBe("read");
    expect(result.imageUrl).toBe("https://example.com/signed.png");
  });
});

describe("deleted and attachment messages", () => {
  it("maps a deleted realtime row to an empty deleted message", () => {
    const result = mapRealtimeMessage({
      id: "m1",
      conversation_id: "c1",
      sender_id: "user-2",
      content: null,
      status: "sent",
      created_at: "2026-12-21T10:00:00Z",
      deleted_at: "2026-12-21T10:05:00Z",
    });

    expect(result).toMatchObject({ deleted: true, text: "", imageUrl: null, file: null });
  });

  it("clears image, file and reply when a loaded message is deleted", () => {
    const loaded = [
      {
        id: "m1",
        sender: "other" as const,
        text: "hi",
        time: "10:00",
        imageUrl: "https://signed/a.png",
        file: { name: "a.pdf", size: 1, type: "application/pdf", url: "https://x" },
        replyTo: { id: "m0", sender: "me" as const, text: "q" },
      },
    ];

    const [updated] = upsertMessage(loaded, {
      id: "m1",
      sender: "other",
      text: "",
      time: "10:00",
      deleted: true,
      imageUrl: null,
      file: null,
    });

    expect(updated).toMatchObject({ deleted: true, text: "", imageUrl: null, file: null });
    expect(updated.replyTo).toBeUndefined();
  });

  it("keeps the signed file URL on a status update", () => {
    const file = { name: "a.pdf", size: 1, type: "application/pdf", url: "https://x" };
    const [updated] = upsertMessage(
      [{ id: "m1", sender: "me" as const, text: "", time: "10:00", file }],
      { id: "m1", sender: "me", text: "", time: "10:00", status: "read" },
    );

    expect(updated.file).toEqual(file);
  });

  it("asks to re-read rows with attachments or replies", () => {
    const base = {
      id: "m1",
      conversation_id: "c1",
      sender_id: "u",
      content: "x",
      status: "sent" as const,
      created_at: "2026-12-21T10:00:00Z",
    };

    expect(needsHydration(base)).toBe(false);
    expect(needsHydration({ ...base, file_path: "u/c1/a.pdf" })).toBe(true);
    expect(needsHydration({ ...base, reply_to_id: "m0" })).toBe(true);
    expect(needsHydration({ ...base, image_url: "a.png", deleted_at: "x" })).toBe(false);
    expect(needsHydration({ ...base, has_poll: true })).toBe(true);
  });

  it("maps stickers, GIFs and polls with a preview summary", () => {
    const base = {
      id: "m1",
      conversation_id: "c1",
      sender_id: "u",
      status: "sent" as const,
      created_at: "2026-12-21T10:00:00Z",
    };

    const sticker = mapRealtimeMessage({ ...base, content: "🎉", sticker: "🎉" });
    expect(sticker).toMatchObject({ text: "", sticker: "🎉", summary: "🎉" });

    const poll = mapRealtimeMessage({ ...base, content: "📊 Lunch?", has_poll: true });
    expect(poll.text).toBe("");
    expect(describeMessageForPreview(poll)).toBe("📊 Lunch?");

    expect(describeMessageForPreview({ ...poll, summary: undefined, text: "**hi** there" })).toBe("hi there");
  });

  it("calls a sent .gif image a GIF, other images a photo", () => {
    const base = { id: "m2", senderId: "u", text: "", createdAt: "2026-12-22T10:00:00Z" };

    expect(
      describeMessageForPreview({ ...base, imageUrl: "https://x.supabase.co/storage/v1/object/sign/message-images/u/c/a-gif.gif?token=t" } as never),
    ).toBe("GIF");
    expect(
      describeMessageForPreview({ ...base, imageUrl: "https://x.supabase.co/storage/v1/object/sign/message-images/u/c/a.jpg?token=t" } as never),
    ).toBe("📷 Photo");
  });

  it("turns a theme change into a quiet event line", () => {
    const base = {
      id: "m2",
      conversation_id: "c1",
      sender_id: "u",
      status: "read" as const,
      created_at: "2026-12-22T10:00:00Z",
    };

    const changed = mapRealtimeMessage({ ...base, content: "changed the theme", call_info: { event: "theme", theme: "ocean" } });
    expect(changed).toMatchObject({ text: "", event: { type: "theme", theme: "ocean" } });
    expect(changed.callInfo).toBeUndefined();
    expect(describeMessageForPreview(changed)).toBe("🎨 changed the theme");

    const reset = mapRealtimeMessage({ ...base, content: "reset the theme", call_info: { event: "theme", theme: null } });
    expect(describeMessageForPreview(reset)).toBe("🎨 reset the theme");
  });

  it("keeps a loaded poll when a realtime update has none", () => {
    const poll = {
      id: "p1",
      question: "Q",
      options: [],
      allowMultiple: false,
      closed: false,
      createdBy: null,
      myVotes: [],
      totalVoters: 0,
    };
    const [updated] = upsertMessage(
      [{ id: "m1", sender: "me" as const, text: "", time: "10:00", poll }],
      { id: "m1", sender: "me", text: "", time: "10:00", status: "read" },
    );

    expect(updated.poll).toEqual(poll);
  });
});

describe("pending (sending) messages", () => {
  // A message has its id before it is sent; its copy on screen is "local-<id>".
  const pending = {
    id: "local-message-9",
    sender: "me" as const,
    text: "Hi there",
    time: "3:00 PM",
    status: "sending" as const,
  };
  const saved = { ...pending, id: "message-9", status: "sent" as const };

  it("knows local messages", () => {
    expect(isPendingMessage(pending)).toBe(true);
    expect(isPendingMessage(saved)).toBe(false);
  });

  it("replaces the sending copy when the saved message arrives first", () => {
    const other = { id: "message-1", sender: "other" as const, text: "Yo", time: "2:59 PM", status: "read" as const };

    expect(upsertMessage([other, pending], saved)).toEqual([other, saved]);
  });

  it.each(["failed", "waiting"] as const)("replaces a %s copy too: it was saved after all, only the answer got lost", (status) => {
    expect(upsertMessage([{ ...pending, status }], saved)).toEqual([saved]);
  });

  it("leaves it alone when another message says the same", () => {
    // From my other phone, or from someone else.
    expect(upsertMessage([pending], { ...saved, id: "message-10" })).toHaveLength(2);
    expect(upsertMessage([pending], { ...saved, id: "message-11", sender: "other" })).toHaveLength(2);
  });

  it("isn't shown again next to the saved message", () => {
    expect(upsertMessage([saved], pending)).toEqual([saved]);
    expect(upsertMessage([], pending)).toEqual([pending]);
  });
});

describe("addNewestPage: the newest messages again, after a pause", () => {
  const message = (id: string, minute: number, text = id) => ({
    id,
    sender: "other" as const,
    text,
    time: "8:00 AM",
    createdAt: `2026-12-20T08:${String(minute).padStart(2, "0")}:00.000Z`,
  });
  const ids = (messages: { id: string }[] | null) => messages?.map(({ id }) => id);

  it("adds what was missed, and keeps older pages and what is still being sent", () => {
    const loaded = [message("old", 1), message("a", 10), message("b", 11), message("local-1", 12)];
    const page = [message("a", 10), message("b", 11, "edited"), message("c", 13)];

    const result = addNewestPage(loaded, page);
    expect(ids(result)).toEqual(["old", "a", "b", "c", "local-1"]);
    expect(result?.[2].text).toBe("edited");
  });

  it("keeps a message that came in while the page was loading", () => {
    expect(ids(addNewestPage([message("a", 10), message("d", 14)], [message("a", 10), message("c", 13)]))).toEqual(["a", "c", "d"]);
  });

  it("drops the copy of a message that was saved after all", () => {
    const loaded = [message("a", 10), message("local-b", 11), message("local-x", 12)];

    expect(ids(addNewestPage(loaded, [message("a", 10), message("b", 11)]))).toEqual(["a", "b", "local-x"]);
  });

  it("drops a message that is gone", () => {
    expect(ids(addNewestPage([message("a", 10), message("b", 11), message("c", 13)], [message("a", 10), message("c", 13)]))).toEqual(["a", "c"]);
  });

  it("says so when too much was missed for the two to connect", () => {
    expect(addNewestPage([message("old", 1)], [message("x", 30), message("y", 31)])).toBeNull();
    expect(addNewestPage([message("old", 1)], [])).toBeNull();
  });
});

describe("messages stay in the order they were sent", () => {
  const at = (id: string, second: number, more: object = {}) => ({
    id,
    sender: "other" as const,
    text: id,
    time: "8:00 AM",
    createdAt: `2026-12-20T08:00:${String(second).padStart(2, "0")}.000Z`,
    ...more,
  });
  const mine = (id: string, second: number, status: "sending" | "failed" | "sent" = "sending") =>
    at(id, second, { sender: "me" as const, status, text: id.replace("local-", "") });
  const ids = (messages: { id: string }[]) => messages.map(({ id }) => id);

  it("puts a photo that took longer to load before the text sent after it", () => {
    expect(ids(upsertMessage([at("a", 1), at("text", 3)], at("photo", 2)))).toEqual(["a", "photo", "text"]);
  });

  it("keeps the order of arrival for the same moment, or without a time", () => {
    expect(ids(upsertMessage([at("a", 1)], at("b", 1)))).toEqual(["a", "b"]);
    expect(ids(upsertMessage([at("a", 1)], at("b", 0, { createdAt: undefined })))).toEqual(["a", "b"]);
  });

  it("isn't confused by a sending copy, whose time is this device's clock", () => {
    expect(ids(upsertMessage([at("a", 1), mine("local-x", 0)], at("b", 2)))).toEqual(["a", "local-x", "b"]);
    expect(ids(upsertMessage([at("a", 1), mine("local-x", 59)], at("b", 2)))).toEqual(["a", "local-x", "b"]);
  });

  it("keeps two quick messages in order when the first one is saved", () => {
    const list = [at("a", 1), mine("local-1", 2), mine("local-2", 3)];

    expect(ids(replaceLocalMessage(list, "local-1", { ...mine("saved-1", 2, "sent"), text: "1" }))).toEqual(["a", "saved-1", "local-2"]);
  });

  it("moves my message behind one that was saved before it", () => {
    const list = [mine("local-1", 1), at("b", 2)];

    expect(ids(replaceLocalMessage(list, "local-1", mine("saved-1", 3, "sent")))).toEqual(["b", "saved-1"]);
  });

  it("shows my message once when Realtime was faster than the answer", () => {
    const saved = { ...mine("saved-1", 2, "sent"), text: "1" };
    const fromRealtime = upsertMessage([mine("local-saved-1", 2)], saved);

    expect(ids(fromRealtime)).toEqual(["saved-1"]);
    expect(ids(replaceLocalMessage(fromRealtime, "local-saved-1", saved))).toEqual(["saved-1"]);
  });

  describe("a message that turns out to be saved long ago", () => {
    const list = [at("b", 5), at("c", 6), mine("local-a", 9)];
    const saved = mine("a", 1, "sent");

    it("goes to its place when the whole chat is loaded", () => {
      expect(ids(replaceLocalMessage(list, "local-a", saved, { hasOlder: false }))).toEqual(["a", "b", "c"]);
    });

    it("waits for its page when older ones aren't loaded: a gap would hide those between", () => {
      expect(ids(replaceLocalMessage(list, "local-a", saved, { hasOlder: true }))).toEqual(["b", "c"]);
      expect(ids(replaceLocalMessage(list, "local-a", mine("a", 7, "sent"), { hasOlder: true }))).toEqual(["b", "c", "a"]);
      expect(ids(replaceLocalMessage([mine("local-a", 9)], "local-a", saved, { hasOlder: true }))).toEqual(["a"]);
    });
  });
});

describe("replaceWithPage: a chat's newest page takes the place of what was loaded", () => {
  const at = (id: string, minute: number) => ({
    id,
    sender: "other" as const,
    text: id,
    time: "8:00 AM",
    createdAt: `2026-12-20T08:${String(minute).padStart(2, "0")}:00.000Z`,
  });
  const ids = (messages: { id: string }[]) => messages.map(({ id }) => id);

  it("keeps a message that came in while the page was loading", () => {
    expect(ids(replaceWithPage([at("a", 1), at("new", 9)], [at("a", 1), at("b", 2)], new Set(["a"])))).toEqual(["a", "b", "new"]);
    expect(ids(replaceWithPage([at("new", 9)], [], new Set()))).toEqual(["new"]);
  });

  it("drops what was there before and isn't on the server's page", () => {
    expect(ids(replaceWithPage([at("gone", 9)], [at("a", 1)], new Set(["gone"])))).toEqual(["a"]);
  });

  it("drops an older page that doesn't connect to it", () => {
    expect(ids(replaceWithPage([at("old", 1)], [at("a", 5)], new Set()))).toEqual(["a"]);
  });

  it("keeps my messages that are still sending or not sent", () => {
    expect(ids(replaceWithPage([at("local-1", 3)], [at("a", 5)], new Set(["local-1"])))).toEqual(["a", "local-1"]);
  });

  it("drops the copy of a message that was saved after all", () => {
    expect(ids(replaceWithPage([at("local-a", 3)], [at("a", 5)], new Set(["local-a"])))).toEqual(["a"]);
  });
});
