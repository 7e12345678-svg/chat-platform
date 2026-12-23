# Live video: go live to friends, watch it again for 30 days

## Why

The owner wants people to broadcast live video from their camera, the way
Facebook and Instagram Live work: friends watch and react while it happens.
When the live ends it is kept, in storage used only for lives, so friends who
missed it can watch it later.

## Decided by the owner

- **Many viewers at once** (not the 5–6 a phone-to-phone call can carry): the
  live goes through Cloudflare's video server (Realtime SFU), on the Cloudflare
  account the app already uses for call relaying (TURN).
- **Recordings are kept in a storage place only for lives**: a separate,
  private **Cloudflare R2** bucket. Chosen over Cloudflare Stream (simpler, but
  paid from the first minute) because R2 is mostly free.
- **Anyone who could watch the live can watch it again.**
- **Recordings are kept 30 days**, then deleted automatically.

## Goals (what people see and do)

- **Go live.** Stories bar → **Live** → camera preview, optional title, front /
  back camera → **Go live**. A note says: "Your friends can watch. It's saved
  for 30 days."
- **Friends find it.** The host's picture moves to the front of their Stories
  bar with a red **LIVE** ring, and they get a notification "Dara is live".
  Tapping either opens the live (address `/?live=<id>`).
- **Watching.** Full-screen video, the host's name, **LIVE** and the number of
  viewers, comments scrolling in, a comment box and a heart button that sends
  floating hearts everyone sees. **✕** leaves.
- **Hosting.** The host sees the viewer count, comments and hearts, can mute
  the microphone, turn the camera off, switch camera, and **End**. A live stops
  by itself after 1 hour (a warning at 55 minutes).
- **Watching again.** On the host's profile, a **Live videos** section lists
  recordings: title, date, length, "Deleted in N days". Tap → a normal video
  player with seeking. The host can **Delete** one at any time.
- Works in Safari on iPhone (also the Home Screen app), Chrome on Android, and
  computer browsers.

```
 Host                                Viewer
┌───────────────────────────┐      ┌───────────────────────────┐
│ ● LIVE 12:04   👁 23    ✕ │      │ Dara  ● LIVE  👁 23     ✕ │
│                           │      │                           │
│        camera video       │      │        live video         │
│                           │      │                       ❤   │
│ Sok: hi!                  │      │ Sok: hi!              ❤   │
│ Mey: ❤                    │      │ Mey: ❤                    │
│ [🎤] [📷] [🔄]      [End] │      │ [ Comment…          ] [❤] │
└───────────────────────────┘      └───────────────────────────┘
```

## Not now

Guests joining the live on camera, sharing the screen live, public lives for
people who aren't friends, lives inside group chats, showing the comments
during the replay, downloading or trimming a recording, choosing a quality,
scheduled lives, lives in the feed.

## Would make it a failure

- Someone who isn't the host's friend, or who is blocked either way, can watch
  the live or the recording, or keeps a recording link that works for long.
- The Cloudflare app secret or the R2 keys reach a browser.
- The host's phone dies or loses signal and the whole recording is lost.
- A forgotten live keeps running (and costing) for hours.
- Storage quietly grows past the free 10 GB because old recordings are never
  removed.
- The app shows errors, or a Live button that fails, before the Cloudflare and
  R2 settings exist.
- A brief network drop (a few seconds on mobile data) ends the live for
  everyone.

## Constraints

- **Supabase (free plan) can't hold recordings:** 1 GB in total and 50 MB per
  file, while one hour of live video is about 450–700 MB.
- **Vercel takes at most 4.5 MB per request,** so recordings go from the browser
  straight to R2 through short-lived signed links; the server only signs.
- **Cloudflare Realtime SFU:** server-to-Cloudflare HTTPS API
  (`https://rtc.live.cloudflare.com/v1/apps/{appId}/…`, `Authorization: Bearer
  <app secret>`, secret on the server only). A published track with no media
  for 30 seconds is removed; 50 API requests per second per session. The SFU
  and TURN share **1,000 GB free per month**, then $0.05/GB of data sent to
  viewers. Cloudflare's SFU does not record.
- **R2:** 10 GB-month free, reading is free (no egress fees), then $0.015 per
  GB-month. Signed links last at most 7 days. Lifecycle rules can delete
  objects under a prefix N days after upload; unfinished multipart uploads are
  cleaned up after 7 days by default.
- **Browsers record differently:** Safari records MP4 (plays everywhere);
  Chrome records WebM, and MP4 in recent versions. Prefer MP4 whenever
  `MediaRecorder.isTypeSupported` allows it. WebM made by Chrome may not seek
  well and may not play on older iPhones.
