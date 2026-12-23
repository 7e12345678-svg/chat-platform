import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LiveRecording, pickRecordingMime } from "@/lib/live/recording";

const MiB = 1024 * 1024;

class FakeRecorder {
  static last: FakeRecorder | null = null;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  state: "inactive" | "recording" = "inactive";
  timeslice: number | undefined;
  /** What stop() hands over before "stop". */
  rest: Blob | null = null;

  constructor(
    public stream: MediaStream,
    public options: MediaRecorderOptions,
  ) {
    FakeRecorder.last = this;
  }

  start(timeslice?: number) {
    this.state = "recording";
    this.timeslice = timeslice;
  }

  stop() {
    this.state = "inactive";
    queueMicrotask(() => {
      if (this.rest) this.ondataavailable?.({ data: this.rest });
      this.onstop?.();
    });
  }

  emit(bytes: number) {
    this.ondataavailable?.({ data: new Blob([new Uint8Array(bytes)]) });
  }
}

const stream = {} as MediaStream;
const ok = (etag: string) => new Response(null, { status: 200, headers: { ETag: etag } });

function setup(fetcher = vi.fn<typeof fetch>(), options: { maxWaitingBytes?: number } = {}) {
  const signPart = vi.fn(async (partNumber: number) => `https://r2.example/part-${partNumber}`);
  const onFailed = vi.fn();
  const recording = new LiveRecording(stream, "video/mp4", signPart, {
    fetcher,
    Recorder: FakeRecorder as unknown as typeof MediaRecorder,
    onFailed,
    ...options,
  });
  recording.start();
  return { recording, recorder: FakeRecorder.last!, signPart, fetcher, onFailed };
}

const uploadedSizes = (fetcher: ReturnType<typeof vi.fn<typeof fetch>>) =>
  fetcher.mock.calls.map(([, init]) => (init?.body as Blob).size);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("pickRecordingMime", () => {
  it("prefers MP4, falls back to WebM, null when nothing records", () => {
    expect(pickRecordingMime(() => true)).toBe("video/mp4;codecs=avc1,mp4a.40.2");
    expect(pickRecordingMime((type) => type === "video/mp4")).toBe("video/mp4");
    expect(pickRecordingMime((type) => type.startsWith("video/webm;codecs=vp8"))).toBe("video/webm;codecs=vp8,opus");
    expect(pickRecordingMime((type) => type === "video/webm")).toBe("video/webm");
    expect(pickRecordingMime(() => false)).toBeNull();
  });
});

