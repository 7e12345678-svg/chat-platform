import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getCurrentUserId,
  ONLINE_USERS_CHANNEL,
  subscribeToOnlineUsers,
} from "../presence";

const handlers: Record<string, () => void> = {};

const presenceChannel = {
  on: vi.fn((_type: string, filter: { event: string }, handler: () => void) => {
    handlers[filter.event] = handler;
    return presenceChannel;
  }),
  subscribe: vi.fn((callback: (status: string) => void) => {
    callback("SUBSCRIBED");
    return presenceChannel;
  }),
  track: vi.fn(async () => "ok"),
  presenceState: vi.fn(() => ({
    "user-1": [{ userId: "user-1" }],
    "user-2": [{ userId: "user-2" }],
  })),
};

const channelMock = vi.fn(() => presenceChannel);
const getChannelsMock = vi.fn(() => [] as Array<{ topic: string }>);
const removeChannelMock = vi.fn();
const getSessionMock = vi.fn();

vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: () => ({
    channel: channelMock,
    getChannels: getChannelsMock,
    removeChannel: removeChannelMock,
    // No getUser: that one asks the server every time.
    auth: { getSession: getSessionMock },
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  getChannelsMock.mockReturnValue([]);
});

describe("subscribeToOnlineUsers", () => {
  it("joins one app-wide channel keyed by user id and tracks the user", () => {
    subscribeToOnlineUsers("user-1", vi.fn());

    expect(channelMock).toHaveBeenCalledWith(ONLINE_USERS_CHANNEL, {
      config: { presence: { key: "user-1" } },
    });
    expect(presenceChannel.track).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user-1" }),
    );
  });

  it("reports online user ids on sync", () => {
    const onChange = vi.fn();

    subscribeToOnlineUsers("user-1", onChange);
    handlers.sync();

    expect(onChange).toHaveBeenCalledWith(["user-1", "user-2"]);
  });

  it("removes a leftover channel with the same topic", () => {
    const leftover = { topic: `realtime:${ONLINE_USERS_CHANNEL}` };
    getChannelsMock.mockReturnValue([leftover]);

    subscribeToOnlineUsers("user-1", vi.fn());

    expect(removeChannelMock).toHaveBeenCalledWith(leftover);
  });
});

describe("getCurrentUserId", () => {
  it("reads the signed-in user's id from the session this browser has", async () => {
    getSessionMock.mockResolvedValue({ data: { session: { user: { id: "user-1" } } }, error: null });

    await expect(getCurrentUserId()).resolves.toBe("user-1");
  });

  it("returns null when signed out", async () => {
    getSessionMock.mockResolvedValue({ data: { session: null }, error: null });

    await expect(getCurrentUserId()).resolves.toBeNull();
  });
});
