import { beforeEach, describe, expect, it, vi } from "vitest";

import { COMPANION_ID } from "@/lib/companion/shared";
import {
  createFakeSupabase,
  type FakeQuery,
  type FakeResult,
} from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({
  requireUser: mockRequireUser,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: mockAdminClient,
}));

import { DELETE, PATCH } from "./[requestId]/route";
import { POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const REQUEST_ID = "33333333-3333-4333-8333-333333333333";

const ok = (data: unknown): FakeResult => ({ data, error: null });

interface State {
  profileExists?: boolean;
  blocks?: { blocker_id: string; blocked_id: string }[];
  request?: Record<string, unknown> | null;
}

function useDatabase(state: State) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "profiles") {
      return ok(state.profileExists === false ? null : { id: OTHER });
    }

    if (query.table === "blocks") {
      return ok(state.blocks ?? []);
    }

    if (query.table === "friend_requests") {
      if (query.operation === "insert") {
        return ok({ id: REQUEST_ID });
      }

      if (query.operation === "select") {
        return ok(state.request ?? null);
      }

      return ok(null);
    }

    return ok(null);
  });

  mockAdminClient.mockReturnValue(fake.client);
  return fake;
}

const json = (body: unknown, method = "POST") =>
  new Request("http://localhost:3000/api/friends/requests", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const context = { params: Promise.resolve({ requestId: REQUEST_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: ME });
});

describe("POST /api/friends/requests", () => {
  it("returns 401 when not signed in", async () => {
    mockRequireUser.mockResolvedValueOnce(null);
    expect((await POST(json({ userId: OTHER }))).status).toBe(401);
  });

  it("rejects adding yourself", async () => {
    useDatabase({});
    expect((await POST(json({ userId: ME }))).status).toBe(400);
  });

  it("doesn't befriend the AI: it isn't a person", async () => {
    const fake = useDatabase({});
    expect((await POST(json({ userId: COMPANION_ID }))).status).toBe(400);
    expect(fake.calls).toHaveLength(0);
  });

  it("returns 404 for an unknown user", async () => {
    useDatabase({ profileExists: false });
    expect((await POST(json({ userId: OTHER }))).status).toBe(404);
  });

  it("refuses when either person blocked the other", async () => {
    useDatabase({ blocks: [{ blocker_id: OTHER, blocked_id: ME }] });
    expect((await POST(json({ userId: OTHER }))).status).toBe(403);
  });

  it("creates a pending request", async () => {
    const fake = useDatabase({});

    const response = await POST(json({ userId: OTHER }));

    expect(response.status).toBe(201);
    expect((await response.json()).data).toEqual({
      id: REQUEST_ID,
      status: "pending",
    });

    const insert = fake.calls.find(
      (call) => call.table === "friend_requests" && call.operation === "insert",
    );
    expect(insert?.payload).toEqual({ requester_id: ME, addressee_id: OTHER });
  });

  it("accepts instead when they already asked me", async () => {
    const fake = useDatabase({
      request: {
        id: REQUEST_ID,
        requester_id: OTHER,
        addressee_id: ME,
        status: "pending",
      },
    });

    const response = await POST(json({ userId: OTHER }));

    expect(response.status).toBe(200);
    expect((await response.json()).data.status).toBe("accepted");
    expect(
      fake.calls.some(
        (call) => call.table === "friend_requests" && call.operation === "update",
      ),
    ).toBe(true);
  });

  it("returns 409 when already friends", async () => {
    useDatabase({
      request: {
        id: REQUEST_ID,
        requester_id: OTHER,
        addressee_id: ME,
        status: "accepted",
      },
    });

    expect((await POST(json({ userId: OTHER }))).status).toBe(409);
  });
});

describe("PATCH /api/friends/requests/[requestId]", () => {
  it("lets the receiver accept", async () => {
    const fake = useDatabase({
      request: {
        id: REQUEST_ID,
        requester_id: OTHER,
        addressee_id: ME,
        status: "pending",
      },
    });

    const response = await PATCH(json({ action: "accept" }, "PATCH"), context);

    expect(response.status).toBe(200);
    expect(
      fake.calls.find((call) => call.operation === "update")?.payload,
    ).toMatchObject({ status: "accepted" });
  });

  it("does not let the sender accept their own request", async () => {
    useDatabase({
      request: {
        id: REQUEST_ID,
        requester_id: ME,
        addressee_id: OTHER,
        status: "pending",
      },
    });

    const response = await PATCH(json({ action: "accept" }, "PATCH"), context);

    expect(response.status).toBe(404);
  });
});

describe("DELETE /api/friends/requests/[requestId]", () => {
  it("lets either person remove the request", async () => {
    const fake = useDatabase({
      request: {
        id: REQUEST_ID,
        requester_id: ME,
        addressee_id: OTHER,
        status: "accepted",
      },
    });

    const response = await DELETE(json({}, "DELETE"), context);

    expect(response.status).toBe(200);
    expect(fake.calls.some((call) => call.operation === "delete")).toBe(true);
  });

  it("hides requests between other people", async () => {
    const fake = useDatabase({
      request: {
        id: REQUEST_ID,
        requester_id: OTHER,
        addressee_id: "44444444-4444-4444-8444-444444444444",
        status: "pending",
      },
    });

    const response = await DELETE(json({}, "DELETE"), context);

    expect(response.status).toBe(404);
    expect(fake.calls.some((call) => call.operation === "delete")).toBe(false);
  });
});
