# Live Video Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People go live on camera to their friends (comments, hearts, viewer count), and the recording is kept in a lives-only R2 bucket for 30 days so friends can watch it again.

**Architecture:** The host's browser publishes audio + video to Cloudflare Realtime SFU and, at the same time, records a copy with `MediaRecorder` that it uploads in 8 MiB multipart parts straight to R2 through links the server signs. Viewers pull the host's tracks from the SFU; comments and hearts reach them through Supabase Realtime on `live_comments`, readable only by the host and admitted viewers. Lives end lazily (no cron): a silent host or the 1-hour limit ends them the next time anyone asks, completing the recording from the parts R2 already holds.

**Tech Stack:** Next.js 16 route handlers, Supabase (Postgres + Realtime), Cloudflare Realtime SFU (HTTPS API), Cloudflare R2 (S3 API, signed with `aws4fetch`), React 19 + React Compiler, Tailwind 4, Vitest + Testing Library + PGlite.

**Spec:** `docs/superpowers/specs/2026-12-22-live-video-design.md`

## Global Constraints

- Paths below are relative to `apps/web/` unless they start with `supabase/` or `docs/`.
- Migration `supabase/migrations/20270108000000_live_videos.sql`, safe to run twice; the owner runs it by hand.
- Until the migration and all six env vars exist, the app works as today: `GET /api/lives` answers `{ ready: false, mine: null, friends: [] }`, no Live button, every other live route answers 503 `"Live isn't available yet."`. Missing-table errors (`PGRST205`, `42P01`) count as "not ready", never logged as errors.
- Server-only env (never `NEXT_PUBLIC_`): `CLOUDFLARE_REALTIME_APP_ID`, `CLOUDFLARE_REALTIME_APP_TOKEN`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_LIVE_BUCKET`. `aws4fetch` and `lib/live/{config,r2,sfu,lives}.ts` are imported by server files only (`src/test/bundle.test.ts` must still pass).
- Values from the spec: live max **1 hour**, warning at **55 min**; host heartbeat every **15 s**, host silent **60 s** ⇒ ended; viewer counted if seen in the last **45 s**; at most **200** viewers; title optional, **≤ 100** chars; comment **≤ 300** chars; recording `videoBitsPerSecond: 1_000_000`, `audioBitsPerSecond: 64_000`, parts of **8 MiB** (last smaller), at most **64 MiB** waiting in memory; recordings kept **30 days** (`expires_at = ended_at + 30 days`); signed GET links **3600 s**, signed part links **900 s**.
- Audience = the host + `getFriendIds(supabase, hostId)` from `lib/stories.ts` (accepted friends minus blocks either way). Every route checks sign-in (`requireUser`) and the audience itself.
- Rate limits (add to `RATE_LIMITS` in `lib/rate-limit.ts`): `liveStart` 10 / hour, `liveComment` 20 / minute, `liveHeart` 60 / minute, `livePart` 600 / hour.
- New route words go in `WORDS` in `lib/performance.ts`: `lives watch parts end recording`. Every literal `t("…")` gets a `lib/i18n/km.ts` entry. Components use `attempt()` instead of try/catch. Screens that aren't shown at start are `lazyPart`s in `components/app/parts.tsx`.
- Tests never call Cloudflare: mock `fetch` (server helpers) or the `lib/live/r2` / `lib/live/sfu` modules (routes).
- No commits without the owner's OK; after each task run its tests, then continue.

## Review Focus

1. A non-friend who got a forwarded `/?live=<id>` link: `POST …/watch` answers 403, creates no SFU session and no `live_viewers` row, and Realtime shows them no comments. (Tasks 1, 6)
2. The host closes the tab mid-live: after 60 s anyone's `GET /api/lives` ends it, and the recording is completed from `ListParts`. (Tasks 4, 5)
3. A friend unfriended or blocked after the live: the profile's list comes back empty and `GET …/recording` answers 403. (Task 7)
4. A second "Go live" from another tab while already live: 409 `"You're already live"`. (Tasks 1, 5)
5. A weak upload: a part PUT fails twice then works (kept); more than 64 MiB waiting ⇒ the recording is marked failed and the live goes on. (Task 8)

---

### Task 1: Database

**Files:** Create `supabase/migrations/20270108000000_live_videos.sql`, test `src/lib/live/live-videos-sql.test.ts`

**Produces (tables):**
- `public.lives`: `id uuid pk default gen_random_uuid()`, `host_id uuid not null → auth.users on delete cascade`, `title text` (null or 1–100 chars), `status text not null default 'live'` (`live` | `ended`), `sfu_session_id text`, `started_at`, `last_heartbeat_at` (both `timestamptz not null default now()`), `ended_at timestamptz`, `duration_ms integer`, `recording_status text not null default 'none'` (`none` | `recording` | `ready` | `failed`), `recording_key text`, `recording_upload_id text`, `recording_mime text`, `recording_bytes bigint`, `expires_at timestamptz`. Partial unique index `lives_one_live_per_host on (host_id) where status = 'live'`; index `(host_id, started_at desc)`.
- `public.live_viewers`: `live_id → lives on delete cascade`, `user_id → auth.users on delete cascade`, `sfu_session_id text`, `joined_at`, `last_seen_at`; primary key `(live_id, user_id)`.
- `public.live_comments`: `id uuid pk`, `live_id → lives on delete cascade`, `user_id → auth.users on delete cascade`, `author_name text` (null only for `ended`), `kind text` (`comment` | `heart` | `ended`), `text text` (comment: `char_length(btrim(text))` 1–300; others: null), `created_at`; index `(live_id, created_at)`.
- `public.can_read_live_comments(p_live_id uuid) returns boolean`: `security definer`, `stable`, `set search_path = ''`; true when `auth.uid()` is the live's host or has a `live_viewers` row for it. `grant execute` to `authenticated`.
- RLS on all three; `revoke all … from public, anon, authenticated`; `grant select on public.live_comments to authenticated`; select policy `"Host and viewers read live comments"` using `(select public.can_read_live_comments(live_id))`; on all three the restrictive `"Two-factor sessions only"` policy exactly as in `20270104000000_require_mfa_in_rls.sql` (drop if exists first); add `live_comments` to `supabase_realtime` only if not already in `pg_publication_tables`.

- [ ] **Step 1: Write the PGlite test** (stub roles, `auth.jwt()`/`auth.uid()` as in `src/lib/auth/mfa-rls.test.ts`, stand-in `auth.users`, `create publication supabase_realtime`, and `public.session_meets_mfa()` returning `(auth.jwt() ->> 'mfa') is distinct from 'needed'`; run the migration twice). Tests:
  - `allows one live at a time per host` — second `status 'live'` row for the same host violates `lives_one_live_per_host`; after `update … set status = 'ended'` a new live inserts.
  - `checks titles, comments and kinds` — 101-char title, `'   '` comment, heart with text, unknown kind: each `/check constraint/`.
  - `goes away with its host; viewers and comments go with their live`.
  - `lets only the host and admitted viewers read the comments` — as `authenticated` with claims `{sub: VIEWER}`: 0 rows before a `live_viewers` row exists, the comments after; `{sub: HOST}` sees them; `{sub: STRANGER}` 0 rows.
  - `keeps two-factor accounts out until their second step` — claims `{sub: HOST, mfa: "needed"}` ⇒ 0 rows.
  - `is closed to everything else` — `authenticated` select on `lives` / `live_viewers` and insert into `live_comments`, and `anon` select on `live_comments`: `/permission denied/`.
  - `sends comments through Realtime` — `pg_publication_tables` has `live_comments` once after two runs.
- [ ] **Step 2:** Run `node_modules/.bin/vitest run --project unit src/lib/live/live-videos-sql.test.ts` → fails (no migration).
- [ ] **Step 3:** Write the migration (header comment in the style of `20270107000000_scheduled_messages.sql`: what it is, "Until this is run, the Live button stays hidden", "Safe to run more than once").
- [ ] **Step 4:** Rerun → PASS.

### Task 2: Settings, R2 storage helpers and the owner's storage check

**Files:** Create `src/lib/live/config.ts`, `src/lib/live/r2.ts`, tests `src/lib/live/config.test.ts`, `src/lib/live/r2.test.ts`, script `scripts/check-live-storage.mjs`; modify `package.json` (dependency `aws4fetch`, script `"live:check": "node --env-file=.env.local scripts/check-live-storage.mjs"`), `pnpm-lock.yaml`.

**Produces:**
- `config.ts`: `interface LiveConfig { sfuAppId; sfuToken; r2AccountId; r2AccessKeyId; r2SecretAccessKey; r2Bucket }` (all `string`), `readLiveConfig(): LiveConfig | null` (null if any env var is empty), `liveReady(): boolean`.
- `r2.ts` (object URL `https://${r2AccountId}.r2.cloudflarestorage.com/${bucket}/${key}`, `AwsClient({ service: "s3", region: "auto", … })`): `class R2Error extends Error { status: number }`; `createMultipartUpload(key: string, mime: string): Promise<string>` (POST `?uploads`, returns `<UploadId>`); `signUploadPart(key, uploadId, partNumber: number, expiresSeconds = 900): Promise<string>` (PUT `?partNumber=&uploadId=` signed with `signQuery: true`); `completeMultipartUpload(key, uploadId, parts: UploadedPart[]): Promise<void>`; `listUploadedParts(key, uploadId): Promise<(UploadedPart & { size: number })[]>`; `abortMultipartUpload(key, uploadId): Promise<void>`; `signGetUrl(key, expiresSeconds = 3600): Promise<string>`; `deleteObject(key): Promise<void>` (404 is fine). `interface UploadedPart { partNumber: number; etag: string }`. XML read with small regexes; errors never contain keys or signatures.

