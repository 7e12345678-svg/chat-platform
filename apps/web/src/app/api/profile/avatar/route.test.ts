// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase, type FakeQuery } from "@/test/fakeSupabase";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockAdminClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({
  requireUser: mockRequireUser,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: mockAdminClient,
}));

import { DELETE, POST } from "./route";

const ME = "11111111-1111-4111-8111-111111111111";
const PUBLIC_BASE = "https://x.supabase.co/storage/v1/object/public/avatars/";
const PNG_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0];

const upload = vi.fn();
const remove = vi.fn();

function setupDatabase(oldAvatarUrl: string | null) {
  const fake = createFakeSupabase((query: FakeQuery) => {
    if (query.operation === "update") {
      const payload = query.payload as { avatar_url: string | null };
      return {
        data: {
          id: ME,
          username: "me",
          display_name: "Me",
          avatar_url: payload.avatar_url,
          last_seen_at: null,
        },
        error: null,
      };
    }

    return { data: { avatar_url: oldAvatarUrl }, error: null };
  });

  mockAdminClient.mockReturnValue({
    ...fake.client,
    storage: {
      from: () => ({
        upload,
        remove,
        getPublicUrl: (path: string) => ({
          data: { publicUrl: `${PUBLIC_BASE}${path}` },
        }),
      }),
    },
  });

  return fake;
}

function uploadRequest(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return new Request("http://localhost:3000/api/profile/avatar", {
    method: "POST",
    body: formData,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: ME, email: "me@example.com" });
  upload.mockResolvedValue({ data: {}, error: null });
  remove.mockResolvedValue({ data: [], error: null });
});

describe("POST /api/profile/avatar", () => {
  it("returns 401 when not signed in", async () => {
    mockRequireUser.mockResolvedValueOnce(null);
    setupDatabase(null);

    const response = await POST(
      uploadRequest(new File([new Uint8Array(PNG_BYTES)], "a.png", { type: "image/png" })),
    );

    expect(response.status).toBe(401);
  });

  it("rejects unsupported types", async () => {
    setupDatabase(null);

    const response = await POST(
      uploadRequest(new File(["<svg/>"], "a.svg", { type: "image/svg+xml" })),
    );

    expect(response.status).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });

  it("rejects a file disguised as an image", async () => {
    setupDatabase(null);

    const response = await POST(
      uploadRequest(new File(["<html>"], "a.png", { type: "image/png" })),
    );

    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe("The file is not a valid image");
    expect(upload).not.toHaveBeenCalled();
  });

  it("uploads into the user's folder, saves the URL and deletes the old file", async () => {
    setupDatabase(`${PUBLIC_BASE}${ME}/old.png`);

    const response = await POST(
      uploadRequest(new File([new Uint8Array(PNG_BYTES)], "a.png", { type: "image/png" })),
    );
    const result = await response.json();

    expect(response.status).toBe(200);

    const [path, , options] = upload.mock.calls[0];
    expect(path).toMatch(new RegExp(`^${ME}/[0-9a-f-]+\\.png$`));
    expect(options).toMatchObject({ contentType: "image/png" });
    expect(result.data.avatarUrl).toBe(`${PUBLIC_BASE}${path}`);
    expect(remove).toHaveBeenCalledWith([`${ME}/old.png`]);
  });

  it("never deletes a file outside the user's folder", async () => {
    setupDatabase(`${PUBLIC_BASE}someone-else/photo.png`);

    await POST(
      uploadRequest(new File([new Uint8Array(PNG_BYTES)], "a.png", { type: "image/png" })),
    );

    expect(remove).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/profile/avatar", () => {
  it("clears the avatar and deletes the file", async () => {
    setupDatabase(`${PUBLIC_BASE}${ME}/old.png`);

    const response = await DELETE();
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.data.avatarUrl).toBeNull();
    expect(remove).toHaveBeenCalledWith([`${ME}/old.png`]);
  });
});
