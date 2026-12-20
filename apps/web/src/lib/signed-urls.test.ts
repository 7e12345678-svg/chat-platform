// @vitest-environment node
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetCache } from "./cache";
import { asDownload, signUrls } from "./signed-urls";

const HOUR = 60 * 60;

/** Storage that says until when each URL works. */
function storage() {
  const signed: { bucket: string; paths: string[] }[] = [];
  const client = {
    storage: {
      from: (bucket: string) => ({
        createSignedUrls: async (paths: string[], seconds: number) => {
          signed.push({ bucket, paths });
          return {
            data: paths.map((path) =>
              path.includes("gone")
                ? { path, signedUrl: null, error: "Either the object does not exist or you do not have access to it" }
                : { path, signedUrl: `https://storage.test/${bucket}/${path}?token=${Date.now() / 1000 + seconds}`, error: null },
            ),
            error: null,
          };
        },
      }),
    },
  } as unknown as SupabaseClient;

  return { client, signed };
}

const worksUntil = (url: string) => Number(new URL(url).searchParams.get("token"));

beforeEach(() => {
  resetCache();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T10:00:00Z") });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("signUrls", () => {
  it("signs many files in one request, each once", async () => {
    const { client, signed } = storage();
    const urls = await signUrls(client, "posts", ["1.jpg", "2.jpg", "1.jpg"]);

    expect([...urls.keys()]).toEqual(["1.jpg", "2.jpg"]);
    expect(signed).toEqual([{ bucket: "posts", paths: ["1.jpg", "2.jpg"] }]);
  });

  it("gives the same URL again, so the browser can reuse the photo", async () => {
    const { client, signed } = storage();
    const first = await signUrls(client, "posts", ["1.jpg"]);

    vi.setSystemTime(Date.now() + 30 * 60 * 1000);
    const second = await signUrls(client, "posts", ["1.jpg", "2.jpg"]);

    expect(second.get("1.jpg")).toBe(first.get("1.jpg"));
    expect(signed.at(-1)).toEqual({ bucket: "posts", paths: ["2.jpg"] });
  });

  it("a URL handed out always works for at least another hour", async () => {
    const { client } = storage();

    for (let minute = 0; minute < 200; minute += 7) {
      const url = (await signUrls(client, "posts", ["1.jpg"])).get("1.jpg")!;
      expect(worksUntil(url) - Date.now() / 1000).toBeGreaterThanOrEqual(HOUR);
      vi.setSystemTime(Date.now() + 7 * 60 * 1000);
    }
  });

  it("keeps the same path of two buckets apart", async () => {
    const { client } = storage();

    expect((await signUrls(client, "posts", ["1.jpg"])).get("1.jpg")).toContain("/posts/");
    expect((await signUrls(client, "stories", ["1.jpg"])).get("1.jpg")).toContain("/stories/");
  });

  it("leaves out files that are gone and asks again next time", async () => {
    const { client, signed } = storage();

    expect((await signUrls(client, "posts", ["gone.jpg"])).size).toBe(0);
    await signUrls(client, "posts", ["gone.jpg"]);
    expect(signed).toHaveLength(2);
  });

  it("shows the page without photos when storage fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const client = {
      storage: { from: () => ({ createSignedUrls: async () => ({ data: null, error: { message: "storage is away" } }) }) },
    } as unknown as SupabaseClient;

    expect((await signUrls(client, "posts", ["1.jpg"])).size).toBe(0);
  });

  it("asks nothing for no files", async () => {
    const { client, signed } = storage();
    expect((await signUrls(client, "posts", [])).size).toBe(0);
    expect(signed).toEqual([]);
  });
});

describe("asDownload", () => {
  it("adds the file's own name, whatever the language", () => {
    const url = asDownload("https://storage.test/files/a.pdf?token=t", "របាយការណ៍ 1&2.pdf");

    expect(new URL(url).searchParams.get("download")).toBe("របាយការណ៍ 1&2.pdf");
    expect(new URL(url).searchParams.get("token")).toBe("t");
  });
});
