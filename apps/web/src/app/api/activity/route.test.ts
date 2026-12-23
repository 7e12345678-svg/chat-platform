// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

const { requireUser, loadActivity, notifyDuePosts, sendDueMessages } = vi.hoisted(() => ({
  requireUser: vi.fn(),
  loadActivity: vi.fn(async () => ({ items: [], unreadCount: 0 })),
  notifyDuePosts: vi.fn(async () => 0),
  sendDueMessages: vi.fn(async () => 0),
}));

vi.mock("@/lib/auth/requireUser", () => ({ requireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: () => ({}) }));
vi.mock("@/lib/activity", () => ({ loadActivity }));
vi.mock("@/lib/post-publishing", () => ({ notifyDuePosts }));
vi.mock("@/lib/chat/scheduled", () => ({ sendDueMessages }));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/activity", () => {
  it("sends what is due (scheduled posts' mentions and scheduled messages) before answering", async () => {
    requireUser.mockResolvedValue({ id: "u1" });

    const response = await GET();

    expect(await response.json()).toEqual({ success: true, data: { items: [], unreadCount: 0 } });
    expect(notifyDuePosts).toHaveBeenCalledTimes(1);
    expect(sendDueMessages).toHaveBeenCalledTimes(1);
  });

  it("does nothing for someone signed out", async () => {
    requireUser.mockResolvedValue(null);

    expect((await GET()).status).toBe(401);
    expect(sendDueMessages).not.toHaveBeenCalled();
  });
});
