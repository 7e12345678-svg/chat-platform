import { describe, expect, it } from "vitest";

import {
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
  const pending = {
    id: "local-1",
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

  it("keeps failed copies and different texts", () => {
    const failed = { ...pending, status: "failed" as const };

    expect(upsertMessage([failed], saved)).toEqual([failed, saved]);
    expect(upsertMessage([pending], { ...saved, text: "Other" })).toHaveLength(2);
    // Someone else's message never replaces mine.
    expect(upsertMessage([pending], { ...saved, sender: "other" })).toHaveLength(2);
  });
});
