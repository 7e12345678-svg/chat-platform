// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SfuError, closeTracks, createSfuSession, publishTracks, pullTracks, renegotiate } from "@/lib/live/sfu";

const BASE = "https://rtc.live.cloudflare.com/v1/apps/app-1";
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  vi.stubEnv("CLOUDFLARE_REALTIME_APP_ID", "app-1");
  vi.stubEnv("CLOUDFLARE_REALTIME_APP_TOKEN", "sfu-secret-token");
  vi.stubEnv("R2_ACCOUNT_ID", "acct");
  vi.stubEnv("R2_ACCESS_KEY_ID", "key-id");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "r2-secret");
  vi.stubEnv("R2_LIVE_BUCKET", "lives-bucket");
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const lastCall = () => {
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  const headers = new Headers(init.headers);
  return { url, method: init.method, headers, body: init.body ? JSON.parse(String(init.body)) : undefined };
};

describe("Cloudflare Realtime SFU", () => {
  it("opens a session", async () => {
    fetchMock.mockResolvedValue(json({ sessionId: "s-host" }));

    await expect(createSfuSession()).resolves.toBe("s-host");

    const call = lastCall();
    expect(call.url).toBe(`${BASE}/sessions/new`);
    expect(call.method).toBe("POST");
    expect(call.body).toBeUndefined();
    expect(call.headers.get("authorization")).toBe("Bearer sfu-secret-token");
  });

  it("publishes the host's audio and video", async () => {
    fetchMock.mockResolvedValue(
      json({
        requiresImmediateRenegotiation: false,
        tracks: [
          { mid: "0", trackName: "audio" },
          { mid: "1", trackName: "video" },
        ],
        sessionDescription: { type: "answer", sdp: "answer-sdp" },
      }),
    );

    await expect(
      publishTracks("s-host", "o", [
        { mid: "0", trackName: "audio" },
        { mid: "1", trackName: "video" },
      ]),
    ).resolves.toBe("answer-sdp");

    const call = lastCall();
    expect(call.url).toBe(`${BASE}/sessions/s-host/tracks/new`);
    expect(call.method).toBe("POST");
    expect(call.headers.get("content-type")).toBe("application/json");
    expect(call.body).toEqual({
      sessionDescription: { type: "offer", sdp: "o" },
      tracks: [
        { location: "local", mid: "0", trackName: "audio" },
        { location: "local", mid: "1", trackName: "video" },
      ],
    });
  });

  it("pulls a live for a viewer", async () => {
    fetchMock.mockResolvedValue(
      json({
        requiresImmediateRenegotiation: true,
        tracks: [
          { mid: "0", trackName: "audio", sessionId: "s-host" },
          { mid: "1", trackName: "video", sessionId: "s-host" },
        ],
        sessionDescription: { type: "offer", sdp: "offer-sdp" },
      }),
    );

    await expect(pullTracks("s-v", "s-host", ["audio", "video"])).resolves.toEqual({
      offerSdp: "offer-sdp",
      requiresRenegotiation: true,
      mids: ["0", "1"],
    });

    const call = lastCall();
    expect(call.url).toBe(`${BASE}/sessions/s-v/tracks/new`);
    expect(call.body).toEqual({
      tracks: [
        { location: "remote", sessionId: "s-host", trackName: "audio" },
        { location: "remote", sessionId: "s-host", trackName: "video" },
      ],
    });
  });

  it("answers back", async () => {
    fetchMock.mockResolvedValue(json({}));

    await renegotiate("s-v", "a");

    const call = lastCall();
    expect(call.url).toBe(`${BASE}/sessions/s-v/renegotiate`);
    expect(call.method).toBe("PUT");
    expect(call.body).toEqual({ sessionDescription: { type: "answer", sdp: "a" } });
  });

  it("cuts a viewer off: closes their tracks without asking their browser", async () => {
    fetchMock.mockResolvedValue(json({ tracks: [{ mid: "0" }, { mid: "1" }] }));

    await closeTracks("s-v", ["0", "1"]);

    const call = lastCall();
    expect(call.url).toBe(`${BASE}/sessions/s-v/tracks/close`);
    expect(call.method).toBe("PUT");
    expect(call.body).toEqual({ tracks: [{ mid: "0" }, { mid: "1" }], force: true });
  });

  it("fails clearly", async () => {
    fetchMock.mockResolvedValue(json({ errorCode: "invalid_request", errorDescription: "bad sdp" }, 400));
    const first = await createSfuSession().catch((error) => error);
    expect(first).toBeInstanceOf(SfuError);
    expect(first.status).toBe(400);
    expect(first.message).not.toContain("sfu-secret-token");

    fetchMock.mockResolvedValue(
      json({
        tracks: [{ trackName: "video", errorCode: "not_found", errorDescription: "track not found" }],
        sessionDescription: { type: "offer", sdp: "x" },
      }),
    );
    const second = await pullTracks("s-v", "s-host", ["audio", "video"]).catch((error) => error);
    expect(second).toBeInstanceOf(SfuError);
    expect(second.message).not.toContain("sfu-secret-token");

    fetchMock.mockResolvedValue(json({ errorCode: "session_error", errorDescription: "gone" }));
    await expect(renegotiate("s-v", "a")).rejects.toBeInstanceOf(SfuError);

    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await expect(createSfuSession()).rejects.toBeInstanceOf(SfuError);
  });

  it("refuses to work without settings", async () => {
    vi.stubEnv("CLOUDFLARE_REALTIME_APP_TOKEN", "");

    await expect(createSfuSession()).rejects.toBeInstanceOf(SfuError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
