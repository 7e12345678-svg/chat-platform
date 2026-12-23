import { readLiveConfig } from "@/lib/live/config";

/* ============================================================
 * Cloudflare Realtime SFU (server only).
 *
 * The host's browser sends its audio and video to Cloudflare's
 * video server once; every viewer pulls them from there. This
 * server talks to Cloudflare with the app's secret token, which
 * never reaches a browser: browsers send their SDP here and get
 * Cloudflare's answer back.
 *
 * Errors carry the step, the HTTP status and Cloudflare's short
 * error code — never the token.
 * ============================================================ */

export class SfuError extends Error {
  status: number;

  constructor(step: string, status: number, code?: string) {
    super(`SFU ${step} failed (${status}${code ? `, ${code}` : ""})`);
    this.name = "SfuError";
    this.status = status;
  }
}

interface SessionDescription {
  type: "offer" | "answer";
  sdp: string;
}

interface SfuTrack {
  mid?: string;
  trackName?: string;
  sessionId?: string;
  errorCode?: string;
  errorDescription?: string;
}

interface SfuAnswer {
  sessionId?: string;
  requiresImmediateRenegotiation?: boolean;
  tracks?: SfuTrack[];
  sessionDescription?: SessionDescription;
  errorCode?: string;
  errorDescription?: string;
}

async function call(step: string, path: string, method: "POST" | "PUT", body?: unknown): Promise<SfuAnswer> {
  const config = readLiveConfig();
  if (!config) throw new SfuError(`${step}: not configured`, 503);

  let response: Response;
  try {
    response = await fetch(`https://rtc.live.cloudflare.com/v1/apps/${encodeURIComponent(config.sfuAppId)}${path}`, {
      method,
      headers: { Authorization: `Bearer ${config.sfuToken}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new SfuError(step, 502, "network");
  }

  const answer = (await response.json().catch(() => ({}))) as SfuAnswer;
  if (!response.ok || answer.errorCode) {
    throw new SfuError(step, response.ok ? 502 : response.status, answer.errorCode);
  }

  const failedTrack = answer.tracks?.find((track) => track.errorCode);
  if (failedTrack) throw new SfuError(step, 502, failedTrack.errorCode);

  return answer;
}

/** A new SFU session: one for the host, one per viewer. */
export async function createSfuSession(): Promise<string> {
  const answer = await call("new session", "/sessions/new", "POST");
  if (!answer.sessionId) throw new SfuError("new session", 502);
  return answer.sessionId;
}

/** Sends the host's tracks to the SFU; returns the answer SDP. */
export async function publishTracks(
  sessionId: string,
  offerSdp: string,
  tracks: { mid: string; trackName: string }[],
): Promise<string> {
  const answer = await call("publish", `/sessions/${encodeURIComponent(sessionId)}/tracks/new`, "POST", {
    sessionDescription: { type: "offer", sdp: offerSdp },
    tracks: tracks.map((track) => ({ location: "local", mid: track.mid, trackName: track.trackName })),
  });

  if (answer.sessionDescription?.type !== "answer" || !answer.sessionDescription.sdp) {
    throw new SfuError("publish", 502);
  }

  return answer.sessionDescription.sdp;
}

/** Pulls the host's tracks into a viewer's session; returns the SFU's offer. */
export async function pullTracks(
  sessionId: string,
  publisherSessionId: string,
  trackNames: string[],
): Promise<{ offerSdp: string; requiresRenegotiation: boolean; mids: string[] }> {
  const answer = await call("pull", `/sessions/${encodeURIComponent(sessionId)}/tracks/new`, "POST", {
    tracks: trackNames.map((trackName) => ({ location: "remote", sessionId: publisherSessionId, trackName })),
  });

  if (answer.sessionDescription?.type !== "offer" || !answer.sessionDescription.sdp) {
    throw new SfuError("pull", 502);
  }

  return {
    offerSdp: answer.sessionDescription.sdp,
    requiresRenegotiation: Boolean(answer.requiresImmediateRenegotiation),
    // The viewer's own track ids: what closeTracks needs to cut them off.
    mids: (answer.tracks ?? []).flatMap((track) => (track.mid ? [track.mid] : [])),
  };
}

/** The viewer's answer to the SFU's offer. */
export async function renegotiate(sessionId: string, answerSdp: string): Promise<void> {
  await call("renegotiate", `/sessions/${encodeURIComponent(sessionId)}/renegotiate`, "PUT", {
    sessionDescription: { type: "answer", sdp: answerSdp },
  });
}

/**
 * Stops sending a viewer the live (unfriended, blocked, or gone
 * quiet), without waiting for their browser to agree.
 */
export async function closeTracks(sessionId: string, mids: string[]): Promise<void> {
  if (mids.length === 0) return;

  await call("close", `/sessions/${encodeURIComponent(sessionId)}/tracks/close`, "PUT", {
    tracks: mids.map((mid) => ({ mid })),
    force: true,
  });
}
