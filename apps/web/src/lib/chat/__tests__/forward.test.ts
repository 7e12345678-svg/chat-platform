import { describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/test/fakeSupabase";

import { prepareForward } from "../forward";

const ME = "11111111-1111-4111-8111-111111111111";

function setup(options: { message?: Record<string, unknown> | null; member?: boolean } = {}) {
  const fake = createFakeSupabase((query) => {
    if (query.table === "messages") {
      return { data: options.message === undefined ? null : options.message, error: null };
    }

    if (query.table === "conversation_members") {
      return {
        data: options.member === false ? null : { conversation_id: "src", role: "member" },
        error: null,
      };
    }

    return { data: null, error: null };
  });

  const copies: { bucket: string; from: string; to: string }[] = [];

  const client = {
    ...fake.client,
    storage: {
      from: (bucket: string) => ({
        copy: vi.fn(async (from: string, to: string) => {
          copies.push({ bucket, from, to });
          return { data: { path: to }, error: null };
        }),
      }),
    },
  };

  return { client: client as never, copies };
}

const baseMessage = {
  id: "m1",
  conversation_id: "src",
  sender_id: "dara",
  content: null,
  image_url: null,
  file_path: null,
  file_name: null,
  file_size: null,
  file_type: null,
  voice_duration_ms: null,
  deleted_at: null,
  created_at: "2026-12-19T00:00:00Z",
  status: "sent",
};

describe("prepareForward", () => {
  it("copies the text and marks it forwarded", async () => {
    const { client } = setup({ message: { ...baseMessage, content: "hello" } });

    const result = await prepareForward(client, "m1", ME, "target");

    expect(result).toMatchObject({
      ok: true,
      fields: { content: "hello", image_url: null, file_path: null, forwarded: true },
    });
  });

  it("copies a voice message file into my folder for the target chat", async () => {
    const { client, copies } = setup({
      message: {
        ...baseMessage,
        file_path: "dara/src/123e4567-e89b-12d3-a456-426614174000-voice-message.webm",
        file_name: "voice-message.webm",
        file_size: 4000,
        file_type: "audio/webm",
        voice_duration_ms: 3200,
      },
    });

    const result = await prepareForward(client, "m1", ME, "target");

    expect(copies).toHaveLength(1);
    expect(copies[0].bucket).toBe("message-files");
    expect(copies[0].to).toMatch(new RegExp(`^${ME}/target/[0-9a-f-]{36}-voice-message\\.webm$`));
    expect(result).toMatchObject({
      ok: true,
      fields: {
        file_path: copies[0].to,
        file_name: "voice-message.webm",
        voice_duration_ms: 3200,
      },
    });
  });

  it("refuses messages from chats I'm not in", async () => {
    const { client } = setup({ message: { ...baseMessage, content: "secret" }, member: false });

    expect(await prepareForward(client, "m1", ME, "target")).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it("refuses deleted messages", async () => {
    const { client } = setup({
      message: { ...baseMessage, content: "x", deleted_at: "2026-12-19T01:00:00Z" },
    });

    expect(await prepareForward(client, "m1", ME, "target")).toMatchObject({ ok: false, status: 404 });
  });
});