- [ ] **Step 1: Tests** (stub env with `vi.stubEnv`, mock `fetch`, fix `Date`):
  - `is ready only with all six settings` — remove each var in turn ⇒ `liveReady()` false.
  - `starts an upload and reads its id` — request is `POST …/bucket/lives/u1/l1.mp4?uploads`, `Authorization` starts `AWS4-HMAC-SHA256`, `Content-Type: video/mp4`; returns `"up-1"` from `<UploadId>up-1</UploadId>`.
  - `signs one part for 15 minutes` — URL has `partNumber=3`, `uploadId=up-1`, `X-Amz-Expires=900`, `X-Amz-Signature=`; it doesn't contain the secret key.
  - `completes with the parts in order` — body lists `<PartNumber>1</PartNumber><ETag>"a"</ETag>` before part 2 when given `[2, 1]`; a 400 answer ⇒ `R2Error` with `status 400`.
  - `lists uploaded parts` — two `<Part>` blocks ⇒ `[{ partNumber: 1, etag: "\"a\"", size: 8388608 }, …]`.
  - `signs a playback link for an hour; deletes quietly when already gone` — `X-Amz-Expires=3600`; DELETE answering 404 resolves.
- [ ] **Step 2:** Run both files → fail. **Step 3:** `pnpm --filter web add aws4fetch`, implement. **Step 4:** Rerun → PASS.
- [ ] **Step 5: Storage check script** (`.mjs`, same signing as `r2.ts`, no app imports): create an upload for `lives/_check/<timestamp>.bin`, PUT a 5 MiB part and a 1 KiB part through signed links with plain `fetch`, read the `etag` response header, complete, HEAD the object (size must be 5 MiB + 1 KiB), delete it. Prints `OK` or `FAILED at <step>: <HTTP status>`; never prints env values. This proves the spec's first risk once the owner has set up R2 — if it fails, stop and report to the owner before Task 8.

