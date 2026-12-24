import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ME = "11111111-1111-4111-8111-111111111111";
const DARA = "22222222-2222-4222-8222-222222222222";
const SOK = "33333333-3333-4333-8333-333333333333";

type Row = Record<string, unknown>;

/**
 * Realtime events the tests send by hand. New messages come through
 * the inbox; `open` (the chat on screen) only gets changes.
 */
const realtime = vi.hoisted(() => ({
  inbox: null as null | ((row: Row) => void),
  reconnected: null as null | (() => void),
  open: new Map<string, (row: Row) => void>(),
  typing: null as null | ((isTyping: boolean) => void),
}));
const playSound = vi.hoisted(() => vi.fn());
const uploadToSignedUrl = vi.hoisted(() => vi.fn<(url: string, file: File) => Promise<void>>(async () => undefined));
const shrinkPhoto = vi.hoisted(() => vi.fn(async (file: File) => file));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: () => ({
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }) },
  }),
}));
vi.mock("@/lib/chat/presence", () => ({
  getCurrentUserId: async () => ME,
  subscribeToOnlineUsers: () => ({ unsubscribe: () => undefined }),
}));
vi.mock("@/lib/chat/typing", () => ({
  broadcastTyping: async () => undefined,
  subscribeToTyping: (_conversationId: string, _userId: string, onTyping: (isTyping: boolean) => void) => {
    realtime.typing = onTyping;
    return { unsubscribe: () => undefined };
  },
}));
vi.mock("@/lib/chat/realtime", () => {
  const channel = () => ({ unsubscribe: () => undefined });
  return {
    subscribeToInbox: (onMessage: (row: Row) => void, onReconnect: () => void) => {
      realtime.inbox = onMessage;
      realtime.reconnected = onReconnect;
      return channel();
    },
    subscribeToMessages: (conversationId: string, onMessage: (row: Row) => void) => {
      realtime.open.set(conversationId, onMessage);
      return { unsubscribe: () => realtime.open.delete(conversationId) };
    },
    subscribeToFriendRequests: channel,
    subscribeToMembershipChanges: channel,
    subscribeToMemberReads: channel,
    subscribeToReactions: channel,
    subscribeToCallSignals: channel,
  };
});
vi.mock("@/lib/live/live-comments", () => ({
  subscribeToLiveComments: () => ({ unsubscribe: () => undefined }),
}));
vi.mock("@/lib/chat/notifications", async (original) => ({
  ...(await original<typeof import("@/lib/chat/notifications")>()),
  playNotificationSound: playSound,
  showDesktopNotification: vi.fn(),
}));

vi.mock("@/lib/posts-client", async (original) => ({
  ...(await original<typeof import("@/lib/posts-client")>()),
  uploadToSignedUrl,
}));

vi.mock("@/lib/shrink-photo", async (original) => ({
  ...(await original<typeof import("@/lib/shrink-photo")>()),
  shrinkPhoto,
}));

import { COMPANION_AVATAR, COMPANION_ID, COMPANION_NAME, COMPANION_USERNAME } from "@/lib/companion/shared";

import ChatApp from "./ChatApp";

const person = (id: string, name: string) => ({ id, username: name.toLowerCase(), displayName: name, avatarUrl: null });

const conversation = (id: string, userId: string, name: string, unreadCount: number) => ({
  id,
  name,
  fallback: name[0],
  online: false,
  kind: "direct",
  otherUser: person(userId, name),
  memberCount: 2,
  unreadCount,
  unreadMentions: 0,
  lastMessage: { id: `${id}-last`, text: `Hi from ${name}`, senderId: userId, isMine: false, createdAt: "2026-12-20T08:00:00.000Z" },
  updatedAt: "2026-12-20T08:00:00.000Z",
});

const json = (data: unknown, extra: object = {}) => new Response(JSON.stringify({ success: true, data, ...extra }), { status: 200 });

/** Answers of the fake server: a path ("GET /api/…") → reply. */
let replies: Record<string, (init?: RequestInit) => Response | Promise<Response>>;
const requests: string[] = [];
const bodies = new Map<string, BodyInit | null | undefined>();

