# Chat themes: a look for each chat, shared by its members

Part 1 of the "GIFs and themes" upgrade. Part 2 (making your own GIFs from a
video or several photos) gets its own design after this ships.

## Why

The owner wants chats to feel personal and fun, the way Messenger and Telegram
let two people dress up their chat. Today the only look is the app-wide
Appearance setting, which each person sets for themselves on one device.

## Decided by the owner

- A theme belongs to one chat, and **everyone in that chat sees the same
  theme** ("theme with another user").
- A theme can use **a photo from the person's own gallery** as the background.
- Ready-made themes too, for people who don't want a photo.
- Themes first, own GIFs second.

## Goals

- In any chat: ⋮ → **Theme** → pick a ready-made theme or **Choose from
  gallery** → preview → **Set theme**.
- The other person (or every group member) sees it right away, without
  reloading, and a short line appears in the chat: "Dara changed the theme".
- **Reset** brings back the normal look for everyone.
- Text stays easy to read on any photo, in light and dark mode.
- Only members of the chat can ever load its background photo.

## Not now

Per-person nicknames, custom emoji per chat, animated or video backgrounds,
choosing your own bubble colour with a colour picker, themes for the chat list
or the whole app, a theme gallery to share between chats.

## Would make it a failure

- Text that can't be read on a busy or bright photo.
- Someone outside the chat can open the background photo.
- Changing a theme sends a push notification or makes the chat jump to the top
  with an unread badge, as if someone wrote a message.
- Opening a chat with a photo theme is noticeably slower (a 10 MB camera photo
  downloaded every time).
- A theme from one chat leaking into another chat or into the rest of the app.

## Approaches

1. **Shared theme stored on the chat (chosen).** Two columns on
   `conversations` (`theme`, `theme_background_path`); the change is announced
   with a small event message, which the existing live inbox already delivers to
   every member, so their screen updates at once. Fits "everyone sees the same
   theme" and reuses how call history lines already work (`call_info`).
2. **Each person picks their own theme for a chat.** Stored next to mute /
   archive in the private chat settings. Simpler (nobody else is affected, no
   announcement), but it is not what the owner asked for: the other person
   would never see it.
3. **Theme only on this device (localStorage), like Appearance today.** No
   database change at all, but it doesn't follow the person to another phone and
   the other person never sees it. Rejected for the same reason as 2.

## How it works

### What people see

```
┌─────────────────────────────────┐
│ ←  Dara               📞  📹  ⋮ │   ⋮ → Theme
├─────────────────────────────────┤
│  (background: preset gradient   │
│   or their photo, dimmed)       │
│                                 │
│   ┌──────────────┐              │
│   │ hi!          │              │   others' bubbles: theme's "other" colour
│   └──────────────┘              │
│         — Dara changed the theme —   (centered, small, muted)
│              ┌───────────────┐  │
│              │ love it 😍    │  │   my bubbles: theme's accent colour
│              └───────────────┘  │
├─────────────────────────────────┤
│ 📎 📍 [ Type a message… ] 🎤    │
└─────────────────────────────────┘
```

**Theme sheet** (bottom sheet on phones, dialog on desktop):

```
Theme
[ Default ] [ Ocean ] [ Sunset ] [ Forest ] [ Berry ] [ Night ] [ Rose ] [ Gold ]
[ 🖼  Choose from gallery ]
┌─ preview: the chat with two sample bubbles on the chosen look ─┐
└────────────────────────────────────────────────────────────────┘
                                     [ Cancel ]  [ Set theme ]
```

- Tapping a theme only changes the preview; nothing is saved until **Set
  theme**.
