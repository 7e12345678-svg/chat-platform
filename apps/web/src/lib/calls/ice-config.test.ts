import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearIceServerCache, loadIceServers } from "./ice-config";

const TURN = [{ urls: ["turn:turn.cloudflare.com:3478?transport=udp"], username: "u", credential: "c" }];

const ok = (data: unknown) =>
  Promise.resolve(new Response(JSON.stringify({ success: true, data }), { status: 200 }));

const fetcher = vi.fn();

beforeEach(() => {
  clearIceServerCache();
  fetcher.mockReset();
  fetcher.mockImplementation(() => ok({ iceServers: TURN, relay: true }));
});

describe("loadIceServers", () => {
  it("uses the servers the app hands out", async () => {
    expect(await loadIceServers(fetcher)).toEqual(TURN);
    expect(fetcher).toHaveBeenCalledWith("/api/calls/ice-servers", expect.objectContaining({ cache: "no-store" }));
  });

  it("keeps them for an hour, then asks again", async () => {
    const start = 5_000_000;

    await loadIceServers(fetcher, start);
    await loadIceServers(fetcher, start + 59 * 60_000);
    expect(fetcher).toHaveBeenCalledTimes(1);

    await loadIceServers(fetcher, start + 61 * 60_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("asks once when called together", async () => {
    await Promise.all([loadIceServers(fetcher), loadIceServers(fetcher)]);

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("falls back to STUN when the app can't be asked, and tries again next time", async () => {
    fetcher.mockImplementationOnce(() => Promise.reject(new TypeError("offline")));

    const servers = await loadIceServers(fetcher);
    expect(servers[0].urls).toEqual(expect.arrayContaining([expect.stringMatching(/^stun:/)]));

    expect(await loadIceServers(fetcher)).toEqual(TURN);
  });

  it("falls back to STUN on an error answer or an empty list", async () => {
    fetcher.mockImplementationOnce(() => Promise.resolve(new Response("{}", { status: 401 })));
    expect((await loadIceServers(fetcher))[0].urls).toEqual(expect.arrayContaining([expect.stringMatching(/^stun:/)]));

    fetcher.mockImplementationOnce(() => ok({ iceServers: [] }));
    expect((await loadIceServers(fetcher))[0].urls).toEqual(expect.arrayContaining([expect.stringMatching(/^stun:/)]));
  });
});