describe("LiveRecording", () => {
  it("records at about 1 Mbit/s, a piece every 4 seconds", () => {
    const { recorder } = setup();

    expect(recorder.options).toEqual({ mimeType: "video/mp4", videoBitsPerSecond: 1_000_000, audioBitsPerSecond: 64_000 });
    expect(recorder.timeslice).toBe(4000);
  });

  it("uploads 8 MiB parts in order and the rest at the end", async () => {
    const fetcher = vi.fn<typeof fetch>(async (url) => ok(`"e-${String(url).split("-").at(-1)}"`));
    const { recording, recorder, signPart } = setup(fetcher);

    for (let i = 0; i < 20; i += 1) recorder.emit(MiB);
    await vi.advanceTimersByTimeAsync(0);

    expect(uploadedSizes(fetcher)).toEqual([8 * MiB, 8 * MiB]);

    const parts = await recording.finish();

    expect(signPart.mock.calls.map(([n]) => n)).toEqual([1, 2, 3]);
    expect(uploadedSizes(fetcher)).toEqual([8 * MiB, 8 * MiB, 4 * MiB]);
    expect(fetcher.mock.calls.every(([, init]) => init?.method === "PUT")).toBe(true);
    expect(parts).toEqual([
      { partNumber: 1, etag: '"e-1"' },
      { partNumber: 2, etag: '"e-2"' },
      { partNumber: 3, etag: '"e-3"' },
    ]);
    expect(recording.failed).toBe(false);
  });

  it("keeps what the recorder hands over when it stops", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => ok('"e"'));
    const { recording, recorder } = setup(fetcher);
    recorder.rest = new Blob([new Uint8Array(1000)]);

    await recording.finish();

    expect(uploadedSizes(fetcher)).toEqual([1000]);
  });

  it("retries a part that failed twice", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("network"))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValue(ok('"e-1"'));
    const { recording, recorder, onFailed } = setup(fetcher);

    for (let i = 0; i < 8; i += 1) recorder.emit(MiB);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetcher).toHaveBeenCalledTimes(3);

    await expect(recording.finish()).resolves.toEqual([{ partNumber: 1, etag: '"e-1"' }]);
    expect(onFailed).not.toHaveBeenCalled();
  });

  it("keeps trying a part for about a minute (a phone changing networks)", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("network"));
    const { recording, recorder, onFailed } = setup(fetcher);

    for (let i = 0; i < 8; i += 1) recorder.emit(MiB);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(recording.failed).toBe(false);

    fetcher.mockResolvedValue(ok('"e-1"'));
    await vi.advanceTimersByTimeAsync(30_000);

    expect(recording.failed).toBe(false);
    expect(onFailed).not.toHaveBeenCalled();
    await expect(recording.finish()).resolves.toEqual([{ partNumber: 1, etag: '"e-1"' }]);
  });

  it("gives a part up after about a minute: failed, onFailed, finish ⇒ []", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 403 }));
    const { recording, recorder, onFailed } = setup(fetcher);

    for (let i = 0; i < 8; i += 1) recorder.emit(MiB);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(recording.failed).toBe(false);
    await vi.advanceTimersByTimeAsync(15_000);

    expect(fetcher).toHaveBeenCalledTimes(7);
    expect(recording.failed).toBe(true);
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(recorder.state).toBe("inactive");
    await expect(recording.finish()).resolves.toEqual([]);
  });

  it("keeps the parts already uploaded when a later part fails", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(ok('"e-1"'))
      .mockResolvedValue(new Response(null, { status: 500 }));
    const { recording, recorder } = setup(fetcher);

    for (let i = 0; i < 16; i += 1) recorder.emit(MiB);
    await vi.advanceTimersByTimeAsync(70_000);

    expect(recording.failed).toBe(true);
    await expect(recording.finish()).resolves.toEqual([{ partNumber: 1, etag: '"e-1"' }]);
  });

  it("tries again when an upload hangs", async () => {
    const hanging = (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("timed out", "AbortError")));
      });
    const fetcher = vi.fn<typeof fetch>().mockImplementationOnce(hanging).mockResolvedValue(ok('"e-1"'));
    const { recording, recorder } = setup(fetcher);

    for (let i = 0; i < 8; i += 1) recorder.emit(MiB);
    await vi.advanceTimersByTimeAsync(119_000);
    expect(fetcher).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2_000);

    expect(fetcher).toHaveBeenCalledTimes(2);
    await expect(recording.finish()).resolves.toEqual([{ partNumber: 1, etag: '"e-1"' }]);
  });

  it("stop() ends the recorder and queues the last part before the uploads finish", async () => {
    let release: (response: Response) => void = () => {};
    const fetcher = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );
    const { recording, recorder } = setup(fetcher);
    for (let i = 0; i < 9; i += 1) recorder.emit(MiB);
    await vi.advanceTimersByTimeAsync(0);

    await recording.stop();
    expect(recorder.state).toBe("inactive");

    const finished = recording.finish();
    release(ok('"e-1"'));
    await vi.advanceTimersByTimeAsync(0);
    release(ok('"e-2"'));

    await expect(finished).resolves.toEqual([
      { partNumber: 1, etag: '"e-1"' },
      { partNumber: 2, etag: '"e-2"' },
    ]);
    expect(uploadedSizes(fetcher)).toEqual([8 * MiB, MiB]);
  });

  it("stops recording when more than 64 MiB wait", async () => {
    // The upload never finishes (a very weak connection).
    const fetcher = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}));
    const { recording, recorder, onFailed } = setup(fetcher);

    for (let i = 0; i < 64; i += 1) recorder.emit(MiB);
    await vi.advanceTimersByTimeAsync(0);
    expect(recording.failed).toBe(false);

    recorder.emit(MiB);

    expect(recording.failed).toBe(true);
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(recorder.state).toBe("inactive");
    await expect(recording.finish()).resolves.toEqual([]);
  });

  it("drops everything quietly when cancelled (the live already ended)", async () => {
    const fetcher = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}));
    const { recording, recorder, onFailed } = setup(fetcher);
    for (let i = 0; i < 9; i += 1) recorder.emit(MiB);
    await vi.advanceTimersByTimeAsync(0);

    recording.cancel();
    recorder.emit(MiB);

    expect(recorder.state).toBe("inactive");
    expect(onFailed).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(1);
    await expect(recording.finish()).resolves.toEqual([]);
  });

  it("fails when the browser's recorder fails", async () => {
    const { recording, recorder, onFailed } = setup();

    recorder.onerror?.();

    expect(recording.failed).toBe(true);
    expect(onFailed).toHaveBeenCalledTimes(1);
  });
});
