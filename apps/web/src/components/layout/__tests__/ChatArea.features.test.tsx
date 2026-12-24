import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What Realtime says about reactions: the message, or nothing when one was taken back. */
const realtime = vi.hoisted(() => ({ reaction: (() => undefined) as (messageId?: string) => void }));

vi.mock("@/lib/chat/realtime", () => ({
  subscribeToReactions: (onReaction: (messageId?: string) => void) => {
    realtime.reaction = onReaction;
    return { unsubscribe: vi.fn() };
  },
}));

import { ChatArea, type Message } from "../ChatArea";

const baseProps = {
  conversationId: "c1",
  conversationName: "Team",
  isGroup: true,
  onSendMessage: vi.fn(),
  onEditMessage: vi.fn(),
  onDeleteMessage: vi.fn(),
  onTypingChange: vi.fn(),
  currentUserId: "me",
  currentUsername: "hong",
  mentionCandidates: [
    { id: "me", username: "hong", displayName: "Hong" },
    { id: "u1", username: "dara", displayName: "Dara" },
  ],
  senderProfiles: { u1: { displayName: "Dara", avatarUrl: null } },
};

const message = (overrides: Partial<Message>): Message => ({
  id: "m1",
  sender: "other",
  senderId: "u1",
  text: "hello",
  time: "1:00 PM",
  createdAt: "2026-12-19T13:00:00Z",
  ...overrides,
});

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ success: true, data: {} }), { status: 200 })),
    ),
  );
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ChatArea: pins, forward, mentions, seen by", () => {
  it("shows the pinned bar and unpins", () => {
    const onPinMessage = vi.fn();

    render(
      <ChatArea
        {...baseProps}
        onPinMessage={onPinMessage}
        messages={[
          message({ id: "m1", text: "old pin", pinnedAt: "2026-12-19T10:00:00Z" }),
          message({ id: "m2", text: "new pin", pinnedAt: "2026-12-19T11:00:00Z" }),
        ]}
      />,
    );

    const bar = screen.getByRole("button", { name: "Go to pinned message" });
    expect(within(bar).getByText("new pin")).toBeTruthy();
    expect(within(bar).getByText(/1 \/ 2/)).toBeTruthy();

    // Clicking moves to the next pin.
    fireEvent.click(bar);
    expect(within(bar).getByText("old pin")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Unpin message" }));
    expect(onPinMessage).toHaveBeenCalledWith("m1", false);
  });

  it("shows my messages while sending and lets me retry a failed one", () => {
    const onRetryMessage = vi.fn();

    render(
      <ChatArea
        {...baseProps}
        onRetryMessage={onRetryMessage}
        messages={[
          message({ id: "local-a", sender: "me", senderId: "me", text: "on its way", status: "sending" }),
          message({ id: "local-b", sender: "me", senderId: "me", text: "lost", status: "failed" }),
        ]}
      />,
    );

    expect(screen.getByText("on its way")).toBeTruthy();
    expect(screen.getByLabelText("Sending…")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Not sent · Tap to retry" }));
    expect(onRetryMessage).toHaveBeenCalledWith("local-b");
  });

  it("says when a message waits for the connection; a tap tries now", () => {
    const onRetryMessage = vi.fn();
    const waiting = message({ id: "local-a", sender: "me", senderId: "me", text: "no signal here", status: "waiting" });

    render(<ChatArea {...baseProps} onRetryMessage={onRetryMessage} messages={[waiting]} />);

    fireEvent.click(screen.getByRole("button", { name: "Waiting for connection" }));
    expect(onRetryMessage).toHaveBeenCalledWith("local-a");
  });

  it("lets me delete a message that wasn't sent, after asking", () => {
    const onDeleteMessage = vi.fn();
    const mine = (id: string, status: "sending" | "waiting" | "failed") => message({ id, sender: "me", senderId: "me", text: id, status });

    render(
      <ChatArea
        {...baseProps}
        onDeleteMessage={onDeleteMessage}
        messages={[mine("local-a", "sending"), mine("local-b", "waiting"), mine("local-c", "failed")]}
      />,
    );

    // Not the one that is on its way right now.
    const bins = screen.getAllByRole("button", { name: "Delete message" });
    expect(bins).toHaveLength(2);

    fireEvent.click(bins[1]);
    expect(screen.getByText("Delete this message?")).toBeTruthy();
    expect(onDeleteMessage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDeleteMessage).toHaveBeenCalledWith("local-c");
  });

  it("labels forwarded messages", () => {
    render(<ChatArea {...baseProps} messages={[message({ forwarded: true })]} />);
    expect(screen.getByText("Forwarded")).toBeTruthy();
  });

  it("highlights mentions of members only", () => {
    render(
      <ChatArea {...baseProps} messages={[message({ text: "hi @hong and @nobody" })]} />,
    );

    expect(screen.getByText("@hong").tagName).toBe("SPAN");
    expect(screen.getByText("@hong").className).toMatch(/font-semibold/);
    // Not a member: plain, unstyled text.
    expect(screen.getByText("@nobody").className).toBe("");
  });

  it("shows who has seen my latest message", () => {
    render(
      <ChatArea
        {...baseProps}
        messages={[message({ id: "mine", sender: "me", senderId: "me", text: "hey all" })]}
        seenBy={{ messageId: "mine", names: ["Dara"], total: 2 }}
      />,
    );

    expect(screen.getByText("Seen by Dara")).toBeTruthy();
  });

  it("says everyone when all members have seen it", () => {
    render(
      <ChatArea
        {...baseProps}
        messages={[message({ id: "mine", sender: "me", senderId: "me" })]}
        seenBy={{ messageId: "mine", names: ["Dara", "Sok"], total: 2 }}
      />,
    );

    expect(screen.getByText("Seen by everyone")).toBeTruthy();
  });

  it("plays voice messages inline", () => {
    render(
      <ChatArea
        {...baseProps}
        messages={[
          message({
            text: "",
            file: {
              name: "voice-message.webm",
              size: 4000,
              type: "audio/webm",
              url: "https://x/v.webm",
              voiceDurationMs: 3000,
            },
          }),
        ]}
      />,
    );

    expect(screen.getByRole("button", { name: "Play voice message" })).toBeTruthy();
  });

  it("opens the photo viewer through the page", () => {
    const onOpenImage = vi.fn();

    render(
      <ChatArea
        {...baseProps}
        onOpenImage={onOpenImage}
        messages={[message({ text: "", imageUrl: "https://x/a.png" })]}
      />,
    );

    fireEvent.click(screen.getByAltText("Shared image"));
    expect(onOpenImage).toHaveBeenCalledWith("m1");
  });
});

