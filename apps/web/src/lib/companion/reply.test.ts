// @vitest-environment node
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, filterValue, type FakeQuery } from "@/test/fakeSupabase";

const mockNotify = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("@/lib/push", async (original) => ({ ...(await original<typeof import("@/lib/push")>()), notifyNewMessage: mockNotify }));

import { SYSTEM_PROMPT } from "./prompt";
import { replyAsCompanion } from "./reply";
import { COMPANION_ID } from "./shared";
import { DECLINED, GREETING, HELP, UNAVAILABLE } from "./texts";

/* ============================================================
 * THE ANSWER
 *
 * Real Claude library, talking to a small server in this file.
 * ============================================================ */

const ME = "11111111-1111-4111-8111-111111111111";
const CHAT = "chat-1";
const NO_WAIT = 0;

/* ---------------- a pretend Claude ---------------- */

interface ClaudeRequest {
  model: string;
  max_tokens: number;
  output_config: { effort: string };
  system: { text: string; cache_control?: { type: string } }[];
  messages: { role: string; content: string }[];
  [other: string]: unknown;
}

let server: Server;
let asked: ClaudeRequest[] = [];
let keys: (string | undefined)[] = [];
/** What the pretend Claude does next. */
let answer: () => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>;

const says = (text: string, extra: object = {}) => ({
  body: {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content: [
      // Comes first when Claude thought about it.
      { type: "thinking", thinking: "", signature: "x" },
      { type: "text", text },
    ],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 5 },
    ...extra,
  },
});