### Task 3: SFU helpers

**Files:** Create `src/lib/live/sfu.ts`, test `src/lib/live/sfu.test.ts`

**Produces** (base `https://rtc.live.cloudflare.com/v1/apps/${sfuAppId}`, headers `Authorization: Bearer ${sfuToken}`, `Content-Type: application/json`): `class SfuError extends Error { status: number }`; `createSfuSession(): Promise<string>` (POST `/sessions/new`, no body); `publishTracks(sessionId, offerSdp: string, tracks: { mid: string; trackName: string }[]): Promise<string>` (answer SDP); `pullTracks(sessionId, publisherSessionId, trackNames: string[]): Promise<{ offerSdp: string; requiresRenegotiation: boolean }>`; `renegotiate(sessionId, answerSdp: string): Promise<void>` (PUT `/sessions/{id}/renegotiate`). Track names are passed in by the callers (`"audio"` / `"video"`, named `LIVE_TRACKS` in Task 4).

- [ ] **Step 1: Tests** (mock `fetch`):
  - `opens a session` — `POST …/sessions/new`, no body ⇒ `"s-host"`.
  - `publishes the host's audio and video` — body `{ sessionDescription: { type: "offer", sdp: "o" }, tracks: [{ location: "local", mid: "0", trackName: "audio" }, { location: "local", mid: "1", trackName: "video" }] }` ⇒ the answer SDP.
  - `pulls a live for a viewer` — body `{ tracks: [{ location: "remote", sessionId: "s-host", trackName: "audio" }, { location: "remote", sessionId: "s-host", trackName: "video" }] }` ⇒ `{ offerSdp, requiresRenegotiation: true }`.
  - `answers back` — `PUT …/sessions/s-v/renegotiate` with `{ sessionDescription: { type: "answer", sdp: "a" } }`.
  - `fails clearly` — `{ errorCode, errorDescription }` or a track with `errorCode` ⇒ `SfuError`; the message never contains the token.