function setScreen(size: "phone" | "desktop") {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("min-width") ? size === "desktop" : false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

beforeEach(() => {
  realtime.inbox = null;
  realtime.typing = null;
  realtime.open.clear();
  requests.length = 0;
  playSound.mockClear();
  Element.prototype.scrollIntoView = vi.fn();

  replies = {
    "GET /api/conversations": () => json([conversation("c1", DARA, "Dara", 3), conversation("c2", SOK, "Sok", 0)]),
    "GET /api/profile": () => json(person(ME, "Me")),
    "GET /api/friends": () => json({ friends: [], incoming: [], outgoing: [], blocked: [] }),
    "GET /api/stories": () => json({ mine: null, friends: [] }),
    "GET /api/stories/prefs": () => json({ mutedUserIds: [], hiddenFromUserIds: [] }),
    "GET /api/folders": () => json([]),
    "GET /api/stars": () => json([]),
    "GET /api/activity": () => new Response(JSON.stringify({ items: [], unreadCount: 0 }), { status: 200 }),
  };

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      requests.push(key);
      bodies.set(key, init?.body);
      return (replies[key] ?? (() => json([], { hasMore: false, pinned: [] })))(init);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const chatRow = (name: string) => screen.findByRole("button", { name: new RegExp(`Hi from ${name}`) });
const messageBoxes = () => screen.queryAllByRole("textbox", { name: "Message" });

describe("ChatApp on a phone", () => {
  beforeEach(() => setScreen("phone"));

  it("opens a chat at once, while its messages are still loading", async () => {
    // The server never answers: the screen must open anyway.
    replies["GET /api/conversations/c1/messages"] = () => new Promise<Response>(() => undefined);

    render(<ChatApp />);
    await userEvent.click(await chatRow("Dara"));

    expect(screen.getByRole("button", { name: "Back to conversations" })).toBeTruthy();
  });

  it("shows one chat screen, without a hidden desktop copy", async () => {
    render(<ChatApp />);
    await chatRow("Dara");
    expect(messageBoxes()).toHaveLength(0);

    await userEvent.click(await chatRow("Dara"));
    await waitFor(() => expect(messageBoxes()).toHaveLength(1));
  });

  it("leaves the newest chat unread until it is opened", async () => {
    render(<ChatApp />);
    const row = await chatRow("Dara");

    expect(row.textContent).toContain("3");
    expect(requests).not.toContain("POST /api/conversations/c1/read");

    await userEvent.click(row);
    expect(requests).toContain("POST /api/conversations/c1/read");
  });

  it("counts a message as unread after going back to the list", async () => {
    render(<ChatApp />);
    await userEvent.click(await chatRow("Sok"));
    await waitFor(() => expect(realtime.open.has("c2")).toBe(true));
    await userEvent.click(screen.getByRole("button", { name: "Back to conversations" }));

    const row = {
      id: "44444444-4444-4444-8444-444444444444",
      conversation_id: "c2",
      sender_id: SOK,
      content: "Are you there?",
      image_url: null,
      status: "sent",
      created_at: new Date().toISOString(),
    };
    requests.length = 0;

    act(() => realtime.inbox?.(row));

    const listRow = await screen.findByRole("button", { name: /Are you there\?/ });
    await waitFor(() => expect(listRow.textContent).toContain("1"));
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(requests).not.toContain("POST /api/conversations/c2/read");
    // It reached this phone, but wasn't read.
    expect(JSON.parse(String(bodies.get("PATCH /api/conversations/c2/messages")))).toEqual({ messageIds: [row.id], status: "delivered" });
  });
});

describe("ChatApp: messages that come in while a chat opens", () => {
  const row = (id: string, second: number, more: object = {}) => ({
    id,
    conversation_id: "c1",
    sender_id: DARA,
    content: `Message ${id}`,
    image_url: null,
    status: "sent",
    created_at: `2026-12-20T08:01:0${second}.000Z`,
    ...more,
  });
  const inChat = () => document.querySelector<HTMLElement>("[data-message-list]")!;

  beforeEach(() => setScreen("phone"));

  it("keeps one that arrives while the messages are loading", async () => {
    let answer!: (response: Response) => void;
    replies["GET /api/conversations/c1/messages"] = () => new Promise<Response>((resolve) => (answer = resolve));

    render(<ChatApp />);
    await userEvent.click(await chatRow("Dara"));
    await waitFor(() => expect(requests).toContain("GET /api/conversations/c1/messages"));
    act(() => realtime.inbox?.(row("new", 5)));

    // The server looked just before the message was saved.
    await act(async () => answer(json([{ id: "m1", sender: "other", senderId: DARA, text: "Message m1", createdAt: "2026-12-20T08:00:00.000Z", status: "read" }], { hasMore: false, pinned: [] })));

    expect(await within(inChat()).findByText("Message m1")).toBeTruthy();
    expect(within(inChat()).getByText("Message new")).toBeTruthy();
  });

  it("shows a photo before the text that was sent after it", async () => {
    let answer!: (response: Response) => void;
    replies["GET /api/conversations/c1/messages?ids=photo"] = () => new Promise<Response>((resolve) => (answer = resolve));

    render(<ChatApp />);
    await userEvent.click(await chatRow("Dara"));
    await screen.findByText("No messages yet");
    act(() => {
      realtime.inbox?.(row("photo", 1, { reply_to_id: "x" }));
      realtime.inbox?.(row("text", 2));
    });
    await within(inChat()).findByText("Message text");
    await act(async () => answer(json([{ id: "photo", sender: "other", senderId: DARA, text: "Message photo", createdAt: "2026-12-20T08:01:01.000Z", status: "sent" }])));

    await within(inChat()).findByText("Message photo");
    const text = inChat().textContent!;
    expect(text.indexOf("Message photo")).toBeLessThan(text.indexOf("Message text"));
  });

  it("counts one as unread when I left the chat before it was ready to show", async () => {
    let answer!: (response: Response) => void;
    replies["GET /api/conversations/c2/messages?ids=reply"] = () => new Promise<Response>((resolve) => (answer = resolve));

    render(<ChatApp />);
    await userEvent.click(await chatRow("Sok"));
    await screen.findByText("No messages yet");
    act(() => realtime.inbox?.(row("reply", 1, { conversation_id: "c2", sender_id: SOK, reply_to_id: "x" })));
    await userEvent.click(screen.getByRole("button", { name: "Back to conversations" }));
    await act(async () => answer(json([{ id: "reply", sender: "other", senderId: SOK, text: "Message reply", createdAt: "2026-12-20T08:01:01.000Z", status: "sent" }])));

    const listRow = await screen.findByRole("button", { name: /Message reply/ });
    await waitFor(() => expect(listRow.textContent).toContain("1"));
  });
});

describe("ChatApp: chat info on a phone (⋮)", () => {
  beforeEach(() => setScreen("phone"));

  it("opens the chat's info from ⋮ and closes it again", async () => {
    render(<ChatApp />);
    await userEvent.click(await chatRow("Dara"));

    expect(screen.queryByRole("heading", { name: "Conversation Info" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "More conversation options" }));
    expect(await screen.findByRole("heading", { name: "Conversation Info" })).toBeTruthy();
    // Block / report are reachable on a phone now.
    expect(screen.getByRole("button", { name: /Block/ })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Close conversation info" }));
    expect(screen.queryByRole("heading", { name: "Conversation Info" })).toBeNull();
  });

  it("closes the info when going back to the list", async () => {
    render(<ChatApp />);
    await userEvent.click(await chatRow("Dara"));
    await userEvent.click(screen.getByRole("button", { name: "More conversation options" }));
    await screen.findByRole("heading", { name: "Conversation Info" });

    await userEvent.click(screen.getByRole("button", { name: "Close conversation info" }));
    await userEvent.click(screen.getByRole("button", { name: "Back to conversations" }));
    await userEvent.click(await chatRow("Sok"));

    expect(screen.queryByRole("heading", { name: "Conversation Info" })).toBeNull();
  });
});

describe("ChatApp with a bad connection", () => {
  beforeEach(() => setScreen("phone"));

  it("offers to try again, instead of saying there are no chats", async () => {
    const works = replies["GET /api/conversations"];
    replies["GET /api/conversations"] = () => new Response(JSON.stringify({ success: false, message: "You're offline" }), { status: 503 });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    render(<ChatApp />);
    expect(await screen.findByText("Couldn't load your chats")).toBeTruthy();
    expect(screen.queryByText("No conversations yet")).toBeNull();
    error.mockRestore();

    replies["GET /api/conversations"] = works;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await chatRow("Dara");
    expect(screen.queryByText("Couldn't load your chats")).toBeNull();
  });

  it("shows the chats by itself once the connection is back", async () => {
    const works = replies["GET /api/conversations"];
    replies["GET /api/conversations"] = () => Promise.reject(new TypeError("Failed to fetch"));
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    render(<ChatApp />);
    await screen.findByText("Couldn't load your chats");
    error.mockRestore();

    replies["GET /api/conversations"] = works;
    act(() => void window.dispatchEvent(new Event("online")));
    await chatRow("Dara");
    expect(screen.queryByText("Couldn't load your chats")).toBeNull();
  });
});

describe("ChatApp sending on a weak connection", () => {
  const SEND = "POST /api/conversations/c1/messages";
  const inChat = () => within(document.querySelector<HTMLElement>("[data-message-list]")!);
  type Sent = { id: string; text: string; sticker?: string };
  /** Every request to send, also when its answer got lost. */
  let sent: Sent[];
  /** What the server has: each id once. */
  let saved: Map<string, Sent>;
  const works = (init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Sent;
    sent.push(body);
    if (!saved.has(body.id)) saved.set(body.id, { ...body, sender: "me", senderId: ME, createdAt: new Date().toISOString(), status: "sent" } as Sent);
    return json(saved.get(body.id));
  };
  const answerIsLost = (init?: RequestInit) => {
    works(init);
    return Promise.reject(new TypeError("Failed to fetch"));
  };
  const openDara = async () => {
    render(<ChatApp />);
    await userEvent.click(await chatRow("Dara"));
    await waitFor(() => expect(messageBoxes()).toHaveLength(1));
  };
  const write = async (text: string) => {
    await userEvent.type(messageBoxes()[0], text);
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));
  };
  const isBack = () => {
    replies[SEND] = works;
    act(() => void window.dispatchEvent(new Event("online")));
  };

  beforeEach(() => {
    setScreen("phone");
    vi.stubGlobal("indexedDB", new IDBFactory());
    sent = [];
    saved = new Map();
    replies["GET /api/conversations/c1/messages"] = () => json([...saved.values()], { hasMore: false, pinned: [] });
  });

  it("keeps a message until the connection is back, and sends it once", async () => {
    replies[SEND] = answerIsLost;
    await openDara();
    await write("On my way");
    expect(await inChat().findByRole("button", { name: "Waiting for connection" })).toBeTruthy();

    isBack();
    await waitFor(() => expect(inChat().queryByRole("button", { name: "Waiting for connection" })).toBeNull());
    expect(inChat().getAllByText("On my way")).toHaveLength(1);
    // The same message both times: the server saves it once.
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(saved.size).toBe(1);
  });

  it("still has it when the app was closed in between", async () => {
    replies[SEND] = answerIsLost;
    await openDara();
    await write("On my way");
    await inChat().findByRole("button", { name: "Waiting for connection" });
    cleanup();

    replies[SEND] = works;
    await openDara();
    expect(await inChat().findByText("On my way")).toBeTruthy();
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].id).toBe(sent[0].id);
    await waitFor(() => expect(inChat().queryByRole("button", { name: "Waiting for connection" })).toBeNull());
  });

  it("shows it once when the server had it after all", async () => {
    replies[SEND] = answerIsLost;
    await openDara();
    await write("On my way");
    await inChat().findByRole("button", { name: "Waiting for connection" });

    act(() =>
      realtime.inbox?.({ id: sent[0].id, conversation_id: "c1", sender_id: ME, content: "On my way", image_url: null, status: "sent", created_at: new Date().toISOString() }),
    );

    await waitFor(() => expect(inChat().queryByRole("button", { name: "Waiting for connection" })).toBeNull());
    expect(inChat().getAllByText("On my way")).toHaveLength(1);
  });

  it("forgets a message I decide not to send", async () => {
    replies[SEND] = () => Promise.reject(new TypeError("Failed to fetch"));
    await openDara();
    await write("Never mind");
    await userEvent.click(await inChat().findByRole("button", { name: "Delete message" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(inChat().queryByText("Never mind")).toBeNull();

    isBack();
    await waitFor(() => expect(requests.filter((request) => request === "GET /api/conversations").length).toBeGreaterThan(1));
    expect(sent).toEqual([]);
    expect(requests).not.toContain("DELETE /api/conversations/c1/messages");
  });

  it("says why when the server refuses it", async () => {
    replies[SEND] = () => new Response(JSON.stringify({ success: false, message: "You can't message this person." }), { status: 403 });
    await openDara();
    await write("Hello?");

    expect(await screen.findByText("You can't message this person.")).toBeTruthy();
    expect(inChat().getByRole("button", { name: "Not sent · Tap to retry" })).toBeTruthy();
  });

  it("does the same for a sticker", async () => {
    replies[SEND] = answerIsLost;
    await openDara();
    await userEvent.click(screen.getByRole("button", { name: "Stickers and GIFs" }));
    const [sticker] = await screen.findAllByRole("button", { name: /^Send sticker/ });
    await userEvent.click(sticker);
    expect(await inChat().findByRole("button", { name: "Waiting for connection" })).toBeTruthy();

    isBack();
    await waitFor(() => expect(inChat().queryByRole("button", { name: "Waiting for connection" })).toBeNull());
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[0].sticker).toBeTruthy();
  });
});

describe("ChatApp marking messages as read", () => {
  /** The messages of every "I have read these" request. */
  let asked: string[][];

  const fromDara = (id: string, status: string) => ({ id, sender: "other", senderId: DARA, text: `Message ${id}`, createdAt: "2026-12-20T08:00:00.000Z", status });
  const receive = (id: string) =>
    act(() => {
      realtime.inbox?.({
        id,
        conversation_id: "c1",
        sender_id: DARA,
        content: `Message ${id}`,
        image_url: null,
        status: "sent",
        created_at: "2026-12-20T08:01:00.000Z",
      });
    });

  const answerReadRequests = (answer: (messageIds: string[]) => Response | Promise<Response>) => {
    replies["PATCH /api/conversations/c1/messages"] = (init) => {
      const { messageIds, status } = JSON.parse(String(init?.body)) as { messageIds: string[]; status?: string };

      if (status === "delivered") {
        return json([]);
      }

      asked.push(messageIds);
      return answer(messageIds);
    };
  };

  const openDara = async () => {
    render(<ChatApp />);
    await userEvent.click(await chatRow("Dara"));
    await waitFor(() => expect(realtime.open.has("c1")).toBe(true));
    await waitFor(() => expect(asked.length).toBeGreaterThan(0));
  };

  /** Long enough for an app that keeps asking to do so many times. */
  const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 60)));

  beforeEach(() => {
    asked = [];
    setScreen("phone");
    replies["GET /api/conversations/c1/messages"] = () => json([fromDara("m1", "delivered"), fromDara("m2", "sent")], { hasMore: false, pinned: [] });
  });

  it("asks once, also when they were already read on another device", async () => {
    // The server lists the messages it changed: none of them.
    answerReadRequests(() => json([]));

    await openDara();
    requests.length = 0;
    await settle();

    expect(asked).toEqual([["m1", "m2"]]);
    expect(requests.filter((request) => request.endsWith("/read"))).toEqual([]);
  });

  it("asks only for the new message while an answer is on its way", async () => {
    answerReadRequests(() => new Promise<Response>(() => undefined));

    await openDara();
    receive("m3");
    await settle();

    expect(asked).toEqual([["m1", "m2"], ["m3"]]);
  });

  it("needs one request for a message that comes in while the chat is open", async () => {
    answerReadRequests((messageIds) => json(messageIds.map((id) => ({ id, status: "read" }))));

    await openDara();
    await settle();
    requests.length = 0;
    receive("m3");
    await settle();

    expect(requests).toEqual(["PATCH /api/conversations/c1/messages"]);
    expect(asked.at(-1)).toEqual(["m3"]);
  });

  it("waits for the next message after a failure, then asks for all of them", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    answerReadRequests(() => new Response(JSON.stringify({ success: false, message: "Try later" }), { status: 500 }));

    await openDara();
    await settle();
    asked = [];
    await settle();
    expect(asked).toEqual([]);

    answerReadRequests((messageIds) => json(messageIds.map((id) => ({ id, status: "read" }))));
    receive("m3");
    await settle();

    expect(asked).toEqual([["m1", "m2", "m3"]]);
    error.mockRestore();
  });
});