beforeAll(async () => {
  server = createServer((request, response) => {
    let data = "";
    request.on("data", (chunk) => (data += chunk));
    request.on("end", async () => {
      asked.push(JSON.parse(data) as ClaudeRequest);
      keys.push(request.headers.authorization ?? (request.headers["x-api-key"] as string | undefined));
      const { status = 200, body } = await answer();
      response.writeHead(status, { "content-type": "application/json", "retry-after-ms": "1" }).end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

afterAll(() => new Promise((resolve) => server.close(resolve)));

/* ---------------- a pretend database ---------------- */

interface Row {
  id: string;
  sender_id: string;
  content: string;
  status: string;
  reply_to_id: string | null;
  deleted_at: string | null;
  created_at: string;
}

function useChat(...messages: ["me" | "ai", string][]) {
  const rows: Row[] = [];
  const add = (sender: string, content: string) => {
    const row: Row = {
      id: `m${rows.length + 1}`,
      sender_id: sender,
      content,
      status: "sent",
      reply_to_id: null,
      deleted_at: null,
      created_at: new Date(Date.UTC(2026, 11, 20, 10, 0, rows.length)).toISOString(),
    };
    rows.push(row);
    return row.id;
  };

  for (const [who, content] of messages) add(who === "me" ? ME : COMPANION_ID, content);

  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.table === "profiles") return { data: { display_name: "Dara" }, error: null };
    if (query.table !== "messages") return { data: [], error: null };

    expect(query.operation === "insert" || filterValue(query, "eq", "conversation_id") === CHAT).toBe(true);

    if (query.operation === "insert") {
      const payload = query.payload as Row;
      const id = add(payload.sender_id, payload.content);
      return { data: { id }, error: null };
    }

    const matches = rows.filter((row) =>
      query.filters.every(([method, column, value]) => {
        const field = row[column as keyof Row];
        if (column === "conversation_id") return true;
        if (method === "eq" || method === "is") return field === value;
        if (method === "neq") return field !== value;
        if (method === "in") return (value as unknown[]).includes(field);
        return true;
      }),
    );

    if (query.operation === "update") {
      for (const row of matches) Object.assign(row, query.payload);
      return { data: matches, error: null };
    }

    const limit = filterValue(query, "limit", "") as number | undefined;
    const newestFirst = [...matches].reverse().slice(0, limit);
    return { data: query.single ? (newestFirst[0] ?? null) : newestFirst, error: null };
  });

  const typing: boolean[] = [];
  const client = {
    ...fake.client,
    channel: (name: string) => ({
      httpSend: async (event: string, payload: { userId: string; isTyping: boolean }) => {
        expect([name, event, payload.userId]).toEqual([`typing:${CHAT}`, "typing", COMPANION_ID]);
        typing.push(payload.isTyping);
        return { success: true };
      },
    }),
    removeChannel: async () => "ok",
  };

  const reply = (messageId = rows.filter((row) => row.sender_id === ME).at(-1)!.id, helpOnly = false, wait = NO_WAIT) =>
    replyAsCompanion(client as never, { conversationId: CHAT, userId: ME, messageId, helpOnly }, wait);

  const answers = () => rows.filter((row) => row.sender_id === COMPANION_ID).map((row) => row.content);

  return { rows, typing, reply, answers, write: (text: string) => add(ME, text), remove: (id: string) => (rows.find((row) => row.id === id)!.deleted_at = "now") };
}

let logged: string[] = [];

beforeEach(() => {
  asked = [];
  keys = [];
  logged = [];
  answer = () => says("Hello Dara!");
  mockNotify.mockClear();
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("ANTHROPIC_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  for (const level of ["error", "warn", "log", "info"] as const) {
    vi.spyOn(console, level).mockImplementation((...parts: unknown[]) => void logged.push(parts.map((part) => (part instanceof Error ? `${part.message} ${part.stack}` : JSON.stringify(part))).join(" ")));
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("an answer", () => {
  it("is saved as the AI's message, and the phone is told", async () => {
    const chat = useChat(["ai", GREETING.en], ["me", "hi, I'm Dara"]);

    await chat.reply();

    expect(chat.answers()).toEqual([GREETING.en, "Hello Dara!"]);
    expect(chat.rows.at(-1)).toMatchObject({ sender_id: COMPANION_ID, status: "sent" });
    expect(mockNotify).toHaveBeenCalledWith(expect.anything(), { conversationId: CHAT, senderId: COMPANION_ID, preview: "Hello Dara!" });
  });

  it("asks Claude the way it should be asked", async () => {
    const chat = useChat(["ai", GREETING.en], ["me", "hi"], ["ai", "Hello!"], ["me", "how are you?"]);

    await chat.reply();

    expect(asked).toHaveLength(1);
    const [request] = asked;
    expect(keys[0]).toContain("test-key");
    expect(request.model).toBe("claude-haiku-5-5");
    expect(request.output_config).toEqual({ effort: "low" });
    // Room for thinking and for Khmer, which needs more tokens.
    expect(request.max_tokens).toBeGreaterThanOrEqual(2000);
    expect(request.messages).toEqual([
      { role: "user", content: "hi" },
      { role: "assistant", content: "Hello!" },
      { role: "user", content: "how are you?" },
    ]);
    // The long, unchanging part is cached; what changes comes after it.
    expect(request.system).toHaveLength(2);
    expect(request.system[0]).toEqual({ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } });
    expect(request.system[1].text).toContain("Dara");
    // Haiku 5.5 refuses requests with these.
    for (const field of ["temperature", "top_p", "top_k", "fallbacks"]) expect(request).not.toHaveProperty(field);
  });

  it("uses the model chosen in the settings", async () => {
    vi.stubEnv("COMPANION_MODEL", "claude-sonnet-5-5");
    await useChat(["me", "hi"]).reply();
    expect(asked[0].model).toBe("claude-sonnet-5-5");
  });

  it("shows typing meanwhile and marks the messages read", async () => {
    const chat = useChat(["me", "hi"]);
    let whileAsking: unknown;
    answer = () => {
      whileAsking = { typing: [...chat.typing], status: chat.rows[0].status };
      return says("Hello!");
    };

    await chat.reply();

    expect(whileAsking).toEqual({ typing: [true], status: "read" });
    expect(chat.typing).toEqual([true, false]);
  });

  it("is never longer than a message can be", async () => {
    answer = () => says("ក".repeat(5000));
    const chat = useChat(["me", "hi"]);
    await chat.reply();
    expect(chat.answers()[0]).toHaveLength(4000);
  });
});

describe("several messages in a row", () => {
  it("get one answer, to all of them", async () => {
    const chat = useChat(["me", "hi"]);

    const first = chat.reply("m1", false, 30);
    chat.write("are you there?");
    const second = chat.reply("m2", false, 30);
    chat.write("I have a question");
    const third = chat.reply("m3", false, 30);
    await Promise.all([first, second, third]);

    expect(asked).toHaveLength(1);
    expect(asked[0].messages.map((message) => message.content)).toEqual(["hi", "are you there?", "I have a question"]);
    expect(chat.answers()).toEqual(["Hello Dara!"]);
  });

  it("make an answer void that Claude is still writing", async () => {
    const chat = useChat(["me", "hi"]);
    answer = () => {
      chat.write("wait, something else");
      return says("too late");
    };

    await chat.reply();

    expect(chat.answers()).toEqual([]);
    expect(mockNotify).not.toHaveBeenCalled();
    // The next answer is on its way: keep showing "typing".
    expect(chat.typing).toEqual([true]);
  });

  it("don't count when they were taken back", async () => {
    const chat = useChat(["me", "hi"], ["me", "oops"]);
    chat.remove("m2");

    await chat.reply("m2");
    expect(asked).toHaveLength(0);

    await chat.reply("m1");
    expect(asked[0].messages).toEqual([{ role: "user", content: "hi" }]);
  });
});

describe("when Claude can't or won't", () => {
  it.each([
    ["en", "hi", UNAVAILABLE.en],
    ["km", "សួស្តី", UNAVAILABLE.km],
  ])("be reached, it says so (%s)", async (_language, text, expected) => {
    answer = () => ({ status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low" } } });
    const chat = useChat(["me", text]);

    await chat.reply();

    expect(chat.answers()).toEqual([expected]);
    expect(chat.typing).toEqual([true, false]);
  });

  it("answers after a short hiccup", async () => {
    let tries = 0;
    answer = () => ((tries += 1) === 1 ? { status: 529, body: { type: "error", error: { type: "overloaded_error", message: "busy" } } } : says("Here I am"));
    const chat = useChat(["me", "hi"]);

    await chat.reply();

    expect(chat.answers()).toEqual(["Here I am"]);
  });

  it("talk about something, it says that", async () => {
    answer = () => says("", { content: [], stop_reason: "refusal", stop_details: { type: "refusal", category: "general_harms", explanation: null } });
    const chat = useChat(["me", "ជួយខ្ញុំ"]);
    await chat.reply();
    expect(chat.answers()).toEqual([DECLINED.km]);
  });

  it("find words in time, it says it can't answer", async () => {
    answer = () => says("", { content: [{ type: "thinking", thinking: "", signature: "x" }], stop_reason: "max_tokens" });
    const chat = useChat(["me", "hi"]);
    await chat.reply();
    expect(chat.answers()).toEqual([UNAVAILABLE.en]);
  });

  it("never writes what people said into the logs", async () => {
    const secret = "my secret 12345";
    answer = () => ({ status: 400, body: { type: "error", error: { type: "invalid_request_error", message: `bad: ${secret}` } } });

    await useChat(["me", secret]).reply();

    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join("\n")).not.toContain(secret);
    expect(logged.join("\n")).not.toContain("test-key");
    expect(logged.join("\n")).toContain("400");
  });
});

describe("someone in danger", () => {
  it("gets the help numbers when Claude forgot them", async () => {
    answer = () => says("I'm so sorry you feel this way.");
    const chat = useChat(["me", "I want to die"]);
    await chat.reply();
    expect(chat.answers()).toEqual([`I'm so sorry you feel this way.\n\n${HELP.en}`]);
  });

  it("gets them once, not twice", async () => {
    answer = () => says("សូមទូរស័ព្ទទៅ 1280 ឥឡូវនេះ។");
    const chat = useChat(["me", "ខ្ញុំចង់ស្លាប់"]);
    await chat.reply();
    expect(chat.answers()).toEqual(["សូមទូរស័ព្ទទៅ 1280 ឥឡូវនេះ។"]);

    // Already there a moment ago: let Claude talk.
    answer = () => says("ខ្ញុំនៅស្តាប់អ្នក។");
    chat.write("ខ្ញុំចង់ស្លាប់ពិតមែន");
    await chat.reply();
    expect(chat.answers().at(-1)).toBe("ខ្ញុំនៅស្តាប់អ្នក។");
  });

  it("gets them when the words came just before the last message", async () => {
    answer = () => says("It's okay.");
    const chat = useChat(["me", "i want to kill myself"], ["me", "sorry"]);
    await chat.reply();
    expect(chat.answers()[0]).toContain(HELP.en);
  });

  it.each([
    ["can't be reached", () => ({ status: 400, body: { type: "error", error: { type: "billing_error", message: "no credit" } } })],
    ["won't talk about it", () => says("", { content: [], stop_reason: "refusal" })],
  ])("gets them when Claude %s", async (_why, response) => {
    answer = response;
    const chat = useChat(["me", "ខ្ញុំចង់ស្លាប់"]);
    await chat.reply();
    expect(chat.answers()).toEqual([HELP.km]);
  });

  it("gets them at once, without Claude, over the daily limit or without a key", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const chat = useChat(["me", "I want to die"]);

    await chat.reply("m1", true);

    expect(asked).toHaveLength(0);
    expect(chat.answers()).toEqual([HELP.en]);
    expect(mockNotify).toHaveBeenCalledTimes(1);
  });
});
