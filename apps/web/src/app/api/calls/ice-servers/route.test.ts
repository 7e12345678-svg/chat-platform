// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockTurn = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({ requireUser: mockRequireUser }));
vi.mock("@/lib/calls/turn", () => ({ getTurnIceServers: mockTurn }));

import { GET } from "./route";

const TURN = [{ urls: ["turn:turn.cloudflare.com:3478?transport=udp"], username: "u", credential: "c" }];

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: "me" });
});

describe("GET /api/calls/ice-servers", () => {
  it("needs a signed-in user, and asks Cloudflare for nobody else", async () => {
    mockRequireUser.mockResolvedValue(null);

    expect((await GET()).status).toBe(401);
    expect(mockTurn).not.toHaveBeenCalled();
  });

  it("hands out TURN relays when they are set up", async () => {
    mockTurn.mockResolvedValue(TURN);

    const response = await GET();
    const body = await response.json();

    expect(body.data).toEqual({ iceServers: TURN, relay: true });
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("falls back to STUN only without TURN", async () => {
    mockTurn.mockResolvedValue(null);

    const body = await (await GET()).json();

    expect(body.data.relay).toBe(false);
    expect(body.data.iceServers[0].urls[0]).toMatch(/^stun:/);
  });
});
