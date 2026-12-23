// @vitest-environment node
import { spawnSync } from "node:child_process";
import path from "node:path";

import { describe, expect, it } from "vitest";

const APP = path.resolve(__dirname, "../../..");

function check(mode: string, origin?: string) {
  const result = spawnSync(
    process.execPath,
    ["--import", path.join(APP, "src/test/fakeR2Fetch.mjs"), path.join(APP, "scripts/check-live-storage.mjs"), ...(origin ? [origin] : [])],
    {
      cwd: APP,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "test",
        FAKE_R2_CORS: mode,
        R2_ACCOUNT_ID: "acct",
        R2_ACCESS_KEY_ID: "key-id",
        R2_SECRET_ACCESS_KEY: "secret",
        R2_LIVE_BUCKET: "lives",
      },
    },
  );
  return { status: result.status, out: `${result.stdout}${result.stderr}`.trim() };
}

describe("live:check (the owner's storage check)", () => {
  it("passes a bucket set up right, CORS included", () => {
    expect(check("good", "https://app.example")).toEqual({ status: 0, out: "OK" });
  });

  it("says when uploads don't show the ETag to the app", () => {
    expect(check("no-expose", "https://app.example")).toEqual({ status: 1, out: "FAILED at CORS expose ETag: ETag not exposed" });
  });

  it("asks the preflight the browser asks, Content-Type included", () => {
    expect(check("no-headers", "https://app.example")).toEqual({ status: 1, out: "FAILED at CORS for PUT: 403" });
  });

  it("checks storage alone without an address", () => {
    expect(check("no-expose")).toEqual({ status: 0, out: "OK" });
  });
});
