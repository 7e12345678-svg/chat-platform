# Custom GIFs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Users make GIFs from a video clip or photos, keep them in a private "My GIFs" collection, send them, and save GIFs others send.

**Architecture:** The browser encodes a real .gif with `gifenc`; the server stores it at `message-images/<userId>/gifs/<uuid>.gif`. Sending copies it into `<userId>/<conversationId>/` and posts an ordinary image message, so the existing signing, realtime, forwarding and viewer code applies unchanged.

**Tech Stack:** Next.js 16 route handlers, Supabase Storage (admin client), React 19, Vitest, gifenc 1.0.3 (MIT).

**Spec:** `docs/superpowers/specs/2026-12-22-custom-gifs-design.md`

## Global Constraints

- Max upload 5 MB; GIF bytes must start with `GIF8`; MIME `image/gif`.
- Encoding: max width 480, fall back to 360 then 240 when over 5 MB; video 10 fps, 1–5 s; photos 2–10, delays 250/500/1000 ms.
- Collection max 60 GIFs per user. Rate limit key `upload` for create/save/send-copy.
- No DB migration. No TODOs. Every new `t("…")` string gets a `km.ts` entry.
- Off in the AI companion chat.

## Review Focus

- A file renamed to .gif that isn't a GIF → 400 (magic-byte check), test in Task 2.
- Saving a GIF from a message in a chat the user isn't in → 403/404, test in Task 2.
- Sending a GIF id that is not a uuid (path traversal like `../x`) → 400, test in Task 3.
- Collection full (60) → 400 with a clear message, test in Task 2.
- Tenor disabled → no "not set up" text, My GIFs still shown, test in Task 5.

---

### Task 1: GIF encoder helpers

**Files:** Create `apps/web/src/lib/chat/gif-maker.ts`, `apps/web/src/types/gifenc.d.ts`; Test `apps/web/src/lib/chat/gif-maker.test.ts`; add dep `gifenc`.

**Produces:**
- `GIF_MAX_BYTES = 5*1024*1024`, `GIF_WIDTHS = [480,360,240]`, `GIF_FPS = 10`, `MAX_CLIP_SECONDS = 5`, `MIN_PHOTOS = 2`, `MAX_PHOTOS = 10`, `PHOTO_SPEEDS = { fast: 250, normal: 500, slow: 1000 }`, type `PhotoSpeed`.
- `fitSize(width, height, maxWidth): { width, height }` (never upscales, even numbers ≥ 2).
- `clipFrameTimes(duration, start, length, fps = GIF_FPS): number[]` (clamped to the video).
- `encodeGif(frames: { data: Uint8ClampedArray; width; height }[], delayMs): Uint8Array`.
- `isGifBytes(bytes: Uint8Array): boolean`.
- `makeGif(drawFrames: (width) => Promise<FrameData[]>, delayMs): Promise<Blob>` – tries each width, throws `GifTooLargeError`.
- DOM helpers `videoFrames(file, start, length)` / `photoFrames(files)` returning a `drawFrames` function.

Tests: fitSize keeps ratio/no upscale; clipFrameTimes(10, 2, 1) → 10 times from 2.0 to 2.9, clamps past end; encodeGif output starts with "GIF89a" and isGifBytes true; makeGif falls back to the next width when the first result is too large and throws GifTooLargeError when all are.

### Task 2: My GIFs API

**Files:** Create `apps/web/src/lib/chat/my-gifs.ts`, `apps/web/src/app/api/gifs/mine/route.ts`, `apps/web/src/app/api/gifs/mine/[gifId]/route.ts`; tests next to each route (node env).

**Produces:** `myGifFolder(userId)`, `myGifPath(userId, id)`, `MAX_MY_GIFS = 60`, `isGifMessagePath(path)`; GET → `{ gifs: {id,url}[] }`; POST multipart → `{ gif }` 201; POST `{messageId}` → `{ gif }` 201; DELETE → `{ id }`.

Tests: 401 without user; GET lists newest first with signed URLs; POST rejects non-GIF bytes, >5 MB, full collection; POST messageId rejects non-member and non-gif message, copies on success; DELETE rejects bad id, removes path.

### Task 3: Send a saved GIF

**Files:** Create `apps/web/src/app/api/conversations/[conversationId]/gif/route.ts` + test. Modify `message-api.ts` and `messages.ts` previews (`.gif` image → "GIF") + their tests.

Tests: non-uuid gifId → 400; non-member → 403; missing GIF → 404; success copies to `<me>/<chat>/<uuid>-gif.gif` and returns `{ path }`.

### Task 4: GifMaker dialog

**Files:** Create `apps/web/src/components/chat/GifMaker.tsx` + test; register in `parts.tsx`.

Props: `{ open, onClose, onSave: (blob: Blob, send: boolean) => Promise<string | null> }`. Tests (encoder mocked): photos mode needs 2+ photos before "Make GIF"; preview shows; Save calls onSave(blob,false); Save and send calls onSave(blob,true); error text shown when onSave returns a message.

### Task 5: Picker, composer, chat wiring

**Files:** Modify `StickerPicker.tsx` (+test), `MessageComposer.tsx`, `ChatArea.tsx` (+features test), `ChatApp.tsx` (+test), `km.ts`.

- StickerPicker new props `myGifs?: { enabled: boolean }` handled via `onSendMyGif?(id)`, `onCreateGif?()`; it fetches `/api/gifs/mine` on the GIF tab, delete button calls DELETE; GIF tab shown when `onSendGif || onSendMyGif`.
- ChatApp: `sendMyGif(id)` → POST `/gif` → POST messages `{imagePath}`; `saveCreatedGif(blob, send)`; `saveGifFromMessage(message)` → toast.
- ChatArea: menu item "Save GIF" for others' messages whose image URL path ends in `.gif`.

### Task 6: Full verification

Run `pnpm test`, `pnpm lint`, `pnpm exec tsc --noEmit`, `pnpm build` in `apps/web`; fix until green.