- [ ] **Step 2:** Run → fail. **Step 3:** Implement. **Step 4:** Rerun → PASS.

### Task 4: Live rules on the server

**Files:** Create `src/lib/live/shared.ts` (browser + server), `src/lib/live/lives.ts` (server), tests `src/lib/live/lives.test.ts`

**Produces:**
- `shared.ts`: `LIVE_PARAM = "live"`; `LIVE_TRACKS = { audio: "audio", video: "video" } as const`; constants `LIVE_MAX_MS = 3_600_000`, `LIVE_WARN_MS = 3_300_000`, `LIVE_HEARTBEAT_MS = 15_000`, `HOST_SILENCE_MS = 60_000`, `VIEWER_WINDOW_MS = 45_000`, `MAX_LIVE_VIEWERS = 200`, `MAX_LIVE_TITLE = 100`, `MAX_LIVE_COMMENT = 300`, `RECORDING_PART_BYTES = 8 * 1024 * 1024`, `RECORDING_KEEP_DAYS = 30`; types `ApiLive { id; host: Profile; title: string | null; status: "live" | "ended"; startedAt: string; endedAt: string | null; viewerCount: number }`, `LiveFeed { ready: boolean; mine: ApiLive | null; friends: ApiLive[] }`, `ApiLiveComment { id; liveId; userId; authorName: string | null; kind: "comment" | "heart" | "ended"; text: string | null; createdAt }`, `ApiLiveRecording { id; title: string | null; startedAt; durationMs: number; expiresAt: string; mime: string }`.
- `lives.ts`: `LIVE_SELECT`, `interface LiveRow` (the columns); `canWatchLive(supabase, viewerId, hostId): Promise<boolean>`; `countViewers(supabase, liveId, now = Date.now()): Promise<number>`; `endLive(supabase, live: LiveRow, { now?, parts? }: { now?: number; parts?: UploadedPart[] }): Promise<LiveRow | null>`; `endStaleLives(supabase, now = Date.now()): Promise<number>` + `resetStaleLivesTimer(at = 0)`; `loadLiveFeed(supabase, userId, now = Date.now()): Promise<LiveFeed>`; `isMissingLiveTable(error)`. Host profiles: `profiles` with `PROFILE_SELECT` + `mapProfileRow` (`lib/profiles/profile.ts`).

`endLive` decides, in order: claim with `update({ status: "ended", ended_at, duration_ms, expires_at }).eq("id").eq("status", "live").select(LIVE_SELECT)` (nothing back ⇒ return null, do nothing else); if `recording_status === "recording"`: parts = given parts or `listUploadedParts`; none ⇒ `abortMultipartUpload`, status `none`; else `completeMultipartUpload` ⇒ `ready` + `recording_bytes` (sum of listed sizes, or `null` when the client gave the parts), failure ⇒ `failed`; then insert one `{ kind: "ended" }` comment.

- [ ] **Step 1: Tests** (`createFakeSupabase`, `vi.mock("@/lib/live/r2")`, `vi.mock("@/lib/stories", …getFriendIds)`):
  - `lets the host and friends watch, nobody else` (blocked friends are already missing from `getFriendIds`).
  - `counts viewers seen in the last 45 seconds` — filter `gte last_seen_at` = now − 45 s.
  - `ends a live once, completing the recording from the host's parts`, `… from the parts R2 holds when the host is gone`, `drops an empty upload`, `marks the recording failed when completing fails`, `sets expiry 30 days after the end`, `tells viewers it ended` (one `ended` insert), `does nothing the second time` (claim returns no row).
  - `ends lives whose host went silent for a minute or that reached an hour, at most every 30 s per server` (Review Focus 2).
  - `lists my live and my friends' lives with their hosts and viewer counts`; `answers not ready without settings or table` (`ready: false`).
- [ ] **Step 2:** Run → fail. **Step 3:** Implement. **Step 4:** Rerun → PASS.

### Task 5: Host routes