describe("ChatApp after a pause", () => {
  const fromDara = (id: string, minute: number) => ({ id, sender: "other", senderId: DARA, text: `Message ${id}`, createdAt: `2026-12-20T08:0${minute}:00.000Z`, status: "read" });
  /** What the server has now. Realtime said nothing about it. */
  const serverHas = (...messages: ReturnType<typeof fromDara>[]) => {
    const last = messages.at(-1)!;
    replies["GET /api/conversations/c1/messages"] = () => json(messages, { hasMore: false, pinned: [] });
    replies["GET /api/conversations"] = () =>
      json([
        { ...conversation("c1", DARA, "Dara", 0), lastMessage: { id: last.id, text: last.text, senderId: DARA, isMine: false, createdAt: last.createdAt } },
        conversation("c2", SOK, "Sok", 0),
      ]);
  };

  let now: number;
  const setHidden = (hidden: boolean) => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
  };
  const lockFor = (seconds: number) => {
    setHidden(true);
    now += seconds * 1000;
    setHidden(false);
  };
  const list = () => requests.filter((request) => request === "GET /api/conversations");
  /** The messages of the open chat (the list behind it shows the newest one too). */
  const inChat = () => within(document.querySelector<HTMLElement>("[data-message-list]")!);

  beforeEach(() => {
    now = Date.parse("2026-12-20T09:00:00.000Z");
    vi.spyOn(Date, "now").mockImplementation(() => now);
    setScreen("phone");
    serverHas(fromDara("m1", 1));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const openDara = async () => {
    render(<ChatApp />);
    await userEvent.click(await screen.findByRole("button", { name: /Message m1/ }));
    await screen.findByRole("button", { name: "Back to conversations" });
    await waitFor(() => expect(requests).toContain("GET /api/conversations/c1/messages"));
  };

  it("shows what was sent while the phone was locked", async () => {
    await openDara();

    serverHas(fromDara("m1", 1), fromDara("m2", 2));
    lockFor(60);

    expect(await inChat().findByText("Message m2")).toBeTruthy();
    expect(inChat().getByText("Message m1")).toBeTruthy();
  });

  it("shows what was sent while the connection was lost", async () => {
    await openDara();

    serverHas(fromDara("m1", 1), fromDara("m2", 2));
    act(() => realtime.reconnected?.());

    expect(await inChat().findByText("Message m2")).toBeTruthy();
  });

  it("shows the newest message in the list, also of a chat that was open before", async () => {
    await openDara();
    await userEvent.click(screen.getByRole("button", { name: "Back to conversations" }));
    await screen.findByRole("button", { name: /Message m1/ });

    serverHas(fromDara("m1", 1), fromDara("m2", 2));
    lockFor(60);

    expect(await screen.findByRole("button", { name: /Message m2/ })).toBeTruthy();
  });

  it("loads nothing again after a short look at another app", async () => {
    await openDara();
    const before = list().length;

    lockFor(5);
    await act(async () => undefined);
    expect(list()).toHaveLength(before);
  });
});

describe("ChatApp on a computer", () => {
  beforeEach(() => setScreen("desktop"));

  it("opens the newest chat by itself, next to the list", async () => {
    render(<ChatApp />);

    await waitFor(() => expect(messageBoxes()).toHaveLength(1));
    expect(screen.queryByRole("button", { name: "Back to conversations" })).toBeNull();
    await waitFor(() => expect(requests).toContain("POST /api/conversations/c1/read"));
  });

  it("shows a photo in the chat at once, and uploads a smaller one", async () => {
    let finish: (file: File) => void = () => undefined;
    shrinkPhoto.mockImplementationOnce(() => new Promise<File>((resolve) => (finish = resolve)));
    replies["POST /api/conversations/c1/uploads"] = () => json({ path: "me/c1/small.jpg", signedUrl: "https://storage.test/put" });
    replies["POST /api/conversations/c1/messages"] = () =>
      json({ id: "saved", sender: "me", senderId: ME, text: "", imageUrl: "https://storage.test/small.jpg", createdAt: new Date().toISOString(), status: "sent" });
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:camera", revokeObjectURL: () => undefined }));

    render(<ChatApp />);
    const camera = new File(["straight from the camera"], "camera.jpg", { type: "image/jpeg" });
    await userEvent.upload(await screen.findByLabelText("Attach image"), camera);
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));

    await waitFor(() => expect(shrinkPhoto).toHaveBeenCalledWith(camera));
    expect(document.querySelector('img[src="blob:camera"]')).toBeTruthy();
    expect(requests).not.toContain("POST /api/conversations/c1/uploads");

    const small = new File(["small"], "camera.jpg", { type: "image/jpeg" });
    finish(small);
    await waitFor(() => expect(requests).toContain("POST /api/conversations/c1/messages"));
    // Straight to storage: our server only sees its name, type and size.
    expect(JSON.parse(String(bodies.get("POST /api/conversations/c1/uploads")))).toEqual({
      name: "camera.jpg",
      type: "image/jpeg",
      size: small.size,
    });
    expect(uploadToSignedUrl).toHaveBeenCalledWith("https://storage.test/put", expect.objectContaining({ name: small.name, size: small.size }));
    expect(JSON.parse(String(bodies.get("POST /api/conversations/c1/messages")))).toMatchObject({ imagePath: "me/c1/small.jpg" });
    // The saved message takes the place of the one shown while sending.
    await waitFor(() => expect(document.querySelector('img[src="https://storage.test/small.jpg"]')).toBeTruthy());
    expect(document.querySelector('img[src="blob:camera"]')).toBeNull();
  });

  it("keeps a file that didn't get through as not sent, and sends it again on a tap", async () => {
    replies["POST /api/conversations/c1/uploads"] = () => json({ path: "me/c1/plan.pdf", signedUrl: "https://storage.test/put" });
    replies["POST /api/conversations/c1/messages"] = () =>
      json({ id: "saved", sender: "me", senderId: ME, text: "", file: { name: "plan.pdf", size: 4, type: "application/pdf", url: null }, createdAt: new Date().toISOString(), status: "sent" });
    uploadToSignedUrl.mockRejectedValueOnce(new Error("Upload failed (500)"));

    render(<ChatApp />);
    const plan = new File(["plan"], "plan.pdf", { type: "application/pdf" });
    await userEvent.upload(await screen.findByLabelText("Attach image"), plan);
    await userEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("Upload failed. Please try again.")).toBeTruthy();
    expect(requests).not.toContain("POST /api/conversations/c1/messages");

    await userEvent.click(await screen.findByRole("button", { name: /not sent/i }));
    await waitFor(() => expect(requests).toContain("POST /api/conversations/c1/messages"));
    expect(JSON.parse(String(bodies.get("POST /api/conversations/c1/messages")))).toMatchObject({
      file: { path: "me/c1/plan.pdf", name: "plan.pdf", size: 4, type: "application/pdf" },
    });
  });
});

