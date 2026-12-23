// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { CallSignalRow } from "@/lib/chat/realtime";

import { createSignalInbox } from "./signal-inbox";

const ME = "me";

const signal = (id: string, kind: CallSignalRow["kind"], from = "dara"): CallSignalRow => ({
  id,
  kind,
  from_user_id: from,
  to_user_id: ME,
  call_id: "call-1",
  conversation_id: "c1",
  payload: null,
  created_at: "2026-12-23T08:00:00.000Z",
});

function setup() {
  const got: string[] = [];
  return { got, inbox: createSignalInbox(ME, (item) => got.push(item.id)) };
}

describe("createSignalInbox", () => {
  it("passes on each signal once, live or loaded", () => {
    const { got, inbox } = setup();

    inbox.receive(signal("offer", "offer"));
    inbox.replay([signal("offer", "offer"), signal("ice", "ice")]);
    inbox.receive(signal("ice", "ice"));

    expect(got).toEqual(["offer", "ice"]);
  });

  it("doesn't ring for a call that ended while it was loading", () => {
    const { got, inbox } = setup();

    inbox.receive(signal("end", "end"));
    inbox.replay([signal("offer", "offer")]);

    expect(got).toEqual(["end"]);
  });

  it("doesn't ring for a call my other device took while it was loading", () => {
    const { got, inbox } = setup();

    inbox.receive(signal("mine", "answer", ME));
    inbox.replay([signal("offer", "offer")]);

    expect(got).toEqual(["mine"]);
  });

  it("still passes on live signals of a call that was answered here", () => {
    const { got, inbox } = setup();

    inbox.receive(signal("mine", "answer", ME));
    inbox.receive(signal("restart", "offer"));

    expect(got).toEqual(["mine", "restart"]);
  });
});
