# «មិត្ត AI» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI contact in the normal chat: visible now with «ឆាប់ៗនេះ», able to answer as soon as a Claude key is set.

**Architecture:** The AI is an account with a fixed id. Browser-safe constants live in `shared.ts`; everything else under `src/lib/companion/` is server only. The message route decides what may be sent to it and hands over to the reply engine after the response. The screens get one boolean, `companionReady`, with the chat list.

**Tech Stack:** Next.js 16.3.4, React 19.2.8, Supabase, `@anthropic-ai/sdk` 1.x (server only, loaded on use), Vitest 5.

**Spec:** `docs/superpowers/specs/2026-12-20-ai-companion-design.md`

## Global Constraints

- All paths are under `apps/web/`. Use `./node_modules/.bin/…`, never `npx`.
- Name «មិត្ត AI», username `mitt_ai`, model `claude-haiku-5-5`, 50 messages per day, wait 1.5 s, 40 messages / 16,000 characters of history.
- Without `ANTHROPIC_API_KEY`: no database writes, no request to Claude.
- Every `t("…")` text has a Khmer entry in `src/lib/i18n/km.ts`. No បាទ / ចាស.
- Never log message text.
- Components: no try/finally, no throw inside try (React Compiler); use `attempt`.
- Tests use the fake Supabase client, never the real AI id in the real database.
- Commit only when the owner asks.

## Review Focus

- Three messages sent quickly: one answer, to all three (Task 5).
- A message sent while Claude is still answering the previous one: the old answer is dropped (Task 5).
- Suicide words when the limit is reached or the key is gone: the help numbers still come (Tasks 4, 5).
- A Khmer message with zero-width spaces between words: still recognised (Task 3).
- "Typing…" left on because the server stopped half-way: disappears by itself (Task 7).

---

### Task 1: Who the AI is

**Files:** Create `src/lib/companion/shared.ts`, `src/lib/companion/shared.test.ts`, `public/mitt-ai.svg`. Modify `src/lib/profiles/profile-schemas.ts`.

**Produces:** `COMPANION_ID`, `COMPANION_USERNAME`, `COMPANION_NAME`, `COMPANION_AVATAR`, `isCompanion(userId?: string | null): boolean`, `isCompanionChat(directKey?: string | null): boolean`.

- [x] Failing tests: the id is a valid uuid; `isCompanion` is true only for it; `isCompanionChat(getDirectKey(me, COMPANION_ID))` is true, another pair and `null` are false; `UsernameSchema` refuses `mitt_ai` and `Mitt_AI`; `DisplayNameSchema` refuses «មិត្ត AI», also with extra spaces, zero-width spaces and lower case; the avatar file exists.
- [x] Run, see them fail. Implement. Run, see them pass.

### Task 2: Starting the chat, and keeping the AI out of lists of people

**Files:** Create `src/lib/companion/config.ts`, `src/lib/companion/start.ts`, `src/app/api/companion/route.ts`, `src/app/api/companion/route.test.ts`. Modify `src/app/api/conversations/route.ts`, `src/lib/profiles/search.ts`, `src/app/api/friends/requests/route.ts`, `src/lib/chat/groups.ts`, `src/lib/account.ts`, `src/lib/rate-limit.ts`.

**Produces:**
- `companionReady(): boolean`, `companionModel(): string`, `dailyMessages(): number`
- `startCompanionChat(supabase, userId, language): Promise<string | null>` (conversation id)
- `POST /api/companion` body `{ adult: true, language: "km" | "en" }` → `{ success, data: ConversationSummary }`, 201
- `GET /api/conversations` → extra top-level `companionReady: boolean`

