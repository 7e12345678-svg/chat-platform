# «មិត្ត AI»: an AI to chat with

## Why

New people have no friends in the app yet, so there is nobody to write to and
they leave. An AI contact gives everyone somebody who answers, and points them
towards real people.

## Decided by the owner

- The AI is a contact inside the normal chat, not a separate page.
- Put it in the app now. It doesn't have to answer yet: there is no Claude key
  or credit. Until there is, it shows «ឆាប់ៗនេះ» (coming soon).
- Model: Claude Haiku 5.5 (no Claude Max subscription). Can change later.
- 18 or older only. It says it is an AI. No romance, no sexual talk.
- 50 messages per person per day.

## Goals

- Someone without chats finds it at once, and others find it under "+".
- Honest before the first message: an AI, sent to Claude, 18+.
- Costs nothing and writes nothing to the database while there is no key.
- With a key: short answers in the person's language, like a friend would write.

## Not now

Photos, voice, calls, groups, memory between chats, streaming text, choosing a
personality, an admin page for it.

## Would make it a failure

- Anyone believing it is a person.
- Someone talks about suicide and gets a bare error, or a made-up number.
- A surprise bill.
- It shows up as an ordinary person in search, friends or groups.

## Approaches

1. **A contact in the existing chat (chosen).** History, unread counts, push,
   replies and typing work as they are. The AI needs an account of its own, and
   every list of people has to leave it out.
2. A separate AI page. Nothing to leave out, but a second chat screen to build
   and keep up, and it doesn't feel like writing to a friend.
3. Answering inside the browser, nothing stored. Would put the key in the
   browser. Ruled out.

## How it behaves

**Finding it.** No chats yet: a row "Chat with មិត្ត AI" right under the "Find
friends" button, because real people come first. Otherwise: the first row under
"+ New message". Without a key both carry "Coming soon". Tapping opens a short introduction. Once the chat exists, the row
opens the chat.

**Introduction.** It is an AI and can be wrong. What you write there and your
name go to Claude (Anthropic) to be answered; other chats never do. 18 or older.
Button: "I'm 18 or older, start chatting". Without a key: "Coming soon", not
clickable.

**In the chat.** The line under the name says "AI · not a person" instead of
online / last seen. Text, stickers and replies work. Photos, files, voice, GIF,
location, calls and forwarding into it are hidden, and the server refuses them.
Friend, story and profile actions are hidden; mute, block and report stay.

**Answering.** Waits 1.5 s in case more messages follow, marks them read, shows
typing, sends at most the last 40 messages (16,000 characters) to Claude,
writes the answer, sends the push notification. A newer message makes the
running answer void; only the newest one is answered.

**When it can't answer.** A plain sentence in Khmer or English, following the
script the person writes in.

**Self-harm.** The instructions to Claude cover it. On top, in code: when the
person's words are about suicide, the answer carries the help numbers, also if
Claude fails, the daily limit is reached or the key is gone.

| Number | Who | Checked against |
| --- | --- | --- |
| 1280 | Child Helpline Cambodia, free, 24 h, up to age 25 | childhelplinecambodia.org |
| 016 222 597, 095 777 004 | TPO Cambodia, daily 8–12 and 13–16 | tpocambodia.org |
| 119 | Ambulance | a directory only; call before opening |

## Money

- 50 messages per person per day, counted in the database. Starting the chat
  anew is limited too, because deleting a chat deletes its count.
- The monthly ceiling is set in the Claude Console: prepaid credit, auto-reload
  off, a spend limit. Not in the app.

## Technical calls

- No migration. The AI is a normal account with a fixed id, made by the server
  the first time someone starts a chat, and only when a key is set.
- On only when `ANTHROPIC_API_KEY` is set. Optional: `COMPANION_MODEL`,
  `COMPANION_DAILY_MESSAGES`.
- `GET /api/conversations` also says whether the AI is on, so the app needs no
  extra request at start.
- The chat existing means the person has confirmed 18+. `POST /api/conversations`
  refuses the AI's id so this step can't be skipped.
- Message text is never written to the logs.
- Order when switching on: deploy this first, then add the key. The old app
  version would list the AI account as a person.

## Before opening it to people

Real answers can only be checked with a key: Khmer quality, tone, the limits and
the self-harm case. That is tried on this computer first and shown to the owner.
