import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { IDLE_CALL, type CallSnapshot } from "@/lib/calls/call-controller";

import { CallOverlay, formatCallDuration } from "./CallOverlay";

const handlers = () => ({
  onAccept: vi.fn(),
  onDecline: vi.fn(),
  onHangUp: vi.fn(),
  onToggleMute: vi.fn(),
  onToggleCamera: vi.fn(),
});

const withPhase = (patch: Partial<CallSnapshot>): CallSnapshot => ({
  ...IDLE_CALL,
  callId: "call-1",
  conversationId: "c1",
  peerId: "dara",
  ...patch,
});

describe("formatCallDuration", () => {
  it("formats minutes and hours", () => {
    expect(formatCallDuration(5)).toBe("0:05");
    expect(formatCallDuration(65)).toBe("1:05");
    expect(formatCallDuration(3723)).toBe("1:02:03");
  });
});

describe("CallOverlay", () => {
  afterEach(cleanup);

  it("renders nothing while idle", () => {
    render(<CallOverlay call={IDLE_CALL} peerName="Dara" {...handlers()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers accept and decline for an incoming video call", () => {
    const actions = handlers();

    render(
      <CallOverlay
        call={withPhase({ phase: "incoming", video: true })}
        peerName="Dara"
        {...actions}
      />,
    );

    expect(screen.getByRole("status").textContent).toBe("Incoming video call…");

    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));

    expect(actions.onAccept).toHaveBeenCalled();
    expect(actions.onDecline).toHaveBeenCalled();
  });

  it("shows mute and hang up while calling (no camera button for voice)", () => {
    const actions = handlers();

    render(
      <CallOverlay
        call={withPhase({ phase: "outgoing", video: false })}
        peerName="Dara"
        {...actions}
      />,
    );

    expect(screen.getByRole("status").textContent).toBe("Calling…");
    expect(screen.queryByRole("button", { name: /camera/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Mute" }));
    fireEvent.click(screen.getByRole("button", { name: "Hang up" }));

    expect(actions.onToggleMute).toHaveBeenCalled();
    expect(actions.onHangUp).toHaveBeenCalled();
  });

  it("shows why the call ended", () => {
    render(
      <CallOverlay
        call={withPhase({ phase: "ended", endReason: "Declined" })}
        peerName="Dara"
        {...handlers()}
      />,
    );

    expect(screen.getByRole("status").textContent).toBe("Declined");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
