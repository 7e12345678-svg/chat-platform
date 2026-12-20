import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiPost } from "@/lib/posts-shared";
import type { Profile } from "@/lib/profiles/profile";

// jsdom never loads blob: images, so don't wait for their size.
vi.mock("@/lib/posts-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/posts-client")>()),
  readMediaSize: async () => ({ width: 800, height: 600 }),
}));

import { CreatePostDialog } from "../CreatePostDialog";
import { FeedView } from "../FeedView";

const me: Profile = { id: "me", username: "hong", displayName: "Hong", avatarUrl: null } as Profile;
const dara: Profile = { id: "dara", username: "dara", displayName: "Dara", avatarUrl: null } as Profile;

const post = (overrides: Partial<ApiPost> = {}): ApiPost => ({
  id: "p1",
  author: dara,
  caption: "Sunset at the beach",
  visibility: "friends",
  media: [
    { kind: "image", url: "https://img.test/1.jpg", width: 1080, height: 1080 },
    { kind: "video", url: "https://img.test/2.mp4", width: null, height: null },
  ],
  likeCount: 2,
  commentCount: 0,
  likedByMe: false,
  createdAt: new Date().toISOString(),
  editedAt: null,
  isMine: false,
  ...overrides,
});

type Handler = (url: string, init?: RequestInit) => unknown;