describe("ChatArea: message menu", () => {
  const openMenu = () =>
    fireEvent.click(screen.getAllByRole("button", { name: "Message options" })[0]);

  it("closes on a click outside, on Escape and on scroll", () => {
    const { container } = render(<ChatArea {...baseProps} messages={[message({})]} />);

    openMenu();
    expect(screen.getByRole("button", { name: /Reply/ })).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("button", { name: /Reply/ })).toBeNull();

    openMenu();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("button", { name: /Reply/ })).toBeNull();

    openMenu();
    fireEvent.scroll(container.querySelector("[data-message-list]")!);
    expect(screen.queryByRole("button", { name: /Reply/ })).toBeNull();
  });

  it("stays open when clicking inside it and opens below when there is no room above", () => {
    const rect = (top: number, bottom: number) =>
      ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    const spy = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Element) {
        return this.hasAttribute("data-message-list") ? rect(0, 800) : rect(60, 90);
      });

    render(<ChatArea {...baseProps} messages={[message({})]} />);
    openMenu();

    const reply = screen.getByRole("button", { name: /Reply/ });
    const menu = reply.parentElement!;
    expect(menu.className).toContain("top-9");

    fireEvent.pointerDown(reply);
    expect(screen.getByRole("button", { name: /Reply/ })).toBeTruthy();
    spy.mockRestore();
  });

  it("offers Save GIF on a GIF someone sent, not on photos or my own", () => {
    const onSaveGifFromMessage = vi.fn();
    const gif = message({ text: "", imageUrl: "https://x.supabase.co/storage/v1/object/sign/message-images/u1/c1/a-gif.gif?token=t" });

    const { rerender } = render(
      <ChatArea {...baseProps} onSaveGifFromMessage={onSaveGifFromMessage} messages={[gif]} />,
    );
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: /Save GIF/ }));
    expect(onSaveGifFromMessage).toHaveBeenCalledWith(expect.objectContaining({ id: "m1" }));

    rerender(
      <ChatArea
        {...baseProps}
        onSaveGifFromMessage={onSaveGifFromMessage}
        messages={[message({ text: "", imageUrl: "https://x.supabase.co/storage/v1/object/sign/message-images/u1/c1/a.jpg?token=t" })]}
      />,
    );
    openMenu();
    expect(screen.queryByRole("button", { name: /Save GIF/ })).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });

    rerender(
      <ChatArea
        {...baseProps}
        onSaveGifFromMessage={onSaveGifFromMessage}
        messages={[{ ...gif, sender: "me", senderId: "me" }]}
      />,
    );
    openMenu();
    expect(screen.queryByRole("button", { name: /Save GIF/ })).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });

    // A GIF from Tenor search can be kept too.
    rerender(
      <ChatArea
        {...baseProps}
        onSaveGifFromMessage={onSaveGifFromMessage}
        messages={[message({ id: "m2", text: "", gifUrl: "https://media.tenor.com/abc/cat.gif" })]}
      />,
    );
    openMenu();
    fireEvent.click(screen.getByRole("button", { name: /Save GIF/ }));
    expect(onSaveGifFromMessage).toHaveBeenLastCalledWith(expect.objectContaining({ id: "m2" }));
  });
});