- [x] Failing tests for the route: 401 signed out; 503 without key and no database call; 400 without `adult: true`; with a key: creates the account once (second start doesn't), fills name / picture / bio, makes the chat with both members, writes the greeting once, in the chosen language; 429 after 5 starts in a day.
- [x] Failing tests for the guards: `POST /api/conversations` with the AI's id → 403; search leaves the AI out; friend request → 400; groups drop the id; deleting an account deletes the AI chat completely.
- [x] Run, see them fail. Implement. Run, see them pass.

### Task 3: Fixed words

**Files:** Create `src/lib/companion/texts.ts`, `src/lib/companion/texts.test.ts`.

**Produces:** `type Language = "km" | "en"`, `languageOf(text: string, fallback?: Language): Language`, `GREETING`, `UNAVAILABLE`, `DECLINED`, `HELP` (each `Record<Language, string>`), `isNotice(text: string): boolean`, `needsHelp(text: string): boolean`.

- [x] Failing tests: Khmer letters → `km`; `needsHelp` true for «ខ្ញុំចង់ស្លាប់», «ចង់សម្លាប់ខ្លួន» (also with U+200B inside), «លែងចង់រស់», "I want to kill myself"; false for «សើចចង់ស្លាប់», "this game is killing me", ordinary talk; `HELP` has 1280, 016 222 597, 095 777 004 and 119 in both languages; `isNotice` covers greeting, unavailable, declined, not `HELP`.
- [x] Run, see them fail. Implement. Run, see them pass.

### Task 4: What can be sent to the AI

**Files:** Create `src/lib/companion/rules.ts`. Modify `src/app/api/conversations/[conversationId]/messages/route.ts`. Test: `src/app/api/conversations/[conversationId]/messages/companion.test.ts`.

**Consumes:** `isCompanionChat`, `companionReady`, `needsHelp`, `replyAsCompanion` (Task 5, mocked here).

**Produces:** `startOfToday(now?: number): Date` (midnight in Phnom Penh, UTC+7), `checkCompanionMessage(supabase, conversationId, userId, body): Promise<{ ok: true; helpOnly: boolean } | { ok: false; status: number; message: string }>`.

- [x] Failing tests: text, sticker, reply → 201 and `replyAsCompanion(supabase, { conversationId, userId, messageId, helpOnly: false })`; photo, file, voice, GIF, location, forward → 400, nothing saved; no key → 503; limit reached → 429; suicide words with no key or over the limit → 201 with `helpOnly: true`; ordinary chats never call it.
- [x] Run, see them fail. Implement. Run, see them pass.

### Task 5: The answer

**Files:** Create `src/lib/companion/prompt.ts`, `src/lib/companion/reply.ts`, `src/lib/companion/reply.test.ts`, `src/lib/companion/prompt.test.ts`. Modify `package.json` (`@anthropic-ai/sdk`), `src/test/bundle.test.ts`.

**Produces:** `SYSTEM_PROMPT`, `aboutNow(displayName, now)`, `toTurns(rows, userId)`, `replyAsCompanion(supabase, { conversationId, userId, messageId, helpOnly }): Promise<void>`.

- [x] Failing tests with the real SDK against a small local server (`ANTHROPIC_BASE_URL`): the request has the model, `effort: "low"`, the cached instructions, turns that start and end with the person; the answer is saved as the AI's message; typing on then off; messages marked read; no answer when a newer message exists before or after the call; thinking blocks skipped; refusal → `DECLINED`; error → `UNAVAILABLE`; suicide words → `HELP` added once; `helpOnly` never calls Claude; nothing logged contains the message text.
- [x] Run, see them fail. Implement. Run, see them pass.

### Task 6: Finding it

**Files:** Create `src/components/companion/CompanionRow.tsx`, `src/components/companion/CompanionIntroDialog.tsx`, `src/components/companion/CompanionIntroDialog.test.tsx`. Modify `src/components/app/parts.tsx`, `src/components/app/ChatApp.tsx`, `src/components/layout/ConversationList.tsx`, `src/components/chat/NewConversationDialog.tsx`, `src/lib/i18n/km.ts`, `src/test/bundle.test.ts`, and their tests.

**Produces:** `CompanionIntroDialog({ ready, onClose, onStart: () => Promise<string | void> })`; props `companion?: { ready: boolean; onOpen: () => void }` on the list and the dialog.

- [x] Failing tests: the empty list offers it, with "Coming soon" when not ready; first row under "New message", gone while searching for something else or making a group; the introduction names AI, Claude, 18; not ready → button disabled and no request; ready → one `POST /api/companion`, then the chat opens; a server message is shown in the dialog; an existing AI chat opens directly.
- [x] Run, see them fail. Implement. Run, see them pass.

### Task 7: Inside the chat

**Files:** Modify `src/components/app/ChatApp.tsx`, `src/components/layout/ChatArea.tsx`, `src/components/layout/MessageComposer.tsx`, `src/components/layout/RightPanel.tsx` and their tests.

**Produces:** `canAttach?: boolean` (default true) on ChatArea and MessageComposer. RightPanel knows the AI by `otherUser.id`, so it needs no new prop.

- [x] Failing tests: the header says "AI · not a person"; no call, paperclip, microphone, GIF or location buttons; stickers stay; the panel has no friend, story or presence lines, but block and report; the AI isn't offered when forwarding; "typing…" goes away by itself after 60 s and when the answer arrives.
- [x] Run, see them fail. Implement. Run, see them pass.

### Task 8: Check the whole thing

- [x] `tsc`, `eslint`, all tests, `next build`, React Compiler check, bundle test.
- [x] In a real browser with made-up data, phone and computer, Khmer, light and dark: empty list, "+", introduction without and with a key, the chat, the panel.
- [x] Account creation with a chosen id against the real Supabase, with a throw-away id that is removed again.
