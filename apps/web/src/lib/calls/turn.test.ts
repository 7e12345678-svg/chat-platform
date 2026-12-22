import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TURN_TTL_SECONDS, clearTurnCache, getTurnIceServers } from "./turn";

const ICE = [
  { urls: ["stun:stun.cloudflare.com:3478"] },
  { urls: ["turn:turn.cloudflare.com:3478?transport=udp"], username: "user", credential: "secret" },
];

const answer = (body: unknown, status = 201) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

const fetcher = vi.fn();

beforeEach(() => {
  clearTurnCache();
  fetcher.mockReset();
  fetcher.mockImplementation(() => answer({ iceServers: ICE }));
  vi.stubEnv("CLOUDFLARE_TURN_KEY_ID", "key-id");
  vi.stubEnv("CLOUDFLARE_TURN_KEY_API_TOKEN", "k1-token");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("getTurnIceServers", () => {
  it("asks Cloudflare for credentials that last a day", async () => {
    expect(await getTurnIceServers(fetcher)).toEqual(ICE);

    const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://rtc.live.cloudflare.com/v1/turn/keys/key-id/credentials/generate-ice-servers");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: "Bearer k1-token", "Content-Type": "application/json" });
    expect(JSON.parse(String(init.body))).toEqual({ ttl: TURN_TTL_SECONDS });
  });

  it("hands out the same credentials while more than half their life is left", async () => {
    const start = 1_000_000;

    await getTurnIceServers(fetcher, start);
    await getTurnIceServers(fetcher, start + (TURN_TTL_SECONDS / 2 - 60) * 1000);
    expect(fetcher).toHaveBeenCalledTimes(1);

    await getTurnIceServers(fetcher, start + (TURN_TTL_SECONDS / 2 + 1) * 1000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("asks once when many calls start together", async () => {
    await Promise.all([getTurnIceServers(fetcher), getTurnIceServers(fetcher), getTurnIceServers(fetcher)]);

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("is off without a key, and asks nobody", async () => {
    vi.stubEnv("CLOUDFLARE_TURN_KEY_ID", "");

    expect(await getTurnIceServers(fetcher)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("gives null when Cloudflare refuses, fails or answers something else", async () => {
    fetcher.mockImplementationOnce(() => answer({ error: "bad key" }, 401));
    expect(await getTurnIceServers(fetcher)).toBeNull();

    fetcher.mockImplementationOnce(() => Promise.reject(new TypeError("offline")));
    expect(await getTurnIceServers(fetcher)).toBeNull();

    fetcher.mockImplementationOnce(() => answer({ iceServers: [{ nope: true }] }));
    expect(await getTurnIceServers(fetcher)).toBeNull();
  });
});
