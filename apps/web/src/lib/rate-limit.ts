import { NextResponse } from "next/server";

import { hitSharedRateLimit } from "@/lib/rate-limit-store";

/* ============================================================
 * RATE LIMITS
 *
 * Sliding window per key (usually "<action>:<userId>").
 *
 * - checkRateLimit / rateLimitResponse: this server's memory
 *   only. Fast; for busy actions (messages, call signals).
 * - checkSharedRateLimit / sharedRateLimitResponse: memory
 *   first, then the database counter every server shares
 *   (rate-limit-store.ts). For limits that must hold across
 *   all of Vercel's servers: password and code guessing, SMS
 *   codes and the AI chat (they cost money).
 * ============================================================ */

export interface RateLimitRule {
  /** Requests allowed per window. */
  limit: number;
  windowMs: number;
}

export const RATE_LIMITS = {
  sendMessage: { limit: 30, windowMs: 10_000 },
  upload: { limit: 20, windowMs: 60_000 },
  friendRequest: { limit: 20, windowMs: 60 * 60_000 },
  search: { limit: 60, windowMs: 60_000 },
  callSignal: { limit: 600, windowMs: 60_000 },
  linkPreview: { limit: 60, windowMs: 60_000 },
  password: { limit: 5, windowMs: 15 * 60_000 },
  vote: { limit: 60, windowMs: 60_000 },
  story: { limit: 30, windowMs: 60 * 60_000 },
  groupCall: { limit: 30, windowMs: 60_000 },
  report: { limit: 10, windowMs: 60 * 60_000 },
  mfa: { limit: 10, windowMs: 15 * 60_000 },
  /** SMS codes cost money: few per phone number. */
  phoneCode: { limit: 5, windowMs: 60 * 60_000 },
  phoneCodeIp: { limit: 10, windowMs: 60 * 60_000 },
  phoneVerify: { limit: 10, windowMs: 15 * 60_000 },
  /** Emailing a code for a forgotten password: few per address, the mail quota is small. */
  resetCode: { limit: 5, windowMs: 60 * 60_000 },
  resetCodeIp: { limit: 10, windowMs: 60 * 60_000 },
  /** Guessing that code. */
  resetVerify: { limit: 10, windowMs: 60 * 60_000 },
  post: { limit: 30, windowMs: 60 * 60_000 },
  postUpload: { limit: 60, windowMs: 60 * 60_000 },
  postInteract: { limit: 120, windowMs: 60_000 },
  performance: { limit: 30, windowMs: 10 * 60_000 },
  /** Writing to the admins (Help & support). */
  support: { limit: 5, windowMs: 60 * 60_000 },
  /** A test notification to my own device. */
  pushTest: { limit: 5, windowMs: 5 * 60_000 },
  /** Changing a chat's theme. */
  chatTheme: { limit: 20, windowMs: 60 * 60_000 },
  /** Opening the chat with the AI. */
  companionStart: { limit: 5, windowMs: 24 * 60 * 60_000 },
  /** Translating a message: each one is a Claude request. */
  translate: { limit: 60, windowMs: 60 * 60_000 },
  /** Auto-translating a chat: up to 20 messages per request, each one asked of Claude. */
  autoTranslate: { limit: 30, windowMs: 60 * 60_000 },
  /** A group owner making a new invite link. */
  inviteLink: { limit: 20, windowMs: 60 * 60_000 },
  /** Opening or using invite links: guarded against guessing codes. */
  inviteJoin: { limit: 30, windowMs: 60 * 60_000 },
  /** Scheduling a message for later, or sending or cancelling one. */
  scheduleMessage: { limit: 60, windowMs: 60 * 60_000 },
  /** Going live (each one opens a Cloudflare session). */
  liveStart: { limit: 10, windowMs: 60 * 60_000 },
  /** Comments and hearts during a live. */
  liveComment: { limit: 20, windowMs: 60_000 },
  liveHeart: { limit: 60, windowMs: 60_000 },
  /** Signed upload links for a live's recording parts. */
  livePart: { limit: 600, windowMs: 60 * 60_000 },
} satisfies Record<string, RateLimitRule>;

export type RateLimitName = keyof typeof RATE_LIMITS;

const hits = new Map<string, number[]>();
let lastSweep = 0;

/** Drop old entries now and then so the map can't grow forever. */
function sweep(now: number) {
  if (now - lastSweep < 60_000) {
    return;
  }

  lastSweep = now;
  const longestWindow = Math.max(...Object.values(RATE_LIMITS).map((rule) => rule.windowMs));

  for (const [key, times] of hits) {
    if (times.length === 0 || now - times[times.length - 1] > longestWindow) {
      hits.delete(key);
    }
  }
}

/**
 * Record one request. Returns 0 when allowed, otherwise the
 * number of seconds to wait.
 */
export function checkRateLimit(
  name: RateLimitName,
  subject: string,
  now: number = Date.now(),
): number {
  const rule: RateLimitRule = RATE_LIMITS[name];
  const key = `${name}:${subject}`;

  sweep(now);

  const recent = (hits.get(key) ?? []).filter((time) => now - time < rule.windowMs);

  if (recent.length >= rule.limit) {
    hits.set(key, recent);
    return Math.max(1, Math.ceil((rule.windowMs - (now - recent[0])) / 1000));
  }

  recent.push(now);
  hits.set(key, recent);
  return 0;
}

function tooManyRequests(retryAfter: number) {
  return NextResponse.json(
    {
      success: false,
      message: `Too many requests. Try again in ${retryAfter} second${retryAfter === 1 ? "" : "s"}.`,
    },
    { status: 429, headers: { "Retry-After": String(retryAfter) } },
  );
}

/** 429 response, or null when the request may go ahead. */
export function rateLimitResponse(name: RateLimitName, subject: string) {
  const retryAfter = checkRateLimit(name, subject);

  return retryAfter ? tooManyRequests(retryAfter) : null;
}

/**
 * Like checkRateLimit, but the limit holds across all servers.
 *
 * This server's memory answers first (no database trip once it
 * alone has seen too many). If the shared counter can't answer,
 * the memory answer stands, as before the counter existed.
 */
export async function checkSharedRateLimit(name: RateLimitName, subject: string): Promise<number> {
  const local = checkRateLimit(name, subject);

  if (local) {
    return local;
  }

  const rule: RateLimitRule = RATE_LIMITS[name];
  const key = `${name}:${subject}`;
  const shared = await hitSharedRateLimit(key, rule.limit, rule.windowMs);

  if (shared) {
    // Remember that answer: until then memory says no by itself, and
    // a refused request doesn't count, so the wait never gets longer.
    const freeAt = Date.now() + shared * 1000;
    hits.set(key, Array<number>(rule.limit).fill(freeAt - rule.windowMs));
  }

  return shared ?? 0;
}

/** 429 response, or null: the limit holds across all servers. */
export async function sharedRateLimitResponse(name: RateLimitName, subject: string) {
  const retryAfter = await checkSharedRateLimit(name, subject);

  return retryAfter ? tooManyRequests(retryAfter) : null;
}

/** For tests. */
export function resetRateLimits() {
  hits.clear();
  lastSweep = 0;
}