**Files:** Create `src/app/api/lives/route.ts`, `src/app/api/lives/[liveId]/route.ts` (PUT here; DELETE in Task 7), `src/app/api/lives/[liveId]/heartbeat/route.ts`, `src/app/api/lives/[liveId]/parts/route.ts`, `src/app/api/lives/[liveId]/end/route.ts`, a `route.test.ts` next to each; modify `src/lib/rate-limit.ts`, `src/lib/performance.ts`.

**Produces:**
- `GET /api/lives` → `endStaleLives` then `{ success: true, data: LiveFeed }`.
- `POST /api/lives` `{ title?: string; offer: string; mids: { audio: string; video: string }; mime: string }` → 503 not ready; `liveStart` limit; 409 `"You're already live"` (also on the unique-index error `23505`); 400 for a bad title / missing offer. Inserts the row (`recording_status: "recording"`, `recording_key: lives/<userId>/<liveId>.<mp4|webm>`, from `mime`), then `createSfuSession` + `publishTracks` (failure ⇒ delete the row, 502 `"Could not start the live. Please try again."`), then `createMultipartUpload` (failure ⇒ `recording_status: "failed"`, live goes on). Answers 201 `{ live: ApiLive, answer: string, recording: boolean }`. Push through `schedulePush(() => sendPushToUsers(supabase, friendIds, { kind: "activity", title: "{name} is live", body: title ?? "Tap to watch", url: "/?live=<id>", tag: "live-<id>" }))`.
- `PUT /api/lives/[liveId]` `{ offer; mids }` → host only, still live: new SFU session + publish, save `sfu_session_id` ⇒ `{ answer }` (after a network drop).
- `POST /api/lives/[liveId]/heartbeat` → host only; past `LIVE_MAX_MS` ⇒ `endLive` and `{ status: "ended" }`; else updates `last_heartbeat_at` ⇒ `{ status: "live", viewerCount }`.
- `POST /api/lives/[liveId]/parts` `{ partNumber: 1–10000 }` → host only, live, `recording_status = "recording"`, `livePart` limit ⇒ `{ url }`.
- `POST /api/lives/[liveId]/end` `{ parts: UploadedPart[] }` → host only ⇒ `endLive` ⇒ `{ status: "ended" }` (already ended ⇒ same answer).

- [ ] **Step 1: Tests** (mock `@/lib/live/sfu`, `@/lib/live/r2`, `@/lib/push`, `requireUser`, `createSupabaseAdminClient`): 401 for each; 503 when `liveReady()` is false; start publishes the offer with the two mids and returns the answer; 409 for a second live (Review Focus 4); SFU failure removes the row; R2 failure still starts with `recording: false`; push goes to the friends with url `/?live=<id>`; only the host may PUT / heartbeat / sign parts / end (403 otherwise); heartbeat past one hour ends it; parts refused after the end; GET ends a silent host's live.
- [ ] **Step 2:** Run → fail. **Step 3:** Implement routes, rate limits, WORDS. **Step 4:** Rerun; also `src/lib/performance.test.ts` → PASS.

### Task 6: Viewer routes

**Files:** Create `src/app/api/lives/[liveId]/watch/route.ts`, `src/app/api/lives/[liveId]/watch/heartbeat/route.ts`, `src/app/api/lives/[liveId]/comments/route.ts`, tests next to them.

**Produces:**
- `POST …/watch` → 404 unknown; 410 `"This live has ended"`; 403 `"Only the host's friends can watch"` unless `canWatchLive`; 409 `"This live is full"` when 200 others were seen in the window (someone already admitted may rejoin); `createSfuSession` + `pullTracks(viewerSession, live.sfu_session_id, ["audio", "video"])`; upsert `live_viewers` `{ live_id, user_id, sfu_session_id, last_seen_at }` (onConflict `live_id,user_id`) ⇒ `{ sessionId, offer, live: ApiLive, recentComments: ApiLiveComment[] }` (last 50, oldest first).
- `PUT …/watch` `{ sessionId; answer }` → the session must equal this viewer's saved `sfu_session_id` (403 otherwise) ⇒ `renegotiate` ⇒ `{ success: true }`.
- `POST …/watch/heartbeat` → only with a `live_viewers` row (403) ⇒ updates `last_seen_at` ⇒ `{ status, viewerCount }`.
- `POST …/comments` `{ kind: "comment" | "heart"; text?: string }` → host, or a viewer seen in the window; live still live (410); `liveComment` / `liveHeart` limits; text trimmed 1–300 for comments; `author_name` = the commenter's display name ⇒ 201 `{ comment: ApiLiveComment }`.

