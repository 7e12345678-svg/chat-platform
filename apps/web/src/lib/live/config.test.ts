// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { liveReady, readLiveConfig } from "@/lib/live/config";

const SETTINGS = {
  CLOUDFLARE_REALTIME_APP_ID: "app-1",
  CLOUDFLARE_REALTIME_APP_TOKEN: "sfu-secret",
  R2_ACCOUNT_ID: "acct",
  R2_ACCESS_KEY_ID: "key-id",
  R2_SECRET_ACCESS_KEY: "r2-secret",
  R2_LIVE_BUCKET: "lives-bucket",
};

function stubAll() {
  for (const [name, value] of Object.entries(SETTINGS)) vi.stubEnv(name, value);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("live settings", () => {
  it("is ready only with all six settings", () => {
    stubAll();
    expect(liveReady()).toBe(true);
    expect(readLiveConfig()).toEqual({
      sfuAppId: "app-1",
      sfuToken: "sfu-secret",
      r2AccountId: "acct",
      r2AccessKeyId: "key-id",
      r2SecretAccessKey: "r2-secret",
      r2Bucket: "lives-bucket",
    });

    for (const name of Object.keys(SETTINGS)) {
      stubAll();
      vi.stubEnv(name, "");
      expect(liveReady(), name).toBe(false);
      expect(readLiveConfig(), name).toBeNull();
    }
  });
});
