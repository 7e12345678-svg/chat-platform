// ==========================================================
// Message Read / Seen Status
// ==========================================================

export type MessageReadStatus =
  | "sent"
  | "delivered"
  | "read";

interface MessageWithStatus {
  id: string;
  sender?: "me" | "other";
  /** sending / failed: my own message, not saved yet. */
  status?: MessageReadStatus | "sending" | "waiting" | "failed";
}

// ----------------------------------------------------------
// Mark a message as read
// ----------------------------------------------------------
export function markMessageAsRead(
  message: MessageWithStatus,
): MessageWithStatus {
  return {
    ...message,
    status: "read",
  };
}

// ----------------------------------------------------------
// Mark several messages of a chat as read
//
// Gives the same list back when nothing changes, so the chat
// isn't drawn again for nothing.
// ----------------------------------------------------------
export function markMessagesAsRead<T extends MessageWithStatus>(
  messages: T[],
  messageIds: string[],
): T[] {
  const ids = new Set(messageIds);
  const becomesRead = (message: T) =>
    ids.has(message.id) && !isMessageRead(message);

  return messages.some(becomesRead)
    ? messages.map((message) =>
        becomesRead(message)
          ? { ...message, status: "read" as const }
          : message,
      )
    : messages;
}

// ----------------------------------------------------------
// Check whether a message has been read
// ----------------------------------------------------------
export function isMessageRead(
  message: MessageWithStatus,
): boolean {
  return message.status === "read";
}

  export function getUnreadIncomingMessageIds(
  messages: MessageWithStatus[],
): string[] {
  return messages
    .filter(
      (message) =>
        message.sender === "other" &&
        (message.status === "sent" ||
          message.status === "delivered"),
    )
    .map((message) => message.id);
}