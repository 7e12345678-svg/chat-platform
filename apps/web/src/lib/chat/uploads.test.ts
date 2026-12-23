import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { checkStoredUpload } from "./uploads";

const MB = 1024 * 1024;
const info = vi.fn();
const remove = vi.fn(async () => ({ error: null }));
const supabase = { storage: { from: () => ({ info, remove }) } } as unknown as SupabaseClient;
const stored = (size: number, contentType: string) => info.mockResolvedValue({ data: { size, contentType }, error: null });

beforeEach(() => vi.clearAllMocks());

describe("checkStoredUpload", () => {
  it("accepts what is really there, and tells its real size", async () => {
    stored(9 * MB, "application/pdf");
    expect(await checkStoredUpload(supabase, "message-files", "p")).toEqual({ ok: true, size: 9 * MB, type: "application/pdf" });
  });

  it("reads a type with parameters", async () => {
    stored(10, "text/plain;charset=UTF-8");
    expect(await checkStoredUpload(supabase, "message-files", "p")).toMatchObject({ ok: true, type: "text/plain" });
  });

  it("refuses an upload that did not finish", async () => {
    info.mockResolvedValue({ data: null, error: new Error("not found") });
    expect(await checkStoredUpload(supabase, "message-files", "p")).toMatchObject({ ok: false });
  });

  it.each([
    ["message-files", 11 * MB, "application/pdf"],
    ["message-files", 10, "text/html"],
    ["message-images", 6 * MB, "image/png"],
    ["message-images", 10, "application/pdf"],
    ["message-images", 0, "image/png"],
  ] as const)("refuses and removes in %s: %i bytes of %s", async (bucket, size, type) => {
    stored(size, type);
    expect(await checkStoredUpload(supabase, bucket, "p")).toMatchObject({ ok: false });
    expect(remove).toHaveBeenCalledWith(["p"]);
  });
});
