import { beforeEach, describe, expect, it, vi } from "vitest";

import { subscribeToLiveComments } from "@/lib/live/live-comments";

const channel = { on: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn() };
channel.on.mockImplementation(() => channel);
const channelMock = vi.fn<(name: string) => typeof channel>(() => channel);
const getSession = vi.fn();
const setAuth = vi.fn();

vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: () => ({
    channel: channelMock,
    auth: { getSession },
    realtime: { setAuth },
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue({ data: { session: { access_token: "token" } } });
  setAuth.mockResolvedValue(undefined);
});

describe("subscribeToLiveComments", () => {
  it("listens for this live's comments, hearts and end", async () => {
    const onComment = vi.fn();

    const subscription = subscribeToLiveComments("live-1", onComment);
    await vi.waitFor(() => expect(channel.subscribe).toHaveBeenCalled());

    expect(channelMock.mock.calls[0][0]).toMatch(/^live-comments:live-1:/);
    expect(setAuth).toHaveBeenCalledWith("token");
    const [event, filter, handler] = channel.on.mock.calls[0];
    expect(event).toBe("postgres_changes");
    expect(filter).toEqual({ event: "INSERT", schema: "public", table: "live_comments", filter: "live_id=eq.live-1" });

    handler({
      new: {
        id: "c-1",
        live_id: "live-1",
        user_id: "u-1",
        author_name: "Sok",
        kind: "comment",
        text: "hi!",
        created_at: "2026-12-22T10:00:00.000Z",
      },
    });
    expect(onComment).toHaveBeenCalledWith({
      id: "c-1",
      liveId: "live-1",
      userId: "u-1",
      authorName: "Sok",
      kind: "comment",
      text: "hi!",
      createdAt: "2026-12-22T10:00:00.000Z",
    });

    subscription.unsubscribe();
    expect(channel.unsubscribe).toHaveBeenCalled();
  });
});
