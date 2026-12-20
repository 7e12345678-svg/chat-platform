import { describe, expect, it } from "vitest";
import {
  markMessageAsRead,
  markMessagesAsRead,
  isMessageRead,
  getUnreadIncomingMessageIds,
} from "@/lib/chat/read-status";

describe("read-status", () => {
  it("marks a message as read", () => {
    const message = {
      id: "message-1",
      status: "delivered" as const,
    };

    const result = markMessageAsRead(message);

    expect(result).toEqual({
      ...message,
      status: "read",
    });
  });

  it("detects a read message", () => {
    expect(
      isMessageRead({
        id: "message-1",
        status: "read",
      }),
    ).toBe(true);
  });

  it("detects an unread message", () => {
    expect(
      isMessageRead({
        id: "message-1",
        status: "delivered",
      }),
    ).toBe(false);
  });
});

 it("gets unread incoming message ids", () => {
  const messages = [
    {
      id: "message-1",
      sender: "other" as const,
      status: "sent" as const,
    },
    {
      id: "message-2",
      sender: "other" as const,
      status: "read" as const,
    },
    {
      id: "message-3",
      sender: "me" as const,
      status: "sent" as const,
    },
    {
      id: "message-4",
      sender: "other" as const,
      status: "delivered" as const,
    },
  ];

  const result = getUnreadIncomingMessageIds(messages);

  expect(result).toEqual([
    "message-1",
    "message-4",
  ]);
});

describe("markMessagesAsRead", () => {
  const messages = [
    { id: "message-1", status: "delivered" as const, text: "One" },
    { id: "message-2", status: "sent" as const, text: "Two" },
    { id: "message-3", status: "read" as const, text: "Three" },
  ];

  it("changes only the messages that were read", () => {
    const result = markMessagesAsRead(messages, ["message-1", "message-3"]);

    expect(result.map((message) => message.status)).toEqual(["read", "sent", "read"]);
    expect(result[0].text).toBe("One");
    // The others stay the same objects: they aren't drawn again.
    expect(result[1]).toBe(messages[1]);
    expect(result[2]).toBe(messages[2]);
  });

  it("gives the same list back when nothing changes", () => {
    expect(markMessagesAsRead(messages, ["message-3", "gone"])).toBe(messages);
  });
});