- [ ] **Step 1: Tests:** a stranger with the link gets 403 and no session / no viewer row (Review Focus 1); a blocked friend gets 403; an ended live gives 410; the 201st viewer gets 409 but an admitted one rejoins; rejoining upserts (no second row); PUT with someone else's session ⇒ 403; heartbeat without joining ⇒ 403; comment rules (empty, 301 chars, after the end, not a viewer) and rate limits.
- [ ] **Step 2:** Run → fail. **Step 3:** Implement. **Step 4:** Rerun → PASS.

### Task 7: Recording routes

**Files:** Create `src/app/api/users/[userId]/lives/route.ts`, `src/app/api/lives/[liveId]/recording/route.ts`; modify `src/app/api/lives/[liveId]/route.ts` (DELETE); tests next to them.

**Produces:**
- `GET /api/users/[userId]/lives` → `{ data: ApiLiveRecording[] }`: `status = 'ended'`, `recording_status = 'ready'`, `expires_at > now`, newest first, ≤ 50; `[]` when the viewer may not watch this host.
- `GET /api/lives/[liveId]/recording` → 404 `"This live video is no longer available"` (not ready / expired); 403 unless `canWatchLive` ⇒ `{ url: signGetUrl(key, 3600), mime }`.
- `DELETE /api/lives/[liveId]` → host only, not while live (409) ⇒ `deleteObject` + delete the row ⇒ `{ success: true }`.

- [ ] **Step 1: Tests:** a friend sees the list and gets a link; after unfriending or a block the list is `[]` and the link is 403 (Review Focus 3); expired ⇒ not listed and 404; only the host deletes; deleting a live in progress ⇒ 409.
- [ ] **Step 2:** Run → fail. **Step 3:** Implement. **Step 4:** Rerun → PASS.

### Task 8: Recording in the browser

**Files:** Create `src/lib/live/recording.ts`, test `src/lib/live/recording.test.ts`

**Produces:** `pickRecordingMime(isTypeSupported: (type: string) => boolean): string | null` — first supported of `video/mp4;codecs=avc1,mp4a.40.2`, `video/mp4`, `video/webm;codecs=vp9,opus`, `video/webm;codecs=vp8,opus`, `video/webm`. `class LiveRecording` — `constructor(stream: MediaStream, mime: string, signPart: (partNumber: number) => Promise<string>, options?: { partBytes?: number; maxWaitingBytes?: number; fetcher?: typeof fetch; Recorder?: typeof MediaRecorder; onFailed?: () => void })`, `start(): void` (timeslice 4000 ms, bit rates from Global Constraints), `get failed(): boolean`, `finish(): Promise<UploadedPart[]>` (stops, uploads the rest as the last part, waits; `[]` when failed). `UploadedPart` comes in with `import type { UploadedPart } from "@/lib/live/r2"` (type only, so nothing server-side reaches the browser). Parts upload one at a time with `PUT` to the signed URL; `etag` read from the response header; each part tried up to 3 times (waits 1 s, 2 s).

- [ ] **Step 1: Tests** (fake recorder emitting `Blob` chunks, fake `fetch`, fake timers): `prefers MP4, falls back to WebM, null when nothing records`; `uploads 8 MiB parts in order and the rest at the end` (20 × 1 MiB ⇒ parts 1, 2 of 8 MiB, part 3 of 4 MiB; ETags returned in order); `retries a part that failed twice` (Review Focus 5); `gives up after 3 failures: failed, onFailed, finish ⇒ []`; `stops recording when more than 64 MiB wait` (Review Focus 5).
- [ ] **Step 2:** Run → fail. **Step 3:** Implement. **Step 4:** Rerun → PASS.

### Task 9: Host controller

**Files:** Create `src/lib/live/host-controller.ts`, test `src/lib/live/host-controller.test.ts`

**Produces:** `type LiveHostPhase = "idle" | "preview" | "starting" | "live" | "reconnecting" | "ended" | "error"`; `interface LiveHostSnapshot { phase; stream: MediaStream | null; live: ApiLive | null; viewerCount: number; muted: boolean; cameraOff: boolean; facing: "user" | "environment"; recording: "on" | "off" | "failed"; warn: boolean; error: string | null }`; `class LiveHostController` — `constructor(deps?: { fetcher?; getUserMedia?: GetUserMedia; createPeer?: (config: RTCConfiguration) => RTCPeerConnection; Recording?: typeof LiveRecording; mirrorForRecording?: (stream: MediaStream) => { stream: MediaStream; stop(): void }; now?: () => number })`, `subscribe(listener): () => void`, `openPreview(): Promise<void>`, `switchCamera(): Promise<void>`, `goLive(title: string): Promise<string | null>` (error text or null), `setMuted(muted: boolean)`, `setCameraOff(off: boolean)`, `end(): Promise<void>`, `dispose()`.

