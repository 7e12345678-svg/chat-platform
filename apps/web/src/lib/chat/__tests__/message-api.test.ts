import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetCache } from "@/lib/cache";

import { describeMessage, toApiMessages, type MessageRow } from "../message-api";
import { createFakeSupabase } from "@/test/fakeSupabase";

const ME = "11111111-1111-4111-8111-111111111111";
const DARA = "22222222-2222-4222-8222-222222222222";

function row(overrides: Partial<MessageRow>): MessageRow {
  return {
    id: "m1",
    conversation_id: "c1",
    sender_id: ME,
    content: "hello",
    image_url: null,
    status: "sent",
    created_at: "2026-12-21T10:00:00Z",
    deleted_at: null,
    reply_to_id: null,
    file_path: null,
    file_name: null,
    file_size: null,
    file_type: null,
    ...overrides,
  };
}

function setup(extraRows: MessageRow[] = []) {
  const fake = createFakeSupabase(() => ({ data: extraRows, error: null }));
  const createSignedUrls = vi.fn(async (paths: string[]) => ({
    data: paths.map((path) => ({ path, signedUrl: `https://signed/${path}?token=t` })),
    error: null,
  }));

  const client = {
    ...fake.client,
    storage: { from: () => ({ createSignedUrls }) },
  } as unknown as SupabaseClient;

  return { client, calls: fake.calls, createSignedUrls };
}

beforeEach(() => resetCache());

describe("toApiMessages", () => {
  it("maps sender, text and signs images", async () => {
    const { client } = setup();

    const [message] = await toApiMessages(
      client,
      [row({ sender_id: DARA, content: null, image_url: "u/c1/a.png" })],
      ME,
    );

    expect(message).toMatchObject({
      sender: "other",
      senderId: DARA,
      text: "",
      imageUrl: "https://signed/u/c1/a.png?token=t",
      file: null,
      deleted: false,
    });
  });

  it("signs files as downloads with their original name", async () => {
    const { client } = setup();

    const [message] = await toApiMessages(
      client,
      [
        row({
          file_path: `${ME}/c1/123e4567-e89b-12d3-a456-426614174000-report.pdf`,
          file_name: "report.pdf",
          file_size: 2048,
          file_type: "application/pdf",
        }),
      ],
      ME,
    );

    expect(message.file).toEqual({
      name: "report.pdf",
      size: 2048,
      type: "application/pdf",
      url: `https://signed/${ME}/c1/123e4567-e89b-12d3-a456-426614174000-report.pdf?token=t&download=report.pdf`,
      voiceDurationMs: null,
    });
  });

  it("signs all files of a page in one request, and keeps Khmer names", async () => {
    const { client, createSignedUrls } = setup();
    const file = (id: string, path: string, name: string) => row({ id, file_path: path, file_name: name });

    const messages = await toApiMessages(
      client,
      [file("m1", "u/c1/x-_.pdf", "របាយការណ៍ 1.pdf"), file("m2", "u/c1/y-a.zip", "a.zip")],
      ME,
    );

    expect(createSignedUrls).toHaveBeenCalledTimes(1);
    expect(messages.map((message) => new URL(message.file!.url!).searchParams.get("download"))).toEqual([
      "របាយការណ៍ 1.pdf",
      "a.zip",
    ]);
  });

  it("hides the content of deleted messages", async () => {
    const { client, createSignedUrls } = setup();

    const [message] = await toApiMessages(
      client,
      [row({ deleted_at: "2026-12-21T11:00:00Z", content: "secret", image_url: "x.png" })],
      ME,
    );

    expect(message).toMatchObject({ deleted: true, text: "", imageUrl: null });
    expect(createSignedUrls).not.toHaveBeenCalled();
  });

  it("adds reply previews, loading originals that are not in the list", async () => {
    const original = row({ id: "m0", sender_id: DARA, content: "original" });
    const { client, calls } = setup([original]);

    const [message] = await toApiMessages(
      client,
      [row({ id: "m2", reply_to_id: "m0" })],
      ME,
    );

    expect(calls[0].table).toBe("messages");
    expect(message.replyTo).toEqual({
      id: "m0",
      sender: "other",
      senderId: DARA,
      text: "original",
    });
  });

  it("ignores replies to messages of another conversation", async () => {
    const foreign = row({ id: "m0", conversation_id: "other-conversation" });
    const { client } = setup([foreign]);

    const [message] = await toApiMessages(client, [row({ reply_to_id: "m0" })], ME);

    expect(message.replyTo).toBeUndefined();
  });
});

describe("describeMessage", () => {
  it("describes text, photos, files and deleted messages", () => {
    expect(describeMessage(row({ content: "hi" }))).toBe("hi");
    expect(describeMessage(row({ content: null, image_url: "a.png" }))).toBe("📷 Photo");
    expect(describeMessage(row({ content: null, image_url: "me/chat/x-gif.gif" }))).toBe("GIF");
    expect(describeMessage(row({ content: null, file_name: "a.pdf" }))).toBe("📎 a.pdf");
    expect(describeMessage(row({ deleted_at: "x" }))).toBe("Deleted message");
  });
});
