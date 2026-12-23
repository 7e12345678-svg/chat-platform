import type { UploadedPart } from "@/lib/live/r2";
import { RECORDING_PART_BYTES } from "@/lib/live/shared";

/* ============================================================
 * The live's recording, made in the host's browser.
 *
 * MediaRecorder hands over a piece every 4 seconds. Pieces are
 * joined into 8 MiB parts (R2 wants every part but the last the
 * same size) and uploaded one at a time, straight to R2 through
 * links the server signs. Parts already uploaded survive a dead
 * phone: the server completes the file from them.
 *
 * On a weak connection parts wait in memory, and a part is tried
 * again for about a minute (a phone changing networks). Past
 * 64 MiB waiting, or after that minute, recording stops (never the
 * live); the parts already uploaded are kept.
 * ============================================================ */

/** Best first: MP4 plays everywhere (and seeks well). */
const MIME_CHOICES = [
  "video/mp4;codecs=avc1,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

export function pickRecordingMime(isTypeSupported: (type: string) => boolean): string | null {
  return (
    MIME_CHOICES.find((type) => {
      try {
        return isTypeSupported(type);
      } catch {
        return false;
      }
    }) ?? null
  );
}

const TIMESLICE_MS = 4000;
const VIDEO_BITS_PER_SECOND = 1_000_000;
const AUDIO_BITS_PER_SECOND = 64_000;
const MAX_WAITING_BYTES = 64 * 1024 * 1024;
/** Waits between the tries of a part: about a minute in all. */
const RETRY_WAITS_MS = [1000, 2000, 4000, 8000, 15_000, 30_000];
/** A part upload that takes longer is stopped and tried again. */
const PART_TIMEOUT_MS = 120_000;
/** If the browser never says the recorder stopped. */
const STOP_TIMEOUT_MS = 5000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface QueuedPart {
  partNumber: number;
  blob: Blob;
}

export interface LiveRecordingOptions {
  partBytes?: number;
  maxWaitingBytes?: number;
  fetcher?: typeof fetch;
  Recorder?: typeof MediaRecorder;
  onFailed?: () => void;
}

export class LiveRecording {
  private readonly partBytes: number;
  private readonly maxWaitingBytes: number;
  private readonly fetcher: typeof fetch;
  private readonly Recorder: typeof MediaRecorder | undefined;
  private readonly onFailed?: () => void;

  private recorder: MediaRecorder | null = null;
  private pending: Blob[] = [];
  private pendingBytes = 0;
  private queue: QueuedPart[] = [];
  /** Bytes of parts not uploaded yet (the one uploading too). */
  private queuedBytes = 0;
  private nextPartNumber = 1;
  private parts: UploadedPart[] = [];
  private uploading: Promise<void> | null = null;
  private hasFailed = false;
  private cancelled = false;
  private stopping: Promise<void> | null = null;
  /** Stops the part uploading now (after a failure). */
  private inflight: AbortController | null = null;

  constructor(
    private readonly stream: MediaStream,
    private readonly mime: string,
    private readonly signPart: (partNumber: number) => Promise<string>,
    options: LiveRecordingOptions = {},
  ) {
    this.partBytes = options.partBytes ?? RECORDING_PART_BYTES;
    this.maxWaitingBytes = options.maxWaitingBytes ?? MAX_WAITING_BYTES;
    this.fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
    this.Recorder = options.Recorder ?? (typeof MediaRecorder === "undefined" ? undefined : MediaRecorder);
    this.onFailed = options.onFailed;
  }

  get failed(): boolean {
    return this.hasFailed;
  }

  start(): void {
    if (!this.Recorder) {
      this.fail();
      return;
    }

    try {
      const recorder = new this.Recorder(this.stream, {
        mimeType: this.mime,
        videoBitsPerSecond: VIDEO_BITS_PER_SECOND,
        audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
      });
      recorder.ondataavailable = (event: BlobEvent) => this.add(event.data);
      recorder.onerror = () => this.fail();
      this.recorder = recorder;
      recorder.start(TIMESLICE_MS);
    } catch {
      this.fail();
    }
  }

  /** Drops everything without a word (the live already ended). */
  cancel(): void {
    this.cancelled = true;
    this.fail(false);
  }

  /**
   * Stops recording and queues what's left as the last part, without
   * waiting for the uploads: the camera can be let go right after.
   */
  stop(): Promise<void> {
    this.stopping ??= (async () => {
      if (this.hasFailed) return;
      await this.stopRecorder();
      if (!this.hasFailed) this.cut(true);
    })();

    return this.stopping;
  }

  /**
   * Stops, uploads the rest, and returns the parts R2 holds, in
   * order. After a failure, the parts uploaded before it (they are
   * whole, in order, so the file can still be completed from them).
   */
  async finish(): Promise<UploadedPart[]> {
    await this.stop();
    // After a failure the upload in flight was stopped: don't wait for it.
    while (this.uploading && !this.hasFailed) await this.uploading;

    return this.cancelled ? [] : [...this.parts].sort((a, b) => a.partNumber - b.partNumber);
  }

  private stopRecorder(): Promise<void> {
    const recorder = this.recorder;
    if (!recorder || recorder.state === "inactive") return Promise.resolve();

    return new Promise((resolve) => {
      const timer = setTimeout(resolve, STOP_TIMEOUT_MS);
      recorder.onstop = () => {
        clearTimeout(timer);
        resolve();
      };
      recorder.stop();
    });
  }

  private add(blob: Blob | null | undefined) {
    if (this.hasFailed || !blob || blob.size === 0) return;

    this.pending.push(blob);
    this.pendingBytes += blob.size;
    this.cut(false);

    if (this.pendingBytes + this.queuedBytes > this.maxWaitingBytes) {
      this.fail();
    }
  }

  /** Full parts from what's pending (and the rest too, at the end). */
  private cut(final: boolean) {
    while (this.pendingBytes >= this.partBytes || (final && this.pendingBytes > 0)) {
      const all = new Blob(this.pending, { type: this.mime });
      const size = Math.min(this.partBytes, this.pendingBytes);
      const part = all.slice(0, size);
      const rest = all.slice(size);

      this.pending = rest.size > 0 ? [rest] : [];
      this.pendingBytes = rest.size;
      this.queue.push({ partNumber: this.nextPartNumber, blob: part });
      this.nextPartNumber += 1;
      this.queuedBytes += part.size;
    }

    this.kick();
  }

  private kick() {
    if (this.uploading || this.hasFailed || this.queue.length === 0) return;

    this.uploading = this.uploadQueue().finally(() => {
      this.uploading = null;
      this.kick();
    });
  }

  private async uploadQueue() {
    while (this.queue.length > 0 && !this.hasFailed) {
      const next = this.queue[0];
      const etag = await this.uploadPart(next);

      if (this.hasFailed) return;
      if (!etag) {
        this.fail();
        return;
      }

      this.queue.shift();
      this.queuedBytes -= next.blob.size;
      this.parts.push({ partNumber: next.partNumber, etag });
    }
  }

  /** The part's ETag, or null when every try failed. */
  private async uploadPart(part: QueuedPart): Promise<string | null> {
    for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt += 1) {
      if (this.hasFailed) return null;

      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(), PART_TIMEOUT_MS);
      this.inflight = timeout;

      try {
        const url = await this.signPart(part.partNumber);
        const response = await this.fetcher(url, { method: "PUT", body: part.blob, signal: timeout.signal });
        const etag = response.ok ? response.headers.get("etag") : null;
        if (etag) return etag;
      } catch {
        // Tried again below.
      } finally {
        clearTimeout(timer);
        this.inflight = null;
      }

      if (attempt < RETRY_WAITS_MS.length) await wait(RETRY_WAITS_MS[attempt]);
    }

    return null;
  }

  private fail(tell = true) {
    if (this.hasFailed) return;

    this.hasFailed = true;
    this.pending = [];
    this.pendingBytes = 0;
    this.queue = [];
    this.queuedBytes = 0;
    this.inflight?.abort();

    if (this.recorder && this.recorder.state !== "inactive") {
      try {
        this.recorder.stop();
      } catch {
        // Already stopping.
      }
    }

    if (tell) this.onFailed?.();
  }
}
