import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiScheduledMessage } from "./scheduled-shared";
import { useScheduledMessages } from "./useScheduledMessages";

const NOW = Date.parse("2026-12-22T10:00:00.000Z");

const item = (id: string, minutesAhead: number): ApiScheduledMessage => ({
  id,
  text: `Message ${id}`,
  sendAt: new Date(NOW + minutesAhead * 60_000).toISOString(),
  createdAt: new Date(NOW).toISOString(),
});

type Reply = { status?: number; body: unknown };

let replies: Record<string, Reply[]>;
let fetchMock: ReturnType<typeof vi.fn>;

/** Answers in order per "METHOD url"; the last one repeats. */
function answer(method: string, url: string, ...list: Reply[]) {
  replies[`${method} ${url}`] = list;
}

const settle = () => act(async () => {
  await vi.advanceTimersByTimeAsync(0);
});

const calls = (method: string, url: string) =>
  fetchMock.mock.calls.filter(([called, init]) => called === url && ((init as RequestInit | undefined)?.method ?? "GET") === method).length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(NOW);
  replies = {};
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    const list = replies[key] ?? [{ status: 500, body: {} }];
    const reply = list.length > 1 ? list.shift()! : list[0];
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const LIST = "/api/conversations/team/scheduled";

describe("useScheduledMessages", () => {
  it("loads the open chat's waiting messages, next first", async () => {
    answer("GET", LIST, { body: { success: true, data: [item("later", 90), item("soon", 30)] } });

    const { result } = renderHook(() => useScheduledMessages("team", true));
    await settle();

    expect(result.current.items.map((x) => x.id)).toEqual(["soon", "later"]);
  });

  it("asks nothing where scheduling isn't offered", async () => {
    const { result } = renderHook(() => useScheduledMessages("team", false));
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.items).toEqual([]);
  });

  it("asks again when the next one is due, so the server sends it", async () => {
    answer(
      "GET",
      LIST,
      { body: { success: true, data: [item("soon", 5), item("later", 90)] } },
      { body: { success: true, data: [item("later", 90)] } },
    );

    const { result } = renderHook(() => useScheduledMessages("team", true));
    await settle();
    expect(calls("GET", LIST)).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4 * 60_000);
    });
    expect(calls("GET", LIST)).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000 + 1_000);
    });
    expect(calls("GET", LIST)).toBe(2);
    expect(result.current.items.map((x) => x.id)).toEqual(["later"]);
  });

  it("asks again when the app comes back from the background", async () => {
    answer("GET", LIST, { body: { success: true, data: [] } });
    renderHook(() => useScheduledMessages("team", true));
    await settle();

    document.dispatchEvent(new Event("visibilitychange"));
    await settle();

    expect(calls("GET", LIST)).toBe(2);
  });

  it("adds a new one in order, and takes one away when cancelled or sent", async () => {
    answer("GET", LIST, { body: { success: true, data: [item("a", 10), item("c", 60)] } });
    answer("POST", LIST, { status: 201, body: { success: true, data: item("b", 30) } });
    answer("DELETE", `${LIST}/a`, { body: { success: true } });
    answer("POST", `${LIST}/c`, { status: 201, body: { success: true, data: { id: "m1", text: "Message c" } } });

    const { result } = renderHook(() => useScheduledMessages("team", true));
    await settle();

    await act(async () => {
      expect(await result.current.schedule("Message b", new Date(NOW + 30 * 60_000))).toBeNull();
    });
    expect(result.current.items.map((x) => x.id)).toEqual(["a", "b", "c"]);
    const sent = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST")!;
    expect(JSON.parse((sent[1] as RequestInit).body as string)).toEqual({
      text: "Message b",
      sendAt: new Date(NOW + 30 * 60_000).toISOString(),
    });

    await act(async () => {
      expect(await result.current.cancel("a")).toBeNull();
    });
    await act(async () => {
      expect(await result.current.sendNow("c")).toBeNull();
    });
    expect(result.current.items.map((x) => x.id)).toEqual(["b"]);
  });

  it("explains a failure in the reader's words, and drops one that was already sent", async () => {
    answer("GET", LIST, { body: { success: true, data: [item("a", 10)] } });
    answer("POST", LIST, { status: 400, body: { success: false, message: "Pick a time at least 1 minute from now" } });
    answer("POST", `${LIST}/a`, { status: 404, body: { success: false, message: "This message was already sent or cancelled" } });

    const { result } = renderHook(() => useScheduledMessages("team", true));
    await settle();

    await act(async () => {
      expect(await result.current.schedule("Hi", new Date(NOW))).toBe("Pick a time at least 1 minute from now");
    });
    await act(async () => {
      expect(await result.current.sendNow("a")).toBe("This message was already sent or cancelled");
    });
    expect(result.current.items).toEqual([]);
  });

  it("never shows one chat's messages in another", async () => {
    answer("GET", LIST, { body: { success: true, data: [item("a", 10)] } });
    answer("GET", "/api/conversations/other/scheduled", { body: { success: true, data: [] } });

    const { result, rerender } = renderHook(({ id }) => useScheduledMessages(id, true), { initialProps: { id: "team" } });
    await settle();
    expect(result.current.items).toHaveLength(1);

    rerender({ id: "other" });
    expect(result.current.items).toEqual([]);
  });
});