function mockApi(handlers: Record<string, Handler>) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const key = Object.keys(handlers).find((prefix) => url.startsWith(prefix));
    const data = key ? handlers[key](url, init) : null;
    return new Response(JSON.stringify({ success: true, data }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.stubGlobal("confirm", () => true);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("FeedView", () => {
  it("shows the feed with photos, videos and counts", async () => {
    mockApi({ "/api/posts?": () => ({ posts: [post()], nextCursor: null }) });

    render(<FeedView me={me} onReport={vi.fn()} onToast={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Post by Dara" });
    expect(within(card).getByText("Sunset at the beach")).toBeTruthy();
    expect(within(card).getByAltText("Photo 1")).toBeTruthy();
    expect(within(card).getByText("1/2")).toBeTruthy();
    expect(within(card).getByText(/2 likes/)).toBeTruthy();

    // Next slide is the video.
    fireEvent.click(within(card).getByRole("button", { name: "Next" }));
    expect(card.querySelector("video")?.getAttribute("src")).toBe("https://img.test/2.mp4");
  });

  it("likes right away and keeps the server's count", async () => {
    const fetchMock = mockApi({
      "/api/posts?": () => ({ posts: [post()], nextCursor: null }),
      "/api/posts/p1/like": () => ({ liked: true, likeCount: 3 }),
    });

    render(<FeedView me={me} onReport={vi.fn()} onToast={vi.fn()} />);

    const like = await screen.findByRole("button", { name: /Like/ });
    fireEvent.click(like);

    await waitFor(() => expect(screen.getByText(/3 likes/)).toBeTruthy());
    expect(like.getAttribute("aria-pressed")).toBe("true");
    const [, init] = fetchMock.mock.calls.find(([url]) => url === "/api/posts/p1/like")!;
    expect(JSON.parse(String(init?.body))).toEqual({ liked: true });
  });

  it("opens comments and adds one", async () => {
    mockApi({
      "/api/posts?": () => ({ posts: [post()], nextCursor: null }),
      "/api/posts/p1/comments": (_url, init) =>
        init?.method === "POST"
          ? { id: "c1", author: me, content: "Wow", createdAt: new Date().toISOString(), canDelete: true }
          : [],
    });

    render(<FeedView me={me} onReport={vi.fn()} onToast={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: /Comment/ }));
    expect(await screen.findByText("No comments yet. Be the first!")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Write a comment…"), { target: { value: "Wow" } });
    fireEvent.click(screen.getByRole("button", { name: "Send comment" }));

    expect(await screen.findByText("Wow")).toBeTruthy();
    expect(screen.getByText("1 comment")).toBeTruthy();
  });

  it("reports someone else's post", async () => {
    mockApi({ "/api/posts?": () => ({ posts: [post()], nextCursor: null }) });
    const onReport = vi.fn();

    render(<FeedView me={me} onReport={onReport} onToast={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Post options" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Report post/ }));

    expect(onReport).toHaveBeenCalledWith(expect.objectContaining({ id: "p1" }));
  });

  it("opens a person's posts as a grid, and a tile opens the post", async () => {
    const fetchMock = mockApi({
      "/api/posts?userId=dara": () => ({ posts: [post()], nextCursor: null }),
      "/api/posts?": () => ({ posts: [post()], nextCursor: null }),
      "/api/posts/p1/comments": () => [],
    });

    render(<FeedView me={me} onReport={vi.fn()} onToast={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Dara" }));

    expect(await screen.findByRole("heading", { name: "Dara" })).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/posts?userId=dara")).toBe(true);

    fireEvent.click(await screen.findByRole("button", { name: "Open post" }));
    expect(await screen.findByRole("dialog", { name: "Post" })).toBeTruthy();
    expect(await screen.findByText("No comments yet. Be the first!")).toBeTruthy();
  });

  it("deletes my own post", async () => {
    mockApi({
      "/api/posts?": () => ({ posts: [post({ isMine: true, author: me })], nextCursor: null }),
      "/api/posts/p1": () => ({ deleted: true }),
    });
    const onToast = vi.fn();

    render(<FeedView me={me} onReport={vi.fn()} onToast={onToast} />);

    fireEvent.click(await screen.findByRole("button", { name: "Post options" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Delete post/ }));

    await waitFor(() => expect(screen.queryByRole("article")).toBeNull());
    expect(onToast).toHaveBeenCalledWith("Post deleted");
  });

  it("shows an empty state", async () => {
    mockApi({ "/api/posts?": () => ({ posts: [], nextCursor: null }) });

    render(<FeedView me={me} onReport={vi.fn()} onToast={vi.fn()} />);

    expect(await screen.findByText("No posts yet")).toBeTruthy();
  });
});

describe("CreatePostDialog", () => {
  it("shares a text post", async () => {
    const fetchMock = mockApi({ "/api/posts": () => post({ id: "new", isMine: true, author: me, media: [] }) });
    const onCreated = vi.fn();

    render(<CreatePostDialog open me={me} onClose={vi.fn()} onCreated={onCreated} />);

    fireEvent.change(screen.getByLabelText("Caption"), { target: { value: "Hello world" } });
    fireEvent.change(screen.getByLabelText("Who can see this"), { target: { value: "public" } });
    fireEvent.click(screen.getByRole("button", { name: "Share" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: "new" })));
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(init?.body))).toEqual({ caption: "Hello world", visibility: "public", media: [] });
  });

  it("refuses files that can't be posted", () => {
    render(<CreatePostDialog open me={me} onClose={vi.fn()} onCreated={vi.fn()} />);

    const file = new File(["x"], "notes.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Photos or videos"), { target: { files: [file] } });

    expect(screen.getByRole("alert").textContent).toMatch(/Only photos/);
  });

  it("uploads photos to their signed URLs, then shares the post", async () => {
    const sent: { url: string; body: FormData }[] = [];

    class FakeXhr {
      upload: { onprogress?: (event: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
      onload?: () => void;
      onerror?: () => void;
      status = 200;
      private url = "";
      open(_method: string, url: string) {
        this.url = url;
      }
      setRequestHeader() {}
      send(body: FormData) {
        sent.push({ url: this.url, body });
        this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 1 });
        setTimeout(() => this.onload?.(), 0);
      }
    }
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));

    const fetchMock = mockApi({
      "/api/posts/uploads": () => ({ uploads: [{ path: "me/a.png", signedUrl: "https://storage.test/up/a", kind: "image" }] }),
      "/api/posts": () => post({ id: "new", isMine: true, author: me }),
    });
    const onCreated = vi.fn();

    render(<CreatePostDialog open me={me} onClose={vi.fn()} onCreated={onCreated} />);

    const photo = new File(["png"], "a.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Photos or videos"), { target: { files: [photo] } });
    expect(screen.getByAltText("Photo 1")).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Share" }));
    });

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(sent[0].url).toBe("https://storage.test/up/a");
    expect(sent[0].body.get("")).toBeInstanceOf(File);

    const create = fetchMock.mock.calls.find(([url]) => url === "/api/posts")!;
    expect(JSON.parse(String(create[1]?.body)).media[0]).toEqual({ path: "me/a.png", width: 800, height: 600 });
  });
});
