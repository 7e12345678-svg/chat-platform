import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  subscribeToCallSignals,
  subscribeToInbox,
  subscribeToMembershipChanges,
  subscribeToMessages,
} from "../realtime";

const subscribeMock = vi.fn();

const channel = {
  on: vi.fn(),
  subscribe: subscribeMock,
};

const onMock = channel.on;

onMock.mockImplementation(
  (
    _event: string,
    _config: object,
    _callback: (payload: {
      eventType: string;
      new: Record<string, unknown>;
    }) => void,
  ) => channel,
);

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

  it("subscribes to new messages for the selected conversation", async () => {
    const onMessage = vi.fn();

    subscribeToMessages(
      "sopheak",
      onMessage,
    );

    expect(channelMock).toHaveBeenCalled();

    expect(onMock).toHaveBeenCalledWith(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "messages",
        filter:
          "conversation_id=eq.sopheak",
      },
      expect.any(Function),
    );

    /*
     * Realtime auth is async:
     * getSession() → setAuth() → subscribe()
     */
    await new Promise((resolve) =>
      setTimeout(resolve, 0),
    );

    expect(getSessionMock).toHaveBeenCalled();

    expect(setAuthMock).toHaveBeenCalledWith(
      "test-access-token",
    );

    expect(subscribeMock).toHaveBeenCalled();
  });

  it("passes the inserted message to onMessage", () => {
    const onMessage = vi.fn();

    subscribeToMessages(
      "sopheak",
      onMessage,
    );

    const insertCallback =
      onMock.mock.calls[0][2];

    const message = {
      id: "message-1",
      conversation_id: "sopheak",
      sender_id: "user-1",
      content: "Hello realtime",
      status: "sent",
    };

    insertCallback({
      eventType: "INSERT",
      new: message,
    });

    expect(onMessage).toHaveBeenCalledWith(
      message,
    );
  });

  it("passes an updated message to onMessage", () => {
    const onMessage = vi.fn();

    subscribeToMessages(
      "sopheak",
      onMessage,
    );

    const updateCallback =
      onMock.mock.calls[1][2];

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

  it("stays quiet when the channel is ready or closed on purpose (leaving, reload)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const onStatus = await statusCallback();

    onStatus("SUBSCRIBED");
    onStatus("CLOSED");

    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
