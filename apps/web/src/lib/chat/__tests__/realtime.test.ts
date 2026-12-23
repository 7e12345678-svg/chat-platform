import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  subscribeToCallSignals,
  subscribeToFriendRequests,
  subscribeToInbox,
  subscribeToMemberReads,
  subscribeToMembershipChanges,
  subscribeToMessages,
  subscribeToReactions,
} from "../realtime";

const subscribeMock = vi.fn();
const unsubscribeMock = vi.fn();

const channel = {
  on: vi.fn(),
  subscribe: subscribeMock,
  unsubscribe: unsubscribeMock,
};

const onMock = channel.on;

onMock.mockImplementation(() => channel);

const channelMock = vi.fn(() => channel);

const getSessionMock = vi.fn();

const setAuthMock = vi.fn();

vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: () => ({
    channel: channelMock,

    auth: {
      getSession: getSessionMock,
    },

    realtime: {
      setAuth: setAuthMock,
    },
  }),
}));

describe("subscribeToMessages", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    getSessionMock.mockResolvedValue({
      data: {
        session: {
          access_token: "test-access-token",
          user: {
            id: "user-1",
          },
        },
      },
      error: null,
    });

    setAuthMock.mockResolvedValue(undefined);
  });

  it("signs in to Realtime, then listens", async () => {
    subscribeToMessages("sopheak", vi.fn());

    await vi.waitFor(() => expect(subscribeMock).toHaveBeenCalled());
    expect(setAuthMock).toHaveBeenCalledWith("test-access-token");
  });

  it("leaves new messages to the inbox, so each one comes once", () => {
    subscribeToMessages("sopheak", vi.fn());

    expect(onMock.mock.calls.map(([, filter]) => filter.event)).toEqual(["UPDATE"]);
  });

  it("passes an updated message to onMessage", () => {
    const onMessage = vi.fn();

    subscribeToMessages(
      "sopheak",
      onMessage,
    );

    const updateCallback =
      onMock.mock.calls[0][2];

    const message = {
      id: "message-1",
      conversation_id: "sopheak",
      sender_id: "user-1",
      content: "Hello realtime",
      status: "read",
    };

    updateCallback({
      eventType: "UPDATE",
      new: message,
    });

    expect(onMessage).toHaveBeenCalledWith(
      message,
    );
  });

  it("subscribes to updated messages for the selected conversation", () => {
    const onMessage = vi.fn();

    subscribeToMessages(
      "sopheak",
      onMessage,
    );

    expect(onMock).toHaveBeenCalledWith(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "messages",
        filter:
          "conversation_id=eq.sopheak",
      },
      expect.any(Function),
    );
  });
});
describe("subscribeToInbox", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    getSessionMock.mockResolvedValue({
      data: {
        session: {
          access_token: "test-access-token",
          user: { id: "user-1" },
        },
      },
      error: null,
    });

    setAuthMock.mockResolvedValue(undefined);
  });

  it("listens to message inserts in all conversations (RLS limits rows)", async () => {
    const onMessage = vi.fn();

    subscribeToInbox(onMessage);

    expect(onMock).toHaveBeenCalledWith(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "messages",
      },
      expect.any(Function),
    );

    const callback = onMock.mock.calls[0][2] as (payload: {
      new: Record<string, unknown>;
    }) => void;

    callback({ new: { id: "m1", conversation_id: "c1" } });

    expect(onMessage).toHaveBeenCalledWith({
      id: "m1",
      conversation_id: "c1",
    });

    await vi.waitFor(() => {
      expect(setAuthMock).toHaveBeenCalledWith("test-access-token");
      expect(subscribeMock).toHaveBeenCalled();
    });
  });

  it("tells when the connection is back after it was lost, not the first time", async () => {
    const onReconnect = vi.fn();
    subscribeToInbox(vi.fn(), onReconnect);

    await vi.waitFor(() => expect(subscribeMock).toHaveBeenCalled());
    const tell = subscribeMock.mock.calls[0][0] as (status: string) => void;

    tell("SUBSCRIBED");
    tell("CHANNEL_ERROR");
    expect(onReconnect).not.toHaveBeenCalled();

    tell("SUBSCRIBED");
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it("also tells when the first try failed: messages came in meanwhile", async () => {
    const onReconnect = vi.fn();
    subscribeToInbox(vi.fn(), onReconnect);

    await vi.waitFor(() => expect(subscribeMock).toHaveBeenCalled());
    const tell = subscribeMock.mock.calls[0][0] as (status: string) => void;

    tell("TIMED_OUT");
    tell("SUBSCRIBED");
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });
});

