import { describe, expect, it } from "vitest";

import { describeCall, readCallInfo } from "./call-info";

describe("call info", () => {
  it("reads only well-formed call info", () => {
    expect(readCallInfo(null)).toBeNull();
    expect(readCallInfo({ status: "ended" })).toBeNull();
    expect(readCallInfo({ callId: "c", status: "weird", video: 1 })).toEqual({
      callId: "c",
      video: true,
      group: false,
      status: "ended",
    });
  });

  it("describes calls from each side", () => {
    expect(describeCall({ callId: "c", video: false, group: false, status: "ended", durationMs: 125_000 }, true)).toBe(
      "📞 Voice call · 2m 5s",
    );
    expect(describeCall({ callId: "c", video: true, group: false, status: "missed" }, true)).toBe(
      "📹 Video call · no answer",
    );
    expect(describeCall({ callId: "c", video: true, group: false, status: "missed" }, false)).toBe(
      "📹 Missed video call",
    );
    expect(describeCall({ callId: "c", video: false, group: true, status: "ongoing" }, false)).toBe(
      "📞 Group call · in progress",
    );
  });
});
