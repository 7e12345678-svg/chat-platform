/* ============================================================
 * A copy of the camera for the live's recording (browser).
 *
 * MediaRecorder stops or breaks when its video track changes
 * (switching to the back camera). So it records a canvas that
 * draws whatever camera is in use — black while the camera is
 * off — plus the microphone. The canvas keeps the camera's
 * first size; another camera's picture is fitted inside it.
 *
 * Where a canvas can't be recorded, the camera itself is.
 * ============================================================ */

export interface RecordingMirror {
  stream: MediaStream;
  /** The camera now in use (null: none). */
  setVideo(track: MediaStreamTrack | null): void;
  stop(): void;
}

const FRAME_MS = 1000 / 30;
const FALLBACK_SIZE = { width: 1280, height: 720 };

export function createRecordingMirror(camera: MediaStream): RecordingMirror {
  const direct: RecordingMirror = { stream: camera, setVideo: () => {}, stop: () => {} };

  if (typeof document === "undefined") return direct;

  const canvas = document.createElement("canvas");
  if (typeof canvas.captureStream !== "function") return direct;

  const context = canvas.getContext("2d");
  if (!context) return direct;

  let track: MediaStreamTrack | null = camera.getVideoTracks()[0] ?? null;
  const settings = track?.getSettings?.() ?? {};
  canvas.width = settings.width || FALLBACK_SIZE.width;
  canvas.height = settings.height || FALLBACK_SIZE.height;

  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;

  const show = (next: MediaStreamTrack | null) => {
    track = next;
    video.srcObject = next ? new MediaStream([next]) : null;
    if (next) void video.play().catch(() => {});
  };

  const draw = () => {
    context.fillStyle = "#000";
    context.fillRect(0, 0, canvas.width, canvas.height);

    if (!track || !track.enabled || track.readyState !== "live" || !video.videoWidth || !video.videoHeight) return;

    // Fit inside, keeping the picture's shape.
    const scale = Math.min(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
    const width = video.videoWidth * scale;
    const height = video.videoHeight * scale;
    context.drawImage(video, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
  };

  show(track);
  draw();
  const timer = setInterval(draw, FRAME_MS);
  const canvasStream = canvas.captureStream(30);
  const stream = new MediaStream([...canvasStream.getVideoTracks(), ...camera.getAudioTracks()]);

  return {
    stream,
    setVideo: show,
    stop() {
      clearInterval(timer);
      canvasStream.getTracks().forEach((canvasTrack) => canvasTrack.stop());
      video.srcObject = null;
    },
  };
}
