# Custom GIFs — design

Date: 2026-12-22 · Status: approved ("start") · Part 2 of "GIFs and themes"

## Intent

People can make their own GIFs, from a short video clip or a few photos, keep
them in a private "My GIFs" collection and send them in any chat. GIF messages
then work even when Tenor search is not configured (`TENOR_API_KEY` unset),
which is the case on this server today.

## Goals

- GIF tab shows **My GIFs** first: a "+ Create" tile and the user's saved GIFs.
  Tapping a saved GIF sends it to the open chat.
- **Create** from a video (choose a start point, length 1–5 s) or from
  2–10 photos (reorder, remove, speed fast/normal/slow). Looping preview,
  then **Save** or **Save and send**.
- Each saved GIF has a delete button (on hover with a mouse, always shown on
  touch screens). My call: a button instead of a long press, so it works the
  same with a mouse and is reachable by keyboard and screen readers.
- A GIF someone sent you can be added to your collection with **Save GIF**
  in the message menu: GIFs made in the app, GIFs attached as photos, and
  Tenor GIFs (the server downloads those from Tenor's media hosts only,
  redirects refused, must be a real GIF ≤ 5 MB). An attached GIF is always
  stored with a `.gif` name so it is recognised as one.
- Tenor search stays below My GIFs. When it isn't configured the search box
  and the "not set up" message are hidden instead of shown as an error.

## Non-goals

- No text captions, stickers on frames, filters or trimming UI beyond start + length.
- No sharing collections between users; no public GIF library.
- No change to Tenor GIF messages.

## Anti-goals

- A GIF made on Android/desktop must play on older iPhones (the voice-message
  WebM problem must not repeat).
- No GIF may be visible to anyone outside the chat it was sent in.
- No database migration needed to use the feature.

## Constraints

- Upload limit 5 MB (message-images bucket, image/gif allowed).
- Storage is private; URLs are signed (`lib/signed-urls.ts`).
- The messages route only accepts `imagePath` under `<senderId>/<conversationId>/`.

## Approaches considered

1. **Real .gif encoded in the browser, stored in Storage, sent as an image
   message (chosen).** Plays everywhere, reuses the whole image-message path
   (signing, realtime, forwarding, viewer, delete). Cost: bigger than video,
   256 colours.
2. Short muted MP4/WebM "GIF". Smaller and nicer, but MediaRecorder output
   differs per browser (WebM from Chrome does not play on older iOS) and needs
   a new message kind.
3. Server-side encoding (ffmpeg). Needs a binary / paid service on the host; rejected.

## Design

- **Encoding** (`lib/chat/gif-maker.ts`, uses the MIT `gifenc` package):
  frames drawn to a canvas at most 480 px wide, video sampled at 10 fps,
  per-frame palette (`quantize` 256 → `applyPalette`), infinite loop. If the
  result is over 5 MB it is redone at 360 px, then 240 px; if still too big the
  user is told to choose a shorter clip. Photo speeds: fast 250 ms,
  normal 500 ms, slow 1000 ms per photo. Work yields between frames so the
  page stays responsive.
- **Storage layout** (bucket `message-images`):
  - collection: `<userId>/gifs/<uuid>.gif`
  - sent copy: `<userId>/<conversationId>/<uuid>-gif.gif` (a copy, so deleting
    from the collection never breaks a sent message).
- **API**
  - `GET /api/gifs/mine` → `{ gifs: [{ id, url }] }`, newest first, signed URLs.
  - `POST /api/gifs/mine` multipart `file` (must be image/gif, start with
    `GIF8`, ≤ 5 MB) → `{ gif }`; or JSON `{ messageId }` to save a GIF from a
    message the user can see (member of its conversation, image path ends in
    `.gif`). Max 60 GIFs per user. Rate limit `upload`.
  - `DELETE /api/gifs/mine/<id>`.
  - `POST /api/conversations/<id>/gif` JSON `{ gifId }` → member check, copy
    into the conversation folder → `{ path }`. The client then sends an
    ordinary image message with that `imagePath`.
- **Previews**: an image message whose path ends in `.gif` shows "GIF" in the
  chat list instead of "📷 Photo".
- **UI**: `GifMaker` dialog (lazy-loaded via `parts.tsx`), opened from the
  composer (the picker popover closes first). Strings get Khmer entries.
- Off in the AI companion chat (like Tenor GIFs).

## Left to the builder

Exact layout of the maker dialog within the app's existing dialog style.
