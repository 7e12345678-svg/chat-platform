import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { checkConversationMembership } from "@/lib/chat/membership";
import {
  createFakeSupabase,
  filterValue,
  type FakeResult,
} from "@/test/fakeSupabase";

function clientReturning(result: FakeResult) {
  const fake = createFakeSupabase(() => result);
  return {
    supabase: fake.client as unknown as SupabaseClient,
    calls: fake.calls,
  };
}

describe("checkConversationMembership", () => {
  it("allows a member", async () => {
    const { supabase, calls } = clientReturning({
      data: { conversation_id: "c1" },
      error: null,
    });

    const result = await checkConversationMembership(supabase, "c1", "u1");

    expect(result).toEqual({ ok: true, role: "member" });
    expect(calls[0].table).toBe("conversation_members");
    expect(filterValue(calls[0], "eq", "conversation_id")).toBe("c1");
    expect(filterValue(calls[0], "eq", "user_id")).toBe("u1");
  });

  it("returns the owner role", async () => {
    const { supabase } = clientReturning({
      data: { conversation_id: "c1", role: "owner" },
      error: null,
    });

    const result = await checkConversationMembership(supabase, "c1", "u1");

    expect(result).toEqual({ ok: true, role: "owner" });
  });

  it("returns 403 for a non-member", async () => {
    const { supabase } = clientReturning({ data: null, error: null });

    const result = await checkConversationMembership(supabase, "c1", "u2");

    expect(result).toMatchObject({ ok: false, status: 403 });
  });

  it("returns 500 when the query fails", async () => {
    const { supabase } = clientReturning({
      data: null,
      error: { message: "boom" },
    });

    const result = await checkConversationMembership(supabase, "c1", "u1");

    expect(result).toMatchObject({ ok: false, status: 500 });
  });
});
