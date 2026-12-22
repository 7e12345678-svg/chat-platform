# Chat Themes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each chat can have a theme (ready-made or a gallery photo) that every member sees, changed from the chat's info panel, announced by a small line in the chat.

**Architecture:** The theme lives on `conversations` (3 new columns). `PUT /api/conversations/[id]/theme` saves it and writes one event message; the existing inbox / chat Realtime channels deliver that message, and clients then re-read the theme with `GET …/theme`. Presets live in `lib/chat/chat-themes.ts` and are applied as CSS variables on the chat area only.

**Tech Stack:** Next.js 16 route handlers, Supabase (Postgres + private Storage), React 19, Tailwind 4, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-chat-themes-design.md`

## Global Constraints

- Migration goes in `supabase/migrations/`; the owner runs it by hand. Before it runs, the app must work as today (no theme) and saving shows "Themes need a database update. Please try again later."
- Every new `t("…")` string gets a `km.ts` entry (i18n coverage test).
- Theme changes: **no push**, **not unread**, **don't move the chat to the top**.
- Only members can load the background photo (signed URL after a membership check).
- Nothing is committed without the owner's OK (commit steps are skipped).

## Deviation from the spec (decided while building)

The event is stored in the existing `messages.call_info` jsonb as `{ "event": "theme", "theme": <id|"photo"|null> }` instead of a new `event_info` column. Every message query already selects `call_info`, so message loading keeps working before the migration; `readCallInfo` ignores it (no `callId`), search already skips `call_info` rows, forwarding and editing already refuse them. Event messages are inserted with `status: "read"`, so clients never count or notify them.

## Review Focus

1. Theme set while the other person has the chat open → their background changes without reload (selected-chat channel path, not only the inbox).
2. A photo theme, then a preset → old photo file is deleted; reset → columns cleared and file deleted.
3. Migration not run → chat list still loads (theme query error ignored), PUT answers 503 with the message above.
4. A non-member calling GET/PUT → 403, no signed URL.
5. Event line as newest message → chat list preview / order use the newest *non-event* message.

---

### Task 1: Presets and event helpers

**Files:** Create `apps/web/src/lib/chat/chat-themes.ts`, test `apps/web/src/lib/chat/chat-themes.test.ts`

**Interfaces (Produces):**
- `type ChatThemeId = "ocean" | "sunset" | "forest" | "berry" | "night" | "rose" | "gold" | "mint"`
- `CHAT_THEMES: ChatThemePreset[]` — `{ id, label, swatch, dark: ThemeColors, light: ThemeColors }`, `ThemeColors = { background: string; accent: string; other: string; otherText: string }`
- `isChatThemeId(value: unknown): value is ChatThemeId`
- `PHOTO_ACCENTS` = `ACCENTS` from `lib/theme.ts`; `isPhotoAccent(value)`
- `interface ChatTheme { id: ChatThemeId | "photo"; accent: string | null; backgroundUrl: string | null }` (null theme = default look)
- `interface ChatEvent { type: "theme"; theme: ChatThemeId | "photo" | null }`, `readChatEvent(callInfo: unknown): ChatEvent | null`, `themeEventInfo(theme): { event: "theme"; theme }`
- `THEME_EVENT_PREVIEW = "changed the theme"`, `THEME_RESET_PREVIEW = "reset the theme"`
- `chatThemeStyle(theme: ChatTheme | null): Record<string, string> | undefined` — sets `--ct-bg-dark/light`, `--ct-other-dark/light`, `--ct-other-text-dark/light`, `--ct-accent`; photo → `url("…")` under a dark (45 %) / white (55 %) veil.
- `describeThemeEvent(event, isMine, name): string` — "You changed the theme" / "{name} changed the theme" / "… reset the theme" (via `t()`).

Tests: every preset id is accepted and unknown ids are refused; `readChatEvent` reads theme events and returns null for call infos / garbage; `chatThemeStyle(null)` is undefined; preset style has both modes; photo style contains the URL and the veil; `describeThemeEvent` wording incl. reset.

### Task 2: Migration

**Files:** Create `supabase/migrations/20270103000000_chat_themes.sql`

- `conversations.theme text` (check: null or one of the 8 ids or `'photo'`), `theme_background_path text`, `theme_accent text`.
- `get_conversation_overview`: unread counts and the last message skip rows where `call_info->>'event' is not null`.
- `touch_conversation_on_message`: skip such rows (no jump to the top).
- Safe to run twice; ends with `notify pgrst, 'reload schema'`.

### Task 3: Server — load, save, announce

**Files:** Create `apps/web/src/lib/chat/conversation-theme.ts`, `apps/web/src/app/api/conversations/[conversationId]/theme/route.ts` (+ `route.test.ts` with `fakeSupabase`); modify `lib/chat/conversations.ts`, `lib/chat/message-api.ts`, `lib/chat/messages.ts`, `lib/chat/organize.ts`, `lib/rate-limit.ts`.

**Interfaces:**
- `loadConversationThemes(supabase, ids: string[]): Promise<Map<string, ChatTheme>>` — one query on `conversations` (`id, theme, theme_accent, theme_background_path`), errors → empty map; photo paths signed in one `signUrls(…, IMAGE_BUCKET, …)` batch.
- `ConversationSummary.theme: ChatTheme | null`.
- `ApiMessage.event?: ChatEvent` (and `Message.event` on the client); event messages are "rich" (text = "", summary = content).
- `RATE_LIMITS.chatTheme = { limit: 20, windowMs: 60 * 60_000 }`.
- `GET …/theme` → `{ success, data: { theme: ChatTheme | null } }` (members only).
- `PUT …/theme` — JSON `{ theme: ChatThemeId | null }` or multipart `file` (jpeg/png/webp ≤ 5 MB) + `accent`. Uploads to `message-images` at `<conversationId>/theme/<uuid>.<ext>`, updates the columns (503 + message when they're missing), deletes the previous photo, inserts the event message (`status: "read"`), returns `{ theme, message }`.
- `hitText`: events → "🎨 " + content.

Route tests: 401, 403 non-member, 400 unknown preset, 400 wrong file type, preset save writes columns + event message with `status: "read"`, reset clears columns and deletes the old photo, missing column → 503, GET returns theme.

### Task 4: Client — sheet, panel button, chat look, live update

**Files:** Create `apps/web/src/components/chat/ThemeSheet.tsx` (+ test); modify `components/layout/RightPanel.tsx`, `components/layout/ChatArea.tsx`, `components/app/ChatApp.tsx`, `app/globals.css`, `lib/i18n/km.ts`.

- `ThemeSheet({ open, current: ChatTheme | null, onClose, onSave(choice): Promise<string | null> })`, `choice = { kind: "preset"; theme: ChatThemeId | null } | { kind: "photo"; file: File; accent: string }`. Tapping only previews; **Set theme** saves (spinner, error toast text, stays open on error); gallery photo is shrunk with `shrinkPhoto(file, 1600)`.
- RightPanel: "Theme" row (`onOpenTheme`) for any chat with a conversation.
- ChatArea: prop `theme?: ChatTheme | null`; root gets `data-chat-theme` + `chatThemeStyle`; others' bubbles read `--bubble-other`; event messages render as a centered muted line.
- globals.css: `[data-chat-theme]` maps `--ct-*-dark` (default) / `--ct-*-light` (`html[data-theme="light"]`) to `--chat-bg`, `--bubble-other`, `--bubble-other-text`, `--primary`.
- ChatApp: `conversation.theme` state; save → update state; incoming event message (inbox or open chat) → `GET …/theme` and update that conversation; list preview/order skip event messages.

Tests: ThemeSheet preview-only until Set theme, reset sends `theme: null`, error keeps it open; ChatArea renders the event line and theme attribute; i18n test.

### Task 5: Verify

Run all tests, `tsc --noEmit`, `eslint`, `next build`.