describe("ChatArea: reactions", () => {
  const CHAT = "GET /api/conversations/c1/reactions";
  const ofMessage = (method: string, id = "m1") => `${method} /api/conversations/c1/messages/${id}/reactions`;

  const requests = () =>
    vi.mocked(fetch).mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${String(url)}`);
  const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 });
  const answer = (replies: Record<string, () => Response | Promise<Response>>) =>
    vi.mocked(fetch).mockImplementation(async (url, init) =>
      (replies[`${init?.method ?? "GET"} ${String(url)}`] ?? (() => json({})))(),
    );
  const never = () => new Promise<Response>(() => undefined);

  const react = (emoji: string) => {
    fireEvent.click(screen.getAllByRole("button", { name: "Message options" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "React" }));
    fireEvent.click(screen.getByRole("button", { name: `React ${emoji}` }));
  };
  const reaction = (emoji: string) => screen.queryByRole("button", { name: `Reaction ${emoji}` });

  it("loads them once when the chat opens, not with every new message", async () => {
    const { rerender } = render(<ChatArea {...baseProps} messages={[message({})]} />);
    await waitFor(() => expect(requests()).toContain(CHAT));

    rerender(<ChatArea {...baseProps} messages={[message({}), message({ id: "m2", text: "new" })]} />);
    await act(async () => undefined);
    expect(requests().filter((request) => request === CHAT)).toHaveLength(1);
  });

  it("loads them again after a pause: some may have been missed", async () => {
    const { rerender } = render(<ChatArea {...baseProps} pauses={0} messages={[message({})]} />);
    rerender(<ChatArea {...baseProps} pauses={1} messages={[message({})]} />);
    await waitFor(() => expect(requests().filter((request) => request === CHAT)).toHaveLength(2));
  });

  it("shows my reaction at once, before the server has answered", () => {
    answer({ [ofMessage("POST")]: never });
    render(<ChatArea {...baseProps} messages={[message({})]} />);

    react("❤️");
    expect(reaction("❤️")?.textContent).toBe("❤️1");
  });

  it("takes my reaction back when it can't be saved", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const onError = vi.fn();
    const offline = () => Promise.reject(new TypeError("Failed to fetch"));
    answer({ [ofMessage("POST")]: offline, [ofMessage("GET")]: offline });
    render(<ChatArea {...baseProps} onError={onError} messages={[message({})]} />);

    react("❤️");
    await waitFor(() => expect(reaction("❤️")).toBeNull());
    expect(onError).toHaveBeenCalledWith("Could not send the reaction");
    error.mockRestore();
  });

  it("sends quick taps in order", async () => {
    let saved: (response: Response) => void = () => undefined;
    answer({ [ofMessage("POST")]: () => new Promise<Response>((resolve) => (saved = resolve)) });
    render(<ChatArea {...baseProps} messages={[message({})]} />);

    react("❤️");
    await waitFor(() => expect(requests()).toContain(ofMessage("POST")));
    fireEvent.click(reaction("❤️")!);
    expect(reaction("❤️")).toBeNull();
    expect(requests()).not.toContain(ofMessage("DELETE"));

    await act(async () => saved(json({})));
    await waitFor(() => expect(requests()).toContain(ofMessage("DELETE")));
  });

  it("asks only about the message somebody reacted to", async () => {
    answer({ [ofMessage("GET", "m2")]: () => json([{ emoji: "🔥", count: 1, reacted: false }]) });
    render(<ChatArea {...baseProps} messages={[message({}), message({ id: "m2", text: "second" })]} />);
    await waitFor(() => expect(requests()).toContain(CHAT));
    vi.mocked(fetch).mockClear();

    act(() => realtime.reaction("in-another-chat"));
    act(() => realtime.reaction("m2"));
    await waitFor(() => expect(reaction("🔥")).toBeTruthy());
    expect(requests()).toEqual([ofMessage("GET", "m2")]);

    // Taken back: Realtime doesn't say by whom or where.
    act(() => realtime.reaction(undefined));
    await waitFor(() => expect(reaction("🔥")).toBeNull());
    expect(requests()).toEqual([ofMessage("GET", "m2"), CHAT]);
  });
});

describe("ChatArea: chat themes", () => {
  it("dresses only this chat in its theme", () => {
    const { container } = render(
      <ChatArea {...baseProps} messages={[message({})]} theme={{ id: "ocean", accent: null, backgroundUrl: null }} />,
    );

    const section = container.querySelector("section")!;
    expect(section.getAttribute("data-chat-theme")).toBe("ocean");
    expect(section.style.getPropertyValue("--ct-accent")).toBe("#0369a1");
  });

  it("keeps the normal look without a theme", () => {
    const { container } = render(<ChatArea {...baseProps} messages={[message({})]} />);

    expect(container.querySelector("section")!.hasAttribute("data-chat-theme")).toBe(false);
  });

  it("shows a theme change as a quiet line with who did it", () => {
    render(
      <ChatArea
        {...baseProps}
        messages={[
          message({ id: "e1", text: "", summary: "changed the theme", event: { type: "theme", theme: "ocean" } }),
          message({ id: "e2", sender: "me", senderId: "me", text: "", event: { type: "theme", theme: null } }),
        ]}
      />,
    );

    expect(screen.getByText("Dara changed the theme")).toBeTruthy();
    expect(screen.getByText("You reset the theme")).toBeTruthy();
    // No bubble menu (reply, react…) on an event line.
    expect(screen.queryByRole("button", { name: /reply/i })).toBeNull();
  });
});

describe("ChatArea: translate a message", () => {
  const openMenu = () => fireEvent.click(screen.getAllByRole("button", { name: "Message options" })[0]);
  const translateInto = (language: string) => {
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    fireEvent.click(screen.getByRole("button", { name: language }));
  };
  const translateCalls = () => vi.mocked(fetch).mock.calls.filter(([input]) => String(input).endsWith("/translate"));
  const answer = (status: number, body: unknown) =>
    vi.mocked(fetch).mockImplementation((input) =>
      Promise.resolve(
        String(input).endsWith("/translate")
          ? new Response(JSON.stringify(body), { status })
          : new Response(JSON.stringify({ success: true, data: {} }), { status: 200 }),
      ),
    );

  beforeEach(() => {
    window.localStorage.clear();
  });

  it("isn't offered when translation is off (no Claude key)", () => {
    render(<ChatArea {...baseProps} messages={[message({ text: "សួស្តី" })]} />);

    openMenu();
    expect(screen.queryByRole("button", { name: "Translate" })).toBeNull();
  });

  it("shows the translation under the message, and hides and shows it again without asking twice", async () => {
    answer(200, { success: true, data: { text: "Hello", to: "en" } });
    render(<ChatArea {...baseProps} canTranslate messages={[message({ text: "សួស្តី" })]} />);

    openMenu();
    translateInto("English");

    expect(await screen.findByText("Hello")).toBeTruthy();
    expect(screen.getByText("Translation")).toBeTruthy();
    expect(screen.getByText(/· English/)).toBeTruthy();
    expect(screen.getByText("សួស្តី")).toBeTruthy();
    expect(translateCalls()[0]).toEqual([
      "/api/conversations/c1/messages/m1/translate",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ to: "en" }) }),
    ]);

    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Hide translation" }));
    expect(screen.queryByText("Hello")).toBeNull();

    openMenu();
    translateInto("English");
    expect(screen.getByText("Hello")).toBeTruthy();

    expect(translateCalls()).toHaveLength(1);
  });

  it("offers every language, the one I used last first, and translates into the one I pick", async () => {
    window.localStorage.setItem("chat:translate-to", "fr");
    answer(200, { success: true, data: { text: "Hasta mañana", to: "es" } });
    render(<ChatArea {...baseProps} canTranslate messages={[message({ text: "See you tomorrow" })]} />);

    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));

    const list = screen.getByRole("button", { name: "Translate into" }).parentElement!;
    expect(within(list).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Translate into",
      "Français",
      "ខ្មែរ",
      "English",
      "Español",
      "Português (Brasil)",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Español" }));

    expect(await screen.findByText("Hasta mañana")).toBeTruthy();
    expect(screen.getByText(/· Español/)).toBeTruthy();
    expect(translateCalls()[0][1]).toEqual(expect.objectContaining({ body: JSON.stringify({ to: "es" }) }));
    expect(window.localStorage.getItem("chat:translate-to")).toBe("es");
  });

  it("asks again for another language", async () => {
    answer(200, { success: true, data: { text: "Hello", to: "en" } });
    render(<ChatArea {...baseProps} canTranslate messages={[message({ text: "សួស្តី" })]} />);

    openMenu();
    translateInto("English");
    expect(await screen.findByText("Hello")).toBeTruthy();

    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Hide translation" }));
    answer(200, { success: true, data: { text: "Bonjour", to: "fr" } });
    openMenu();
    translateInto("Français");

    expect(await screen.findByText("Bonjour")).toBeTruthy();
    expect(screen.queryByText("Hello")).toBeNull();
    expect(translateCalls()).toHaveLength(2);
  });

  it("goes back to the message options from the language list", () => {
    render(<ChatArea {...baseProps} canTranslate messages={[message({ text: "សួស្តី" })]} />);

    openMenu();
    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Translate into" }));
    expect(screen.getByRole("button", { name: "Reply" })).toBeTruthy();
  });

  it("says why when it can't translate, and tries again on the next tap", async () => {
    answer(429, { success: false, message: "Too many requests." });
    render(<ChatArea {...baseProps} canTranslate messages={[message({ text: "See you" })]} />);

    openMenu();
    translateInto("ខ្មែរ");
    expect((await screen.findByRole("alert")).textContent).toBe("You translated too many messages. Please try again later.");

    answer(200, { success: true, data: { text: "ជួបគ្នា", to: "km" } });
    openMenu();
    translateInto("ខ្មែរ");
    expect(await screen.findByText("ជួបគ្នា")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops a translation once the message is edited", async () => {
    answer(200, { success: true, data: { text: "Hello", to: "en" } });
    const { rerender } = render(<ChatArea {...baseProps} canTranslate messages={[message({ text: "សួស្តី" })]} />);

    openMenu();
    translateInto("English");
    expect(await screen.findByText("Hello")).toBeTruthy();

    rerender(<ChatArea {...baseProps} canTranslate messages={[message({ text: "លាហើយ" })]} />);
    expect(screen.queryByText("Hello")).toBeNull();
  });
});

describe("ChatArea: auto-translate", () => {
  const ID1 = "11111111-1111-4111-8111-111111111111";
  const ID2 = "22222222-2222-4222-8222-222222222222";
  const toFrench = { from: null, to: "fr" as const };
  const batchCalls = () => vi.mocked(fetch).mock.calls.filter(([input]) => String(input).endsWith("/translations"));
  const translate = (texts: Record<string, string>) =>
    vi.mocked(fetch).mockImplementation((input, init) => {
      if (String(input).endsWith("/translations")) {
        const ids = JSON.parse(String(init?.body)).messageIds as string[];
        const translations = ids.filter((id) => texts[id]).map((id) => ({ messageId: id, text: texts[id] }));
        return Promise.resolve(new Response(JSON.stringify({ success: true, data: { translations, limited: false } }), { status: 200 }));
      }

      return Promise.resolve(new Response(JSON.stringify({ success: true, data: {} }), { status: 200 }));
    });

  it("shows the others' messages in my language, with the original a tap away", async () => {
    translate({ [ID1]: "Bonjour à tous" });
    render(<ChatArea {...baseProps} canTranslate autoTranslate={toFrench} messages={[message({ id: ID1, text: "Hola a todos" })]} />);

    expect(await screen.findByText("Bonjour à tous")).toBeTruthy();
    expect(screen.queryByText("Hola a todos")).toBeNull();
    expect(screen.getByText(/Translated/)).toBeTruthy();
    expect(batchCalls()[0]).toEqual([
      "/api/conversations/c1/translations",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ messageIds: [ID1], to: "fr", from: null }) }),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "See original" }));
    expect(screen.getByText("Hola a todos")).toBeTruthy();
    expect(screen.queryByText("Bonjour à tous")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "See translation" }));
    expect(screen.getByText("Bonjour à tous")).toBeTruthy();
  });

  it("says it is translating until the translation comes", async () => {
    let release: () => void = () => undefined;
    vi.mocked(fetch).mockImplementation(
      (input) =>
        new Promise((done) => {
          const respond = () =>
            done(
              new Response(
                JSON.stringify(
                  String(input).endsWith("/translations")
                    ? { success: true, data: { translations: [{ messageId: ID1, text: "Bonjour" }], limited: false } }
                    : { success: true, data: {} },
                ),
                { status: 200 },
              ),
            );
          if (String(input).endsWith("/translations")) release = respond;
          else respond();
        }),
    );
    render(<ChatArea {...baseProps} canTranslate autoTranslate={toFrench} messages={[message({ id: ID1, text: "Hola" })]} />);

    expect(await screen.findByText("Translating…")).toBeTruthy();
    expect(screen.getByText("Hola")).toBeTruthy();

    await act(async () => release());
    expect(await screen.findByText("Bonjour")).toBeTruthy();
    expect(screen.queryByText("Translating…")).toBeNull();
  });

  it("leaves my own messages, and ones already in my language, as they are", async () => {
    translate({ [ID2]: "Salut" });
    render(
      <ChatArea
        {...baseProps}
        canTranslate
        autoTranslate={toFrench}
        messages={[message({ id: ID1, sender: "me", senderId: "me", text: "Hola" }), message({ id: ID2, text: "Salut" })]}
      />,
    );

    await waitFor(() => expect(batchCalls()).toHaveLength(1));
    expect(JSON.parse(String(batchCalls()[0][1]?.body)).messageIds).toEqual([ID2]);
    await waitFor(() => expect(screen.queryByText("Translating…")).toBeNull());
    expect(screen.getByText("Hola")).toBeTruthy();
    expect(screen.getByText("Salut")).toBeTruthy();
    expect(screen.queryByText(/Translated/)).toBeNull();
  });

  it("does nothing while auto-translate is off", async () => {
    render(<ChatArea {...baseProps} canTranslate messages={[message({ id: ID1, text: "Hola" })]} />);

    await act(async () => {});
    expect(batchCalls()).toHaveLength(0);
    expect(screen.getByText("Hola")).toBeTruthy();
  });
});

describe("ChatArea: scheduled messages", () => {
  const scheduledCalls = () => vi.mocked(fetch).mock.calls.filter(([input]) => String(input).includes("/scheduled"));

  it("isn't offered where scheduling is off (the AI chat)", async () => {
    render(<ChatArea {...baseProps} messages={[]} />);

    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Later" } });

    expect(screen.queryByRole("button", { name: "Schedule message" })).toBeNull();
    await act(async () => {});
    expect(scheduledCalls()).toHaveLength(0);
  });

  it("lists my waiting messages above the box, and schedules from the box", async () => {
    vi.mocked(fetch).mockImplementation((input) =>
      Promise.resolve(
        new Response(
          JSON.stringify(
            String(input) === "/api/conversations/c1/scheduled"
              ? {
                  success: true,
                  data: [{ id: "s1", text: "Good morning!", sendAt: "2027-01-02T02:00:00.000Z", createdAt: "2026-12-22T10:00:00.000Z" }],
                }
              : { success: true, data: {} },
          ),
          { status: 200 },
        ),
      ),
    );

    render(<ChatArea {...baseProps} canSchedule messages={[]} />);

    expect(await screen.findByRole("button", { name: /1 scheduled message/ })).toBeTruthy();

    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Later" } });
    expect(screen.getByRole("button", { name: "Schedule message" })).toBeTruthy();
  });
});

describe("ChatArea: drafts", () => {
  it("still has what I was typing when I come back to the chat", () => {
    window.localStorage.clear();
    const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;

    const first = render(<ChatArea {...baseProps} messages={[]} />);
    fireEvent.change(box(), { target: { value: "half a sent" } });
    first.unmount();

    const other = render(<ChatArea {...baseProps} conversationId="c2" messages={[]} />);
    expect(box().value).toBe("");
    other.unmount();

    render(<ChatArea {...baseProps} messages={[]} />);
    expect(box().value).toBe("half a sent");
    window.localStorage.clear();
  });
});