- **Choose from gallery** opens the phone's photo picker (`<input type="file"
  accept="image/*">`). The photo is shrunk in the browser before upload (reuse
  `shrinkPhoto` from `lib/shrink-photo.ts`, max side ~1600 px), then shown in
  the preview. A photo background is drawn with a dark overlay (about 35–45 %
  black in dark mode, a white veil in light mode) so text stays readable.
- A photo theme also gets an accent colour for my bubbles; use one ready-made
  accent (the user can tap one of the preset colour dots under the photo
  preview, default = the app's purple).
- **Default** = no theme (the chat looks as it does today). Choosing it and
  pressing Set theme resets the chat for everyone.
- While saving: button shows a spinner; on error a toast ("Could not change the
  theme") and the sheet stays open.

### The event line

- Stored as a message with a new `event_info jsonb` column, e.g.
  `{ "type": "theme", "theme": "ocean" }`, `{ "type": "theme", "theme":
  "photo" }` or `{ "type": "theme", "theme": null }` (reset). `content` holds a
  plain preview such as "changed the theme" so older clients and the chat list
  show something sensible.
- Rendered as a centered system line (like call lines are special today):
  "You changed the theme" / "Dara changed the theme" / "… reset the theme".
  In Khmer via `t()` with `km.ts` entries.
- **No push notification** and **not counted as unread** (see Would make it a
  failure). The builder decides the exact mechanism: either skip these rows in
  the unread count and the push path, or mark the sender's members' read state;
  the outcome is what matters.

### Live update

- The other side already receives every new message through the inbox
  subscription (`subscribeToInbox`). When a message with
  `event_info.type === "theme"` arrives, the client updates that conversation's
  theme in its state (and fetches the new signed photo URL if the theme is a
  photo, via the conversation endpoint below). No new Realtime channel.

### Data and API

- Migration (the owner runs it by hand in the Supabase SQL Editor):
  - `conversations.theme text null` — preset id, `'photo'`, or null.
    Check constraint against the preset ids + `'photo'`.
  - `conversations.theme_background_path text null` — Storage path, only when
    `theme = 'photo'`.
  - `conversations.theme_accent text null` — accent id for photo themes.
  - `messages.event_info jsonb null`.
- Photo storage: the existing private `message-images` bucket, path
  `<conversationId>/theme/<uuid>.<ext>`; served with `signUrls` only after a
  membership check, like message photos. The previous background file is
  deleted when the theme changes or is reset.
- `PUT /api/conversations/[conversationId]/theme`
  - JSON body `{ theme: presetId | null }` for presets/reset, or multipart with
    a `file` (image/jpeg|png|webp, ≤ 5 MB after shrinking) and `accent` for a
    photo theme.
  - Members only (`checkConversationMembership`); any member may change it, in
    direct chats and groups. Blocked pairs: allowed (it doesn't contact anyone
    new) — builder may revisit.
  - Rate limited (new rule, e.g. 20 per hour per user).
  - Writes the columns, inserts the event message, returns
    `{ theme, accent, backgroundUrl }` and the event message.
- Conversation summaries (`loadConversationSummaries` in
  `lib/chat/conversations.ts`) gain `theme: { id, accent, backgroundUrl } |
  null`, with the background URL signed in the same batch as other photos.

### Presets

About eight presets in one place (e.g. `lib/chat/chat-themes.ts`): id, label,
background (CSS gradient), my-bubble colour, others'-bubble colour, each with a
light-mode and dark-mode variant. Applied by setting CSS variables on the chat
area's root element only (`--chat-bg`, `--bubble-mine`, `--bubble-other`,
`--bubble-mine-text`), so nothing outside that chat changes. Existing bubble
classes (`bg-[var(--primary)]` in `ChatArea.tsx`) read these variables with the
current colours as fallback.

## Constraints

- No Supabase CLI: the migration file goes in `supabase/migrations/` and the
  owner runs it by hand; the app must not crash before it is run (treat missing
  columns as "no theme" and show a clear error when saving).
- Tests that touch API routes hit the real Supabase project; they must create
  and delete their own throwaway conversations.
- Every new `t("…")` string needs a Khmer entry (the i18n coverage test fails
  otherwise).
- The owner commits and pushes; nothing is committed without asking.

## Left to the builder

Exact preset colours and names, the overlay strength, the sheet's component
structure, how unread/push skip event messages, image size limits, the rate
limit numbers, and test layout.