- An iPhone pauses the camera when the host leaves the app; there's no way
  around that in a web app.
- The owner runs migrations by hand in the Supabase SQL Editor. New tables with
  read policies need the "Two-factor sessions only" restrictive policy
  (`public.session_meets_mfa()`), as in `20270104000000_require_mfa_in_rls.sql`.
- No iOS simulator here: iPhone behaviour is checked on the owner's phone after
  deploy.

## Approaches

1. **Cloudflare SFU for the live, recording made on the host's device and
   uploaded to an R2 bucket for lives (chosen).** Free within the monthly
   allowances. More code: the browser records with `MediaRecorder` while it
   broadcasts and uploads the recording in parts during the live.
2. **Cloudflare Stream for everything** (live, automatic recording, replay).
   Least code and most robust, but $5 per 1,000 minutes stored and $1 per 1,000
   minutes watched from the first minute. Rejected by the owner for cost.
3. **Phone-to-phone like group calls** (no new service). Free, but the host's
   phone sends one copy per viewer: 5–6 viewers at most. Rejected: the owner
   wants many viewers.

Storage alternatives considered: Supabase Storage (doesn't fit the free plan's
limits), Supabase Pro ($25 a month for 100 GB; costs more than R2 for the same
job).

## Design

### Recording (approach 1 in detail)

The host's browser runs two things on the same camera stream:

- **The live:** an `RTCPeerConnection` that sends audio and video to the SFU.
- **The recording:** a `MediaRecorder` at about 1 Mbit/s video (+ audio,
  ≈ 0.5 GB per hour), producing a piece every few seconds. Pieces are buffered
  and uploaded as **R2 multipart parts** (8 MiB each, the last one smaller)
  through signed links from the server. Parts already uploaded survive a dead
  phone: when a live ends without the host (heartbeat lost), the server
  completes the upload from the parts R2 already has, so the recording keeps
  everything up to the last part.

Objects live under `lives/<hostId>/<liveId>.<mp4|webm>` in a private bucket.
A bucket **lifecycle rule deletes `lives/` objects 30 days after upload**, and
one aborts unfinished uploads after 1 day. Playback uses a signed GET link
valid for 1 hour, made only after the audience check.

### Data (one migration, safe to run twice)

- `lives`: id, host_id, title (≤ 100), status (`live` / `ended`),
  sfu_session_id, started_at, last_heartbeat_at, ended_at, recording_status
  (`recording` / `ready` / `failed` / `none`), recording_key,
  recording_upload_id, recording_mime, recording_bytes, duration_ms,
  expires_at (= ended_at + 30 days). At most one `live` per host (partial
  unique index). Server-only (no policies).
- `live_viewers`: (live_id, user_id), joined_at, last_seen_at. Written only by
  the server after the audience check. Viewer count = rows seen in the last 45 s
  (same window as group calls).
- `live_comments`: id, live_id, user_id, kind (`comment` / `heart` / `ended`),
  text (1–300 for comments), created_at. Added to the realtime publication. Read
  policy: the host, or someone with a `live_viewers` row for that live — so
  realtime only reaches people the server let in. Inserts only through the API.
  When a live ends the server adds an `ended` row: viewers see "Live ended" at
  once.
- All three: RLS on, nothing granted to anon, the restrictive
  "Two-factor sessions only" policy.

### Server (every route checks sign-in and the audience itself)

Audience = the host's accepted friends, minus anyone blocked either way
(`getFriendIds`), plus the host.

- `GET /api/lives` — friends' lives happening now (for the Stories bar) and my
  own.
- `POST /api/lives` `{ title, offer, mids }` — start: Live configured, rate
  limit, no other live of mine; create the row and an SFU session, publish the
  host's tracks with the browser's offer, start the R2 multipart upload; return
  the SFU answer and the live. Push "{name} is live" to the audience (respects
  their notification settings).
- `POST /api/lives/[id]/parts` `{ partNumber }` → signed upload link for that
  part; `POST /api/lives/[id]/end` `{ parts: [{ partNumber, etag }] }` → end,
  complete the recording, add the `ended` row.
- `POST /api/lives/[id]/heartbeat` (host, every 15 s) → viewer count. A live
  whose host is silent for 60 s, or that reaches 1 hour, is ended by the server
  the next time anyone asks (no cron, as with group calls and scheduled
  messages), completing the recording from the uploaded parts.