Decisions: camera via `openCallMedia(true, { width: 1280, height: 720 })` (`lib/calls/media.ts`), errors via `describeMediaError`; ICE from `loadIceServers()` (`lib/calls/ice-config.ts`); two `sendonly` transceivers (audio, then video); send the offer after ICE gathering completes or 2 s; the recorder records a **canvas copy** of the camera plus the microphone track (default `mirrorForRecording` draws the video into a canvas each frame and uses `canvas.captureStream(30)`; black when the camera is off), so switching camera or turning it off never breaks the file; switching uses `sender.replaceTrack` with `facingMode`; heartbeat every 15 s (`status: "ended"` ⇒ phase `ended`); `warn` from 55 min, `end()` at 60 min; connection `failed`, or `disconnected` for 5 s ⇒ phase `reconnecting`, new peer + `PUT /api/lives/[id]`, give up (and `end()`) after 30 s; Screen Wake Lock while live when `navigator.wakeLock` exists; `end()` = `finish()` the recording, then `POST …/end` with its parts.

- [ ] **Step 1: Tests** (fake peer, media, fetch, timers): preview opens the front camera; going live posts the offer with mids `0` / `1` and the chosen mime, applies the answer, starts recording; R2 off (`recording: false`) ⇒ `recording: "off"`; mute and camera-off toggle the tracks; switching camera replaces the video track without restarting the recorder; heartbeat updates the count and an `ended` answer ends it; warning at 55 min and end at 60 min; a 5 s disconnect republishes through PUT; 30 s without recovery ends the live; `end()` sends the recorder's parts.
- [ ] **Step 2:** Run → fail. **Step 3:** Implement. **Step 4:** Rerun → PASS.

### Task 10: Viewer controller and live comments

**Files:** Create `src/lib/live/live-comments.ts`, `src/lib/live/viewer-controller.ts`, tests for both.

**Produces:** `subscribeToLiveComments(liveId: string, onComment: (comment: ApiLiveComment) => void): { unsubscribe(): void }` (browser Supabase client, channel `live-comments:<liveId>:<uuid>`, INSERT on `live_comments` with filter `live_id=eq.<liveId>`, row ⇒ `ApiLiveComment`). `interface LiveViewerSnapshot { phase: "joining" | "watching" | "reconnecting" | "ended" | "error"; stream: MediaStream | null; live: ApiLive | null; viewerCount: number; comments: ApiLiveComment[] /* last 100 */; hearts: number /* rises per heart, for the animation */; error: string | null }`; `class LiveViewerController` — `constructor(deps?: { fetcher?; createPeer?; subscribeComments?: typeof subscribeToLiveComments })`, `subscribe(listener)`, `join(liveId: string): Promise<string | null>`, `sendComment(text: string): Promise<string | null>`, `sendHeart(): Promise<void>`, `leave()`.

Decisions: `POST …/watch` ⇒ `recvonly` peer ⇒ apply the SFU offer ⇒ answer ⇒ `PUT …/watch`; tracks gathered into one `MediaStream`; heartbeat every 15 s; an `ended` comment or heartbeat status ⇒ phase `ended`; connection `failed` or no new inbound video bytes for 10 s (`getStats`) ⇒ `reconnecting` and join again, at most 3 times, then `error` `"Lost the live. Please try again."`; 403 / 410 / 409 answers become the server's message (translated).

- [ ] **Step 1: Tests:** joins and answers back; shows recent comments then new ones from Realtime; a heart bumps `hearts`; the ended comment ends it; a stalled stream rejoins (one viewer row — server upsert), three failures give the error; `leave()` unsubscribes and closes the peer.
- [ ] **Step 2:** Run → fail. **Step 3:** Implement. **Step 4:** Rerun → PASS.

### Task 11: Live screens

**Files:** Create `src/components/live/LiveChat.tsx`, `src/components/live/LiveHostScreen.tsx`, `src/components/live/LiveViewerScreen.tsx`, tests next to them; modify `src/lib/i18n/km.ts`.