describe("ChatApp and the AI to chat with", () => {
  const aiChat = {
    ...conversation("ai", COMPANION_ID, COMPANION_NAME, 0),
    otherUser: { id: COMPANION_ID, username: COMPANION_USERNAME, displayName: COMPANION_NAME, avatarUrl: COMPANION_AVATAR },
  };
  const offer = () => screen.findByRole("button", { name: /Chat with មិត្ត AI/ });
  const startButton = "I'm 18 or older, start chatting";

  const chats = (list: object[], companionReady: boolean) => {
    replies["GET /api/conversations"] = () => json(list, { companionReady });
  };

  beforeEach(() => {
    setScreen("phone");
    replies["GET /api/conversations/ai/messages"] = () =>
      json([{ id: "a1", sender: "other", senderId: COMPANION_ID, text: "Hello from the AI", createdAt: "2026-12-20T08:00:00.000Z", status: "read" }], { hasMore: false, pinned: [] });
  });

  it("is there for somebody without chats, and says it is coming soon", async () => {
    chats([], false);
    render(<ChatApp />);

    expect((await offer()).textContent).toContain("Coming soon");
    await userEvent.click(await offer());

    const dialog = await screen.findByRole("dialog", { name: COMPANION_NAME });
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Coming soon" }).disabled).toBe(true);
    expect(requests.filter((request) => request.includes("companion"))).toEqual([]);
  });

  it("opens its chat after the introduction", async () => {
    chats([], true);
    replies["POST /api/companion"] = () => json(aiChat);
    render(<ChatApp />);

    await userEvent.click(await offer());
    await userEvent.click(await screen.findByRole("button", { name: startButton }));

    await waitFor(() => expect(messageBoxes()).toHaveLength(1));
    expect(JSON.parse(String(bodies.get("POST /api/companion")))).toEqual({ adult: true, language: "en" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("heading", { name: COMPANION_NAME })).toBeTruthy();
  });

  it("shows why it couldn't start", async () => {
    chats([], true);
    replies["POST /api/companion"] = () => new Response(JSON.stringify({ success: false, message: "The AI can't answer yet. Coming soon." }), { status: 503 });
    render(<ChatApp />);

    await userEvent.click(await offer());
    await userEvent.click(await screen.findByRole("button", { name: startButton }));

    expect((await screen.findByRole("alert")).textContent).toBe("The AI can't answer yet. Coming soon.");
    expect(messageBoxes()).toHaveLength(0);
  });

  it("goes straight to the chat when there is one already", async () => {
    chats([conversation("c1", DARA, "Dara", 0), aiChat], true);
    render(<ChatApp />);
    await chatRow("Dara");

    await userEvent.click(screen.getByRole("button", { name: "New message" }));
    await userEvent.click(await offer());

    await waitFor(() => expect(messageBoxes()).toHaveLength(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("heading", { name: COMPANION_NAME })).toBeTruthy();
    expect(requests).not.toContain("POST /api/companion");
  });

  const openAi = async () => {
    chats([conversation("c1", DARA, "Dara", 0), aiChat], true);
    render(<ChatApp />);
    await userEvent.click(await chatRow(COMPANION_NAME));
    // In the chat, not only its preview in the list.
    await screen.findAllByRole("button", { name: "Message options" });
  };

  it("always says it is an AI, and only offers what it can do", async () => {
    await openAi();

    expect(screen.getByText("AI · not a person")).toBeTruthy();
    for (const name of ["Start a call", "Start a video call", "Attach file", "Send location", "Record voice message"]) {
      expect(screen.queryByRole("button", { name }), name).toBeNull();
    }
    expect(screen.getByRole("button", { name: "Stickers and GIFs" })).toBeTruthy();
  });

  it("leaves chats with people as they were", async () => {
    chats([conversation("c1", DARA, "Dara", 0), aiChat], true);
    render(<ChatApp />);
    await userEvent.click(await chatRow("Dara"));

    expect(screen.queryByText("AI · not a person")).toBeNull();
    for (const name of ["Start a call", "Attach file", "Send location", "Record voice message"]) {
      expect(screen.getByRole("button", { name }), name).toBeTruthy();
    }
  });

  it("isn't offered when a message is forwarded: it can't take one", async () => {
    await openAi();
    await userEvent.click(screen.getAllByRole("button", { name: "Message options" })[0]);
    await userEvent.click(await screen.findByText("Forward"));

    const dialog = await screen.findByRole("dialog", { name: "Forward message" });
    expect(within(dialog).getByText("Dara")).toBeTruthy();
    expect(within(dialog).queryByText(COMPANION_NAME)).toBeNull();
  });

  describe("typing…", () => {
    const typingShown = () => screen.queryByText("typing...") !== null;
    const aiTypes = async () => {
      await waitFor(() => expect(realtime.typing).toBeTruthy());
      act(() => realtime.typing!(true));
      expect(typingShown()).toBe(true);
    };

    it("ends when the answer is there", async () => {
      await openAi();
      await waitFor(() => expect(realtime.open.has("ai")).toBe(true));
      await aiTypes();

      act(() => {
        realtime.inbox!({
          id: "a2",
          conversation_id: "ai",
          sender_id: COMPANION_ID,
          content: "How are you?",
          image_url: null,
          status: "sent",
          created_at: "2026-12-20T08:01:00.000Z",
        });
      });

      await screen.findAllByText("How are you?");
      await waitFor(() => expect(typingShown()).toBe(false));
    });

    it("ends by itself when nothing more is heard", async () => {
      await openAi();
      await waitFor(() => expect(realtime.typing).toBeTruthy());

      vi.useFakeTimers();
      act(() => realtime.typing!(true));
      act(() => void vi.advanceTimersByTime(59_000));
      expect(typingShown()).toBe(true);
      act(() => void vi.advanceTimersByTime(2_000));
      expect(typingShown()).toBe(false);
      vi.useRealTimers();
    });
  });
});

describe("ChatApp: chat themes", () => {
  beforeEach(() => setScreen("phone"));

  const themeLine = (conversationId: string, theme: string | null) => ({
    id: "55555555-5555-4555-8555-555555555555",
    conversation_id: conversationId,
    sender_id: DARA,
    content: theme ? "changed the theme" : "reset the theme",
    image_url: null,
    status: "read",
    created_at: new Date().toISOString(),
    call_info: { event: "theme", theme },
  });

  it("sets a theme for the chat from ⋮ → Theme", async () => {
    replies["PUT /api/conversations/c1/theme"] = () =>
      json({ theme: { id: "ocean", accent: null, backgroundUrl: null }, message: null });

    const { container } = render(<ChatApp />);
    await userEvent.click(await chatRow("Dara"));
    await userEvent.click(screen.getByRole("button", { name: "More conversation options" }));
    await userEvent.click(await screen.findByRole("button", { name: "Theme" }));
    await userEvent.click(screen.getByRole("radio", { name: "Ocean" }));
    await userEvent.click(screen.getByRole("button", { name: "Set theme" }));

    expect(JSON.parse(String(bodies.get("PUT /api/conversations/c1/theme")))).toEqual({ theme: "ocean" });
    await waitFor(() =>
      expect(container.querySelector('section[data-chat-theme="ocean"]')).not.toBeNull(),
    );
    expect(screen.queryByRole("dialog", { name: "Theme" })).toBeNull();
  });

  it("shows the other person's new theme at once in the open chat", async () => {
    replies["GET /api/conversations/c1/theme"] = () => json({ theme: { id: "berry", accent: null, backgroundUrl: null } });

    const { container } = render(<ChatApp />);
    await userEvent.click(await chatRow("Dara"));
    await waitFor(() => expect(realtime.open.has("c1")).toBe(true));

    act(() => {
      realtime.inbox?.(themeLine("c1", "berry"));
    });

    await waitFor(() =>
      expect(container.querySelector('section[data-chat-theme="berry"]')).not.toBeNull(),
    );
    expect(await screen.findByText("Dara changed the theme")).toBeTruthy();
  });

  it("doesn't treat a theme change in another chat like a new message", async () => {
    replies["GET /api/conversations/c2/theme"] = () => json({ theme: { id: "gold", accent: null, backgroundUrl: null } });

    render(<ChatApp />);
    const sokRow = await chatRow("Sok");
    await waitFor(() => expect(realtime.inbox).not.toBeNull());
    requests.length = 0;

    act(() => {
      realtime.inbox?.(themeLine("c2", "gold"));
    });

    await waitFor(() => expect(requests).toContain("GET /api/conversations/c2/theme"));
    // No sound, no unread badge, and the list still shows the last real message.
    expect(playSound).not.toHaveBeenCalled();
    expect(sokRow.textContent).toContain("Hi from Sok");
    expect(sokRow.textContent).not.toMatch(/\b1\b/);
  });
});

describe("ChatApp: my own GIFs", () => {
  beforeEach(() => setScreen("desktop"));

  const GIF_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const gifUrl = "https://x.supabase.co/storage/v1/object/sign/message-images/u/c1/a-gif.gif?token=t";

  it("sends one of my GIFs as a photo in the chat", async () => {
    replies["GET /api/gifs/mine"] = () => json({ gifs: [{ id: GIF_ID, url: "https://signed.test/mine.gif" }] });
    replies["POST /api/conversations/c1/gif"] = () => json({ path: `${ME}/c1/copy-gif.gif` });
    replies["POST /api/conversations/c1/messages"] = () =>
      json({ id: "sent-gif", sender: "me", senderId: ME, text: "", imageUrl: gifUrl, createdAt: new Date().toISOString(), status: "sent" });

    render(<ChatApp />);
    await waitFor(() => expect(messageBoxes()).toHaveLength(1));
    await userEvent.click(screen.getByRole("button", { name: "Stickers and GIFs" }));
    await userEvent.click(await screen.findByRole("button", { name: "GIFs" }));
    await userEvent.click(await screen.findByRole("button", { name: "Send my GIF 1" }));

    await waitFor(() => expect(requests).toContain("POST /api/conversations/c1/messages"));
    expect(JSON.parse(String(bodies.get("POST /api/conversations/c1/gif")))).toEqual({ gifId: GIF_ID });
    expect(JSON.parse(String(bodies.get("POST /api/conversations/c1/messages")))).toMatchObject({ imagePath: `${ME}/c1/copy-gif.gif` });
    await waitFor(() => expect(document.querySelector(`img[src="${gifUrl}"]`)).toBeTruthy());
  });

  it("saves a GIF someone sent to my GIFs", async () => {
    replies["GET /api/conversations/c1/messages"] = () =>
      json([{ id: "77777777-7777-4777-8777-777777777777", sender: "other", senderId: DARA, text: "", imageUrl: gifUrl, createdAt: "2026-12-20T08:00:00.000Z", status: "read" }], { hasMore: false, pinned: [] });
    replies["POST /api/gifs/mine"] = () => json({ gif: { id: GIF_ID, url: "https://signed.test/mine.gif" } });

    render(<ChatApp />);
    await waitFor(() => expect(document.querySelector(`img[src="${gifUrl}"]`)).toBeTruthy());
    await userEvent.click(screen.getAllByRole("button", { name: "Message options" })[0]);
    await userEvent.click(await screen.findByRole("button", { name: /Save GIF/ }));

    await waitFor(() => expect(requests).toContain("POST /api/gifs/mine"));
    expect(JSON.parse(String(bodies.get("POST /api/gifs/mine")))).toEqual({ messageId: "77777777-7777-4777-8777-777777777777" });
    expect(await screen.findByText("Saved to My GIFs")).toBeTruthy();
  });
});

describe("ChatApp: lives", () => {
  const LIVE = "44444444-4444-4444-8444-444444444444";
  const live = {
    id: LIVE,
    host: person(DARA, "Dara"),
    title: null,
    status: "live",
    startedAt: "2026-12-20T08:00:00.000Z",
    endedAt: null,
    viewerCount: 1,
  };
  const ended = () => new Response(JSON.stringify({ success: false, message: "This live has ended" }), { status: 410 });

  beforeEach(() => {
    setScreen("phone");
    replies[`POST /api/lives/${LIVE}/watch`] = ended;
  });

  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("opens a live from a /?live= link, and clears the address", async () => {
    window.history.replaceState(null, "", `/?live=${LIVE}`);
    render(<ChatApp />);

    expect(await screen.findByText("Live ended")).toBeTruthy();
    expect(window.location.search).toBe("");
    expect(requests).toContain(`POST /api/lives/${LIVE}/watch`);
  });

  it("opens a live from its notification while the app is already open", async () => {
    const listeners: ((event: MessageEvent) => void)[] = [];
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: async () => null,
        addEventListener: (_type: string, listener: (event: MessageEvent) => void) => listeners.push(listener),
        removeEventListener: () => undefined,
      },
    });

    try {
      render(<ChatApp />);
      await chatRow("Dara");

      act(() => {
        for (const listener of listeners) {
          listener(new MessageEvent("message", { data: { type: "open-url", url: `/?live=${LIVE}` } }));
        }
      });

      expect(await screen.findByText("Live ended")).toBeTruthy();
    } finally {
      cleanup();
      Reflect.deleteProperty(navigator, "serviceWorker");
    }
  });

  it("shows friends who are live in the stories bar; a tap opens the live", async () => {
    replies["GET /api/lives"] = () => json({ ready: true, mine: null, friends: [live] });
    render(<ChatApp />);

    await userEvent.click(await screen.findByRole("button", { name: "Dara is live" }));

    expect(await screen.findByText("Live ended")).toBeTruthy();
    await userEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    expect(screen.queryByText("Live ended")).toBeNull();
  });

  it("opens the camera screen from the Live button", async () => {
    replies["GET /api/lives"] = () => json({ ready: true, mine: null, friends: [] });
    render(<ChatApp />);

    await userEvent.click(await screen.findByRole("button", { name: "Go live" }));

    expect(await screen.findByRole("dialog", { name: "Go live" })).toBeTruthy();
  });

  it("has no Live button until Live is set up", async () => {
    replies["GET /api/lives"] = () => json({ ready: false, mine: null, friends: [] });
    render(<ChatApp />);

    await chatRow("Dara");
    await waitFor(() => expect(requests).toContain("GET /api/lives"));
    expect(screen.queryByRole("button", { name: "Go live" })).toBeNull();
  });
});
