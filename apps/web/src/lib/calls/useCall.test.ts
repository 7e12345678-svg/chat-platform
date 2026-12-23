import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CallSignalRow } from "@/lib/chat/realtime";

const channel = vi.hoisted(() => ({
  signal: (() => undefined) as (signal: unknown) => void,
  ready: (() => undefined) as () => void,
}));

vi.mock("@/lib/chat/realtime", () => ({
  subscribeToCallSignals: (_userId: string, onSignal: (signal: unknown) => void, onReady: () => void) => {
    channel.signal = onSignal;
    channel.ready = onReady;
    return { unsubscribe: () => undefined };
  },
}));
vi.mock("./ice-config", () => ({ loadIceServers: async () => [] }));

import { useCall } from "./useCall";

const offer: CallSignalRow = {
  id: "s1",
  conversation_id: "c1",
  call_id: "call-1",
  from_user_id: "dara",
  to_user_id: "me",
  kind: "offer",
  payload: { sdp: "v=0", video: false },
  created_at: "2026-12-23T08:00:00.000Z",
};

/** What the server says is ringing. */
let ringing: CallSignalRow[];
const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, data: ringing }), { status: 200 }));

beforeEach(() => {
  ringing = [];
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("useCall: a call that began before the app was listening", () => {
  it("rings when the app is opened from the notification", async () => {
    ringing = [offer];
    const { result } = renderHook(() => useCall("me"));

    act(() => channel.ready());

    await waitFor(() => expect(result.current.call).toMatchObject({ phase: "incoming", callId: "call-1", peerId: "dara" }));
    expect(fetchMock).toHaveBeenCalledWith("/api/calls/signal", { cache: "no-store" });
  });

  it("rings when the app comes back to the screen", async () => {
    const { result } = renderHook(() => useCall("me"));
    act(() => channel.ready());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    ringing = [offer];
    act(() => void document.dispatchEvent(new Event("visibilitychange")));

    await waitFor(() => expect(result.current.call.phase).toBe("incoming"));
  });

  it("asks nothing while it goes to the background", async () => {
    renderHook(() => useCall("me"));
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);

    act(() => void document.dispatchEvent(new Event("visibilitychange")));

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stays quiet without a connection", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { result } = renderHook(() => useCall("me"));

    act(() => channel.ready());
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    expect(result.current.call.phase).toBe("idle");
  });
});
