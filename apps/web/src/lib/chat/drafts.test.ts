import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearDrafts, readDraft, saveDraft, useDraft } from "./drafts";
import { clearOfflineData } from "@/lib/offline";

beforeEach(() => window.localStorage.clear());

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearDrafts();
});

describe("drafts", () => {
  it("keeps each chat's text apart", () => {
    saveDraft("a", "hello\nthere");
    saveDraft("b", "សួស្តី");

    expect(readDraft("a")).toBe("hello\nthere");
    expect(readDraft("b")).toBe("សួស្តី");
    expect(readDraft("c")).toBe("");
  });

  it("forgets a draft that is emptied, and leaves nothing behind", () => {
    saveDraft("a", "hello");
    saveDraft("a", "  \n");

    expect(readDraft("a")).toBe("");
    expect(window.localStorage.length).toBe(0);
  });

  it("is safe with odd chat ids and broken saved data", () => {
    expect(readDraft("constructor")).toBe("");
    window.localStorage.setItem("chat:drafts", "{oops");
    expect(readDraft("a")).toBe("");
    window.localStorage.setItem("chat:drafts", '{"a":5,"b":"ok"}');
    expect(readDraft("a")).toBe("");
    expect(readDraft("b")).toBe("ok");
  });

  it("tells the chat list when a draft changes, here or in another tab", () => {
    const { result } = renderHook(() => useDraft("a"));
    expect(result.current).toBe("");

    act(() => saveDraft("a", "hi"));
    expect(result.current).toBe("hi");

    act(() => {
      window.localStorage.setItem("chat:drafts", '{"a":"from another tab"}');
      window.dispatchEvent(new StorageEvent("storage", { key: "chat:drafts" }));
    });
    expect(result.current).toBe("from another tab");
  });

  it("still works while the page is open when nothing can be saved", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    saveDraft("a", "hi");
    expect(readDraft("a")).toBe("hi");
  });

  it("is wiped with the other private data on sign-out", async () => {
    saveDraft("a", "secret");
    await clearOfflineData();

    expect(readDraft("a")).toBe("");
    expect(window.localStorage.getItem("chat:drafts")).toBeNull();
  });
});
