// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseAdminClient: mockAdminClient }));

import { DELETE } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const GIF = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const storage = { remove: vi.fn(async () => ({ data: [], error: null as unknown })) };
const call = (gifId: string) =>
  DELETE(new Request(`http://localhost/api/gifs/mine/${gifId}`, { method: "DELETE" }), {
    params: Promise.resolve({ gifId }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: ME });
  mockAdminClient.mockReturnValue({ storage: { from: () => storage } });
});

describe("DELETE /api/gifs/mine/[gifId]", () => {
  it("needs a signed-in user", async () => {
    mockRequireUser.mockResolvedValue(null);

    expect((await call(GIF)).status).toBe(401);
  });

  it("removes the GIF from my own folder only", async () => {
    const response = await call(GIF);

    expect(response.status).toBe(200);
    expect(storage.remove).toHaveBeenCalledWith([`${ME}/gifs/${GIF}.gif`]);
  });

  it("refuses an id that is not a GIF id", async () => {
    expect((await call("..%2Fother")).status).toBe(400);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it("reports a storage failure", async () => {
    storage.remove.mockResolvedValueOnce({ data: [], error: { message: "down" } });

    expect((await call(GIF)).status).toBe(500);
  });
});
