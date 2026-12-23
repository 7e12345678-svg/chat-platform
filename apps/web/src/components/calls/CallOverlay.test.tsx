import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { IDLE_CALL, type CallSnapshot } from "@/lib/calls/call-controller";

const ringtone = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn() }));
vi.mock("@/lib/chat/notifications", () => ({
  startRingtone: () => {
    ringtone.start();
    return ringtone.stop;
  },
}));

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

  it("rings only while the call comes in, and stops when it is answered", () => {
    const show = (phase: CallSnapshot["phase"]) => (
      <CallOverlay call={withPhase({ phase })} peerName="Dara" {...handlers()} />
    );
    ringtone.start.mockClear();
    ringtone.stop.mockClear();

    const { rerender } = render(show("outgoing"));
    expect(ringtone.start).not.toHaveBeenCalled();

    rerender(show("incoming"));
    expect(ringtone.start).toHaveBeenCalledTimes(1);
    expect(ringtone.stop).not.toHaveBeenCalled();

    rerender(show("connecting"));
    expect(ringtone.stop).toHaveBeenCalledTimes(1);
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

  it("shows Reconnecting… while the connection is coming back", () => {
    render(
      <CallOverlay
        call={withPhase({ phase: "active", connectedAt: Date.now(), reconnecting: true })}
        peerName="Dara"
        {...handlers()}
      />,
    );

    expect(screen.getByRole("status").textContent).toBe("Reconnecting…");
  });
});

describe("CallOverlay: remote sound", () => {
  const remoteStream = { getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream;

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("plays the other person's voice through <audio>", async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);

    const { container } = render(
      <CallOverlay
        call={withPhase({ phase: "active", connectedAt: Date.now(), remoteStream })}
        peerName="Dara"
        {...handlers()}
      />,
    );
    await act(async () => undefined);

    const audio = container.querySelector("audio") as HTMLAudioElement & { srcObject: unknown };
    expect(audio.srcObject).toBe(remoteStream);
    expect(play).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Tap to turn on sound" })).toBeNull();
  });

  it("offers a button when the browser blocks autoplay, and plays on tap", async () => {
    const blocked = Object.assign(new Error("autoplay"), { name: "NotAllowedError" });
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockRejectedValueOnce(blocked)
      .mockResolvedValue(undefined);

    render(
      <CallOverlay
        call={withPhase({ phase: "active", connectedAt: Date.now(), remoteStream })}
        peerName="Dara"
        {...handlers()}
      />,
    );
    await act(async () => undefined);

    const button = screen.getByRole("button", { name: "Tap to turn on sound" });

    await act(async () => {
      fireEvent.click(button);
    });

    expect(play).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Tap to turn on sound" })).toBeNull();
  });
  it("shows the other person's screen when they start sharing mid voice call", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const stream = {
      getTracks: () => [],
      getVideoTracks: () => [{ kind: "video" }],
      getAudioTracks: () => [],
    } as unknown as MediaStream;
    const call = withPhase({ phase: "active", connectedAt: Date.now(), remoteStream: stream });

    const { container, rerender } = render(<CallOverlay call={call} peerName="Dara" {...handlers()} />);
    expect(container.querySelector("video")).toBeNull();

    // Same stream, now with their screen: the <video> appears later.
    await act(async () => {
      rerender(<CallOverlay call={{ ...call, remoteScreenSharing: true }} peerName="Dara" {...handlers()} />);
    });

    const video = screen.getByLabelText("Dara's screen") as HTMLVideoElement & { srcObject: unknown };
    expect(video.srcObject).toBe(stream);
    vi.restoreAllMocks();
  });
});