- `POST /api/lives/[id]/watch` → audience check, viewer cap (200, to keep
  bandwidth predictable), upsert `live_viewers`, new SFU session pulling the
  host's tracks; returns the SFU's offer. `PUT /api/lives/[id]/watch`
  `{ sessionId, answer }` → renegotiate. `POST /api/lives/[id]/watch/heartbeat`
  → viewer count and status.
- `POST /api/lives/[id]/comments` `{ kind, text? }` → only the host or a current
  viewer; rate limited (comments 20/min, hearts 60/min).
- `GET /api/users/[userId]/lives` → recordings that are `ready` and not expired,
  for the host or a friend. `GET /api/lives/[id]/recording` → a 1-hour signed
  link. `DELETE /api/lives/[id]` → host only: delete the object and the row.
- Env (server only): `CLOUDFLARE_REALTIME_APP_ID`,
  `CLOUDFLARE_REALTIME_APP_TOKEN`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
  `R2_SECRET_ACCESS_KEY`, `R2_LIVE_BUCKET`. Until all are set the Live button
  isn't shown (like the AI chat's `companionReady`) and the routes answer 503.
- Signing R2 links: the small `aws4fetch` package (MIT, free), server side only.

### Browser

- A host controller and a viewer controller (like `call-controller.ts`), using
  the existing ICE servers (TURN) for the connection to Cloudflare, the existing
  media helpers for camera / microphone errors, and the Screen Wake Lock API
  where available so the host's screen stays on.
- A short network drop (under 30 s) must not end the live: the host reconnects
  and republishes; viewers whose video stalls ask `/watch` again.
- The host and viewer screens and the recording player are lazy parts
  (`components/app/parts.tsx`); nothing downloads until used.
- Every new text has a Khmer entry in `km.ts`.

### Costs (estimates, to show the owner)

At ≈ 1.2 Mbit/s per viewer: 1,000 GB free ≈ 1,800 viewer-hours a month
(shared with call relaying). Recordings ≈ 0.5 GB per hour: 10 GB free ≈ 18–20
hours of lives kept at once; past that about $0.015 per extra GB per month.

## What the owner sets up by hand

1. Cloudflare → Realtime → create an **SFU app**; put its App ID and token in
   Vercel as the two `CLOUDFLARE_REALTIME_*` variables.
2. Cloudflare → R2 → turn on R2 (it usually asks for a payment card even inside
   the free amount), create a **private bucket for lives**, add the CORS policy
   (PUT and GET from the app's address, expose `ETag`), the lifecycle rules
   (delete `lives/` after 30 days; abort unfinished uploads after 1 day), and an
   R2 API token limited to that bucket; put the four `R2_*` variables in Vercel.
3. Run the migration in the Supabase SQL Editor.

## Testing

- Migration in PGlite: constraints, one live per host, cascades, the realtime
  read policy (a viewer sees comments only while admitted), the two-factor
  policy, nothing for anon.
- Server: SFU and R2 helpers against a mocked `fetch` (exact request shapes),
  signed links with fixed keys and time, every route with `createFakeSupabase`
  (audience, blocks, limits, ending without the host, completing from uploaded
  parts, expiry).
- Browser: controllers with fake `RTCPeerConnection` and `MediaRecorder`
  (part sizes and numbering, upload retry, ETag collection, end), the screens
  and the Stories bar / profile pieces with Testing Library.
- By hand after deploy: iPhone (Safari and Home Screen app), Android Chrome,
  desktop Chrome / Safari / Firefox; one host, two viewers on different
  networks; kill the host's network mid-live and check the recording.

## Calls I made (the owner can change them)

- Audience is friends only; the replay follows the friendship at the time it is
  watched (same rule as posts).
- Viewer cap 200 per live; live length 1 hour; title optional, ≤ 100
  characters; comments ≤ 300 characters.
- Notification goes out as an activity push, so people who turned activity
  notifications off don't get it.
- Replays show the video only (comments aren't replayed).
- Recording at about 1 Mbit/s, MP4 whenever the browser can.

## Risks to check first

- R2's presigned-URL page lists GET, HEAD, PUT and DELETE but not `UploadPart`.
  The first build step proves a signed `UploadPart` link works against the
  owner's bucket. If it doesn't, fall back to restarting the recorder every few
  minutes and storing each piece as its own object, played back one after
  another (small gaps between pieces).
- The host uploads the live and the recording at the same time; on weak mobile
  data the recording upload may fall behind. Parts wait in memory and upload
  when they can; if memory use passes a limit, the recording (not the live) is
  marked failed.
- Chrome WebM recordings may not seek well; MP4 is preferred where available.