describe("subscribeToMembershipChanges", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    getSessionMock.mockResolvedValue({
      data: { session: { access_token: "test-access-token", user: { id: "user-1" } } },
      error: null,
    });

    setAuthMock.mockResolvedValue(undefined);
  });

  it("listens to new conversation members", async () => {
    const onMemberAdded = vi.fn();

    subscribeToMembershipChanges(onMemberAdded);

    expect(onMock).toHaveBeenCalledWith(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "conversation_members" },
      expect.any(Function),
    );

    const callback = onMock.mock.calls[0][2] as (payload: {
      new: Record<string, unknown>;
    }) => void;

    callback({ new: { conversation_id: "g1", user_id: "user-1" } });

    expect(onMemberAdded).toHaveBeenCalledWith({ conversation_id: "g1", user_id: "user-1" });

    await vi.waitFor(() => {
      expect(subscribeMock).toHaveBeenCalled();
    });
  });
});

describe("subscribeToCallSignals", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSessionMock.mockResolvedValue({
      data: { session: { access_token: "test-access-token", user: { id: "user-1" } } },
      error: null,
    });
    setAuthMock.mockResolvedValue(undefined);
  });

  const statusCallback = async () => {
    subscribeToCallSignals("user-1", vi.fn());
    await vi.waitFor(() => expect(subscribeMock).toHaveBeenCalled());
    return subscribeMock.mock.calls[0][0] as (status: string, error?: Error) => void;
  };

  it("warns when the signalling channel breaks", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const onStatus = await statusCallback();

    onStatus("CHANNEL_ERROR", new Error("socket closed"));
    onStatus("TIMED_OUT");

    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("tells each time it is listening: calls may have begun before", async () => {
    const onReady = vi.fn();
    subscribeToCallSignals("user-1", vi.fn(), onReady);
    await vi.waitFor(() => expect(subscribeMock).toHaveBeenCalled());
    const onStatus = subscribeMock.mock.calls[0][0] as (status: string) => void;

    onStatus("SUBSCRIBED");
    onStatus("CLOSED");
    onStatus("SUBSCRIBED");

    expect(onReady).toHaveBeenCalledTimes(2);
  });

  it("stays quiet when the channel is ready or closed on purpose (leaving, reload)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const onStatus = await statusCallback();

    onStatus("SUBSCRIBED");
    onStatus("CLOSED");

    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("leaving before the channel is open", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setAuthMock.mockResolvedValue(undefined);
  });

  const session = { data: { session: { access_token: "test-access-token", user: { id: "user-1" } } }, error: null };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  // Opening it after all would leave it open on the server for good.
  it.each([
    ["messages", () => subscribeToMessages("c1", vi.fn())],
    ["reactions", () => subscribeToReactions(vi.fn())],
    ["inbox", () => subscribeToInbox(vi.fn())],
    ["memberships", () => subscribeToMembershipChanges(vi.fn())],
    ["friend requests", () => subscribeToFriendRequests(vi.fn())],
    ["call signals", () => subscribeToCallSignals("user-1", vi.fn())],
    ["read positions", () => subscribeToMemberReads("c1", vi.fn())],
  ])("never opens it: %s", async (_name, subscribe) => {
    getSessionMock.mockResolvedValue(session);

    subscribe().unsubscribe();
    await settle();

    expect(subscribeMock).not.toHaveBeenCalled();
    expect(unsubscribeMock).toHaveBeenCalledTimes(1);
  });

  it("never opens it when leaving while Realtime signs in", async () => {
    getSessionMock.mockResolvedValue(session);
    let signedIn = () => undefined as void;
    setAuthMock.mockReturnValue(new Promise<void>((resolve) => (signedIn = resolve)));

    const channel = subscribeToMessages("c1", vi.fn());
    await vi.waitFor(() => expect(setAuthMock).toHaveBeenCalled());
    channel.unsubscribe();
    signedIn();
    await settle();

    expect(subscribeMock).not.toHaveBeenCalled();
  });
});