**Produces:** `LiveChat({ comments, hearts, onComment?, onHeart? })` (scrolling comments "name: text", floating hearts, comment box + ❤ when handlers are given); `LiveHostScreen({ onClose: () => void; controller?: LiveHostController })` — preview with title box (max 100), note `"Your friends can watch. It's saved for 30 days."`, switch camera, **Go live**; live view as in the spec sketch: `● LIVE mm:ss`, 👁 count, mic / camera / switch / **End** (asks "End your live?"), the 55-minute warning, "This live won't be saved" when recording is off or failed; `LiveViewerScreen({ liveId: string; onClose: () => void; controller?: LiveViewerController })` — video, host name, LIVE, 👁 count, `LiveChat`, "Live ended" with Close. Both full screen above everything (`fixed inset-0`), `playsInline muted` on the host preview, `playsInline` on the viewer video; usable on a 360 px wide phone and on desktop.

- [ ] **Step 1: Tests** (fake controllers): host preview → Go live calls `goLive(title)`; End asks first; the warning and the not-saved note show from snapshot fields; viewer shows the count and comments, sends a comment and a heart, shows "Live ended"; errors appear in `role="alert"`.
- [ ] **Step 2:** Run → fail. **Step 3:** Implement + Khmer strings. **Step 4:** Rerun, plus `src/lib/i18n` tests → PASS.

### Task 12: In the app: Stories bar, links, profile

**Files:** Modify `src/components/stories/StoriesBar.tsx`, `src/components/app/ChatApp.tsx`, `src/components/app/parts.tsx`, `src/components/feed/ProfilePage.tsx`, `src/lib/i18n/km.ts`; create `src/components/live/LiveRecordings.tsx`; tests: `src/components/stories/StoriesBar.test.tsx` (new), `src/components/live/LiveRecordings.test.tsx`, additions to `src/components/app/ChatApp.test.tsx`.

**Produces:**
- `StoriesBar` new optional props `lives?: LiveFeed`, `onGoLive?: () => void`, `onWatchLive?: (liveId: string) => void`: a **Live** button after "Your story" when `lives.ready`; friends who are live come first with a red ring and a `LIVE` badge (label "{name} is live"), tapping calls `onWatchLive`.
- `ChatApp`: loads `GET /api/lives` together with stories (same minute timer and visibility reload); `?live=<id>` read once like `?post=` (`takeRequestedLiveId`) and removed from the address; states `isGoingLive`, `watchingLiveId`; renders `LiveHostScreen` / `LiveViewerScreen` as lazy parts (`components/app/parts.tsx`, added to `OTHERS`).
- `ProfilePage`: tab `"lives"` labelled `"Live videos"` (lucide `Radio` icon) for everyone; it shows `LiveRecordings({ userId, isMe })`: list (title or "Live video", date, length, "Deleted in {n} days"), tap ⇒ fetch `…/recording` ⇒ `<video controls playsInline>`; owner's **Delete** with a confirm; empty text "No live videos yet" (own) / "Only friends can see live videos" (others, empty list).

- [ ] **Step 1: Tests:** no Live button when not ready; live friends first with the badge, tap opens the viewer; `/?live=<id>` opens the viewer and clears the address; profile tab lists recordings, plays one (fetches the signed link), deletes with confirm; `src/test/bundle.test.ts` still passes (live screens lazy, no `aws4fetch` in client code).
- [ ] **Step 2:** Run → fail. **Step 3:** Implement + Khmer strings. **Step 4:** Rerun → PASS.

### Task 13: Whole-app checks

- [ ] From `apps/web`: `node_modules/.bin/tsc --noEmit -p .`, `node_modules/.bin/eslint .`, `node_modules/.bin/vitest run --project unit` on Node 26 and `npx -y node@22 node_modules/vitest/vitest.mjs run --project unit` — all exit 0, no `Errors` / `Unhandled` lines.
- [ ] Build in a copy without `.env*.local` on Node 22 with CI env (`NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=ci-placeholder`, `SUPABASE_SECRET_KEY=ci-placeholder`, `NEXT_TELEMETRY_DISABLED=1`) — exit 0 and the new `/api/lives…` routes listed; delete the copy.
- [ ] Report to the owner in Khmer: what works, the owner's setup steps from the spec (SFU app, R2 bucket + CORS + lifecycle rules + token, six Vercel env vars, the migration), `pnpm --filter web live:check` after R2 is set up, and testing on iPhone / Android / computer after deploy.
