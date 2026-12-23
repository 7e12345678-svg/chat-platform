import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiPost, SocialProfile } from "@/lib/posts-shared";
import type { Profile } from "@/lib/profiles/profile";

// jsdom never loads blob: images, so don't wait for their size.
vi.mock("@/lib/posts-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/posts-client")>()),
  readMediaSize: async () => ({ width: 800, height: 600 }),
}));

/** What the browser's canvas does: camera photo in, small JPEG out. */
const small = vi.hoisted(() => ({ photo: null as File | null }));
vi.mock("@/lib/shrink-photo", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/shrink-photo")>();
  return {
    ...original,
    canShrink: (file: { type: string; size: number }) => (small.photo ? file.type === "image/jpeg" : original.canShrink(file)),
    shrinkPhoto: async (file: File) => small.photo ?? file,
    shrinkPhotos: async (files: File[]) => files.map((file) => small.photo ?? file),
  };
});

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
  myReaction: null,
  reactions: [{ emoji: "❤️", count: 2 }],
  isReel: false,
  isDraft: false,
  scheduledFor: null,
  viewCount: 0,
  saved: false,
  hashtags: [],
  createdAt: new Date().toISOString(),
  editedAt: null,
  isMine: false,
  ...overrides,
});

const profileOf = (overrides: Partial<SocialProfile> = {}): SocialProfile => ({
  ...dara,
  bio: "Photos from Siem Reap",
  coverUrl: null,
  postCount: 1,
  friendCount: 4,
  followerCount: 10,
  followingCount: 3,
  isFollowing: false,
  followsMe: true,
  isMe: false,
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
  small.photo = null;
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
    expect(within(card).getByLabelText("2 reactions")).toBeTruthy();

    // Next slide is the video.
    fireEvent.click(within(card).getByRole("button", { name: "Next" }));
    expect(card.querySelector("video")?.getAttribute("src")).toBe("https://img.test/2.mp4");
  });

  it("likes right away and keeps the server's count", async () => {
    const fetchMock = mockApi({
      "/api/posts?": () => ({ posts: [post()], nextCursor: null }),
      "/api/posts/p1/like": () => ({ reaction: "❤️", likeCount: 3, reactions: [{ emoji: "❤️", count: 3 }] }),
    });

    render(<FeedView me={me} onReport={vi.fn()} onToast={vi.fn()} />);

    const like = await screen.findByRole("button", { name: /Like/ });
    fireEvent.click(like);

    await waitFor(() => expect(screen.getByLabelText("3 reactions")).toBeTruthy());
    expect(like.getAttribute("aria-pressed")).toBe("true");
    expect(like.getAttribute("aria-label")).toBe("Remove reaction");
    const [, init] = fetchMock.mock.calls.find(([url]) => url === "/api/posts/p1/like")!;
    expect(JSON.parse(String(init?.body))).toEqual({ reaction: "❤️" });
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
      "/api/users/dara/profile": () => profileOf(),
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

  it("picks another reaction from the picker", async () => {
    const fetchMock = mockApi({
      "/api/posts?": () => ({ posts: [post()], nextCursor: null }),
      "/api/posts/p1/like": () => ({
        reaction: "😂",
        likeCount: 3,
        reactions: [
          { emoji: "❤️", count: 2 },
          { emoji: "😂", count: 1 },
        ],
      }),
    });

    render(<FeedView me={me} onReport={vi.fn()} onToast={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Choose a reaction" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Reactions" })).getByRole("menuitem", { name: "Haha" }));

    await waitFor(() => expect(screen.getByLabelText("3 reactions")).toBeTruthy());
    const [, init] = fetchMock.mock.calls.find(([url]) => url === "/api/posts/p1/like")!;
    expect(JSON.parse(String(init?.body))).toEqual({ reaction: "😂" });
  });

  it("saves a post", async () => {
    const fetchMock = mockApi({
      "/api/posts?": () => ({ posts: [post()], nextCursor: null }),
      "/api/posts/p1/save": () => ({ saved: true }),
    });
    const onToast = vi.fn();

    render(<FeedView me={me} onReport={vi.fn()} onToast={onToast} />);

    const card = await screen.findByRole("article", { name: "Post by Dara" });
    fireEvent.click(within(card).getByRole("button", { name: "Save post" }));

    await waitFor(() => expect(within(card).getByRole("button", { name: "Unsave post" })).toBeTruthy());
    const [, init] = fetchMock.mock.calls.find(([url]) => url === "/api/posts/p1/save")!;
    expect(JSON.parse(String(init?.body))).toEqual({ saved: true });
  });

  it("a #hashtag in a caption opens Explore for it", async () => {
    const fetchMock = mockApi({
      "/api/posts?feed=explore": () => ({ posts: [], nextCursor: null }),
      "/api/posts?": () => ({ posts: [post({ caption: "Dawn at #Angkor" })], nextCursor: null }),
    });

    render(<FeedView me={me} onReport={vi.fn()} onToast={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "#Angkor" }));

    expect(await screen.findByText("No posts with #angkor yet")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("tag=angkor"))).toBe(true);
  });

  it("a profile shows bio and counts, and follows back", async () => {
    const fetchMock = mockApi({
      "/api/users/dara/profile": () => profileOf(),
      "/api/users/dara/follow": () => ({ following: true, followerCount: 11 }),
      "/api/posts?": () => ({ posts: [], nextCursor: null }),
    });
    const onMessage = vi.fn();

    render(<FeedView me={me} initialRoute={{ kind: "profile", id: "dara" }} onReport={vi.fn()} onToast={vi.fn()} onMessage={onMessage} />);

    expect(await screen.findByRole("heading", { name: "Dara" })).toBeTruthy();
    expect(screen.getByText("Photos from Siem Reap")).toBeTruthy();
    expect(screen.getByText("Follows you")).toBeTruthy();
    expect(screen.getAllByText("followers").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Follow back" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Following/ })).toBeTruthy());
    expect(screen.getByText("11")).toBeTruthy();
    const [, init] = fetchMock.mock.calls.find(([url]) => url === "/api/users/dara/follow")!;
    expect(JSON.parse(String(init?.body))).toEqual({ following: true });

    fireEvent.click(screen.getByRole("button", { name: /Message/ }));
    expect(onMessage).toHaveBeenCalledWith(expect.objectContaining({ id: "dara" }));
  });

  it("Reels plays reels full screen with their own actions", async () => {
    const reel = post({
      isReel: true,
      caption: "Quick tour",
      media: [{ kind: "video", url: "https://img.test/r.mp4", width: 720, height: 1280, duration: 20 }],
    });
    const fetchMock = mockApi({
      "/api/posts?feed=reels": () => ({ posts: [reel], nextCursor: null }),
      "/api/posts?": () => ({ posts: [], nextCursor: null }),
    });

    render(<FeedView me={me} initialRoute={{ kind: "reels" }} onReport={vi.fn()} onToast={vi.fn()} />);

    const item = await screen.findByRole("region", { name: "Reel by Dara" });
    expect(item.querySelector("video")?.getAttribute("src")).toBe("https://img.test/r.mp4");
    expect(within(item).getByText("Quick tour")).toBeTruthy();

    fireEvent.click(within(item).getByRole("button", { name: "Turn sound on" }));
    expect(within(item).getByRole("button", { name: "Turn sound off" })).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/posts?feed=reels")).toBe(true);
  });

  it("Share opens the share dialog for that post", async () => {
    mockApi({ "/api/posts?": () => ({ posts: [post()], nextCursor: null }) });
    const onShare = vi.fn();

    render(<FeedView me={me} onReport={vi.fn()} onToast={vi.fn()} onShare={onShare} />);

    const card = await screen.findByRole("article", { name: "Post by Dara" });
    fireEvent.click(within(card).getByRole("button", { name: /Share/ }));
    expect(onShare).toHaveBeenCalledWith(expect.objectContaining({ id: "p1" }));
  });

  it("no Share button without a share handler", async () => {
    mockApi({ "/api/posts?": () => ({ posts: [post()], nextCursor: null }) });

    render(<FeedView me={me} onReport={vi.fn()} onToast={vi.fn()} />);

    const card = await screen.findByRole("article", { name: "Post by Dara" });
    expect(within(card).queryByRole("button", { name: /Share/ })).toBeNull();
  });

  it("tells the app which page is showing", async () => {
    mockApi({ "/api/posts?": () => ({ posts: [], nextCursor: null }), "/api/users/suggestions": () => [], "/api/search/feed": () => ({ people: [], tags: [] }) });
    const onRouteChange = vi.fn();

    render(<FeedView me={me} onReport={vi.fn()} onToast={vi.fn()} onRouteChange={onRouteChange} />);

    expect(onRouteChange).toHaveBeenLastCalledWith({ kind: "home" });
    fireEvent.click(screen.getByRole("button", { name: /Search/ }));
    expect(onRouteChange).toHaveBeenLastCalledWith({ kind: "explore" });
  });

  it("suggests friends to someone with few friends, and sends a request", async () => {
    const fetchMock = mockApi({
      "/api/users/suggestions": () => [{ ...dara, isFollowing: false, followsMe: false, mutualCount: 0 }],
      "/api/friends/requests": () => ({}),
      "/api/posts?": () => ({ posts: [], nextCursor: null }),
    });
    const onFriendsChanged = vi.fn();

    render(<FeedView me={me} suggestFriends onFriendsChanged={onFriendsChanged} onReport={vi.fn()} onToast={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Add friend: Dara" }));

    const sent = (await screen.findByRole("button", { name: "Request sent: Dara" })) as HTMLButtonElement;
    expect(sent.disabled).toBe(true);
    expect(onFriendsChanged).toHaveBeenCalled();
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/friends/requests")).toBe(true);
  });

  it("a profile has a Live videos tab with the saved lives", async () => {
    const recording = {
      id: "l1",
      title: "Morning walk",
      startedAt: new Date().toISOString(),
      durationMs: 60_000,
      expiresAt: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString(),
      mime: "video/mp4",
    };
    const fetchMock = mockApi({
      "/api/users/dara/profile": () => profileOf(),
      "/api/users/dara/lives": () => [recording],
      "/api/posts?": () => ({ posts: [], nextCursor: null }),
    });

    render(<FeedView me={me} initialRoute={{ kind: "profile", id: "dara" }} onReport={vi.fn()} onToast={vi.fn()} />);

    fireEvent.click(await screen.findByRole("tab", { name: /Live videos/ }));

    expect(await screen.findByText("Morning walk")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/users/dara/lives")).toBe(true);
  });

  it("a suggested person opens their profile", async () => {
    const onRouteChange = vi.fn();
    mockApi({
      "/api/users/suggestions": () => [{ ...dara, isFollowing: false, followsMe: false, mutualCount: 0 }],
      "/api/posts?": () => ({ posts: [], nextCursor: null }),
    });

    render(<FeedView me={me} suggestFriends onRouteChange={onRouteChange} onReport={vi.fn()} onToast={vi.fn()} />);

    const card = await screen.findByRole("region", { name: "People you may know" });
    fireEvent.click(within(card).getByRole("button", { name: /@dara/ }));
    await waitFor(() => expect(onRouteChange).toHaveBeenLastCalledWith({ kind: "profile", id: dara.id }));
  });

  it("no suggestions once there are enough friends", async () => {
    const fetchMock = mockApi({ "/api/posts?": () => ({ posts: [], nextCursor: null }) });

    render(<FeedView me={me} onReport={vi.fn()} onToast={vi.fn()} />);

    await screen.findByText("No posts yet");
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/users/suggestions")).toBe(false);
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
    // Everyone, unless the author picks Friends.
    expect((screen.getByLabelText("Who can see this") as HTMLSelectElement).value).toBe("public");
    fireEvent.click(screen.getByRole("button", { name: "Share" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: "new" })));
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(init?.body))).toEqual({ caption: "Hello world", visibility: "public", media: [], isReel: false });
  });

  it("a reel needs exactly one video", () => {
    render(<CreatePostDialog open reel me={me} onClose={vi.fn()} onCreated={vi.fn()} />);

    expect(screen.getByRole("heading", { name: "Create reel" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Share" }) as HTMLButtonElement).disabled).toBe(true);

    const photo = new File(["png"], "a.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Photos or videos"), { target: { files: [photo] } });
    expect(screen.getByRole("alert").textContent).toMatch(/A reel is one video/);
  });

  it("schedules a post for later", async () => {
    const fetchMock = mockApi({ "/api/posts": () => post({ id: "new", isMine: true, author: me, scheduledFor: "2030-01-01T09:00:00.000Z" }) });
    const onCreated = vi.fn();

    render(<CreatePostDialog open me={me} onClose={vi.fn()} onCreated={onCreated} />);

    fireEvent.change(screen.getByLabelText("Caption"), { target: { value: "Happy new year" } });
    fireEvent.click(screen.getByRole("button", { name: "Draft or schedule" }));
    fireEvent.click(screen.getByLabelText(/Schedule for later/));
    fireEvent.change(screen.getByLabelText("Share on"), { target: { value: "2030-01-01T09:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).toMatchObject({ caption: "Happy new year", publish: "schedule" });
    expect(Date.parse(body.scheduledAt)).toBe(new Date("2030-01-01T09:00").getTime());
  });

  it("a time too soon is refused", () => {
    render(<CreatePostDialog open me={me} onClose={vi.fn()} onCreated={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("Caption"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Draft or schedule" }));
    fireEvent.click(screen.getByLabelText(/Schedule for later/));
    fireEvent.change(screen.getByLabelText("Share on"), { target: { value: "2020-01-01T09:00" } });
    // Browsers block this with the input's min; the dialog checks too.
    fireEvent.submit(screen.getByRole("dialog", { name: "Create post" }));

    expect(screen.getByRole("alert").textContent).toMatch(/at least 5 minutes/);
  });

  it("closing with a caption offers to save a draft", async () => {
    const fetchMock = mockApi({ "/api/posts": () => post({ id: "new", isMine: true, author: me, isDraft: true }) });
    const onClose = vi.fn();
    const onCreated = vi.fn();

    render(<CreatePostDialog open me={me} onClose={onClose} onCreated={onCreated} />);

    fireEvent.change(screen.getByLabelText("Caption"), { target: { value: "half written" } });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    const ask = screen.getByRole("alertdialog", { name: "Save this as a draft?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ isDraft: true })));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ caption: "half written", publish: "draft" });
  });

  it("closing with nothing written just closes; Discard drops it", () => {
    const onClose = vi.fn();
    const { unmount } = render(<CreatePostDialog open me={me} onClose={onClose} onCreated={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();

    render(<CreatePostDialog open me={me} onClose={onClose} onCreated={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Caption"), { target: { value: "nah" } });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("photos have an Edit button (not GIFs or videos)", () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => `blob:${Math.random()}`, revokeObjectURL: () => {} }));
    render(<CreatePostDialog open me={me} onClose={vi.fn()} onCreated={vi.fn()} />);

    const files = [
      new File(["png"], "a.png", { type: "image/png" }),
      new File(["gif"], "b.gif", { type: "image/gif" }),
      new File(["mp4"], "c.mp4", { type: "video/mp4" }),
    ];
    fireEvent.change(screen.getByLabelText("Photos or videos"), { target: { files } });

    expect(screen.getByRole("button", { name: "Edit a.png" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit b.gif" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit c.mp4" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Edit a.png" }));
    expect(screen.getByRole("dialog", { name: "Edit photo" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Edit photo" })).toBeNull();
  });

  it("refuses files that can't be posted", () => {
    render(<CreatePostDialog open me={me} onClose={vi.fn()} onCreated={vi.fn()} />);

    const file = new File(["x"], "notes.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Photos or videos"), { target: { files: [file] } });

    expect(screen.getByRole("alert").textContent).toMatch(/Only photos/);
  });

  /** Photos uploaded to storage: address and file. */
  function watchUploads() {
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
    return sent;
  }

  it("makes a big camera photo smaller before uploading it", async () => {
    const sent = watchUploads();
    small.photo = new File(["small"], "camera.jpg", { type: "image/jpeg" });
    const fetchMock = mockApi({
      "/api/posts/uploads": () => ({ uploads: [{ path: "me/a.jpg", signedUrl: "https://storage.test/up/a", kind: "image" }] }),
      "/api/posts": () => post({ id: "new", isMine: true, author: me }),
    });
    const onCreated = vi.fn();
    render(<CreatePostDialog open me={me} onClose={vi.fn()} onCreated={onCreated} />);

    const camera = new File(["camera"], "camera.jpg", { type: "image/jpeg" });
    Object.defineProperty(camera, "size", { value: 14 * 1024 * 1024 });
    fireEvent.change(screen.getByLabelText("Photos or videos"), { target: { files: [camera] } });
    expect(screen.queryByRole("alert")).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Share" }));
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalled());

    const asked = fetchMock.mock.calls.find(([url]) => url === "/api/posts/uploads")!;
    expect(JSON.parse(String(asked[1]?.body)).files).toEqual([{ type: "image/jpeg", size: small.photo.size }]);
    expect((sent[0].body.get("") as File).size).toBe(small.photo.size);
  });

  it("uploads photos to their signed URLs, then shares the post", async () => {
    const sent = watchUploads();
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

describe("Drafts", () => {
  it("a draft says so and can be shared now", async () => {
    const draft = post({ isMine: true, author: me, isDraft: true });
    const fetchMock = mockApi({
      "/api/users/me/profile": () => profileOf({ ...me, isMe: true }),
      "/api/posts?feed=drafts": () => ({ posts: [draft], nextCursor: null }),
      "/api/posts?": () => ({ posts: [], nextCursor: null }),
      "/api/posts/p1/comments": () => [],
      "/api/posts/p1": () => ({ ...draft, isDraft: false }),
    });
    const onToast = vi.fn();

    render(<FeedView me={me} initialRoute={{ kind: "profile", id: "me" }} onReport={vi.fn()} onToast={onToast} />);

    fireEvent.click(await screen.findByRole("tab", { name: /Drafts/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Open post" }));

    const dialog = await screen.findByRole("dialog", { name: "Post" });
    expect(within(dialog).getByText(/only you can see it/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /Share now/ }));

    await waitFor(() => expect(onToast).toHaveBeenCalledWith("Post shared"));
    const [, init] = fetchMock.mock.calls.find(([url, options]) => url === "/api/posts/p1" && options?.method === "PATCH")!;
    expect(JSON.parse(String(init?.body))).toEqual({ publish: "now" });
  });
});

describe("Search", () => {
  beforeEach(() => window.localStorage.clear());

  const person = { ...dara, isFollowing: false, followsMe: false, mutualCount: 2 };

  it("with nothing typed: people you may know, popular hashtags and explore", async () => {
    const fetchMock = mockApi({
      "/api/users/suggestions": () => [person],
      "/api/users/dara/follow": () => ({ following: true, followerCount: 1 }),
      "/api/search/feed": () => ({ people: [], tags: [{ tag: "angkor", postCount: 1200 }] }),
      "/api/posts?": () => ({ posts: [post()], nextCursor: null }),
    });

    render(<FeedView me={me} initialRoute={{ kind: "explore" }} onReport={vi.fn()} onToast={vi.fn()} />);

    const suggestions = await screen.findByRole("region", { name: "People you may know" });
    expect(within(suggestions).getByText("2 mutual friends")).toBeTruthy();
    expect(await screen.findByRole("button", { name: /#angkor/ })).toBeTruthy();
    expect(screen.getByText("1.2K")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Open post" })).toBeTruthy();

    fireEvent.click(within(suggestions).getByRole("button", { name: "Follow: Dara" }));
    await waitFor(() => expect(within(suggestions).getByRole("button", { name: "Following: Dara" })).toBeTruthy());
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/users/dara/follow")).toBe(true);
  });

  it("typing finds people, hashtags and posts; a person is remembered", async () => {
    const fetchMock = mockApi({
      "/api/users/suggestions": () => [],
      "/api/search/feed?q=da": () => ({ people: [{ ...person, mutualCount: 0 }], tags: [{ tag: "dawn", postCount: 1 }] }),
      "/api/search/feed": () => ({ people: [], tags: [] }),
      "/api/users/dara/profile": () => profileOf(),
      "/api/posts?": () => ({ posts: [post()], nextCursor: null }),
    });

    render(<FeedView me={me} initialRoute={{ kind: "explore" }} onReport={vi.fn()} onToast={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("Search people, #hashtags or posts"), { target: { value: "da" } });

    const people = await screen.findByRole("region", { name: "People" }, { timeout: 2000 });
    expect(within(people).getByText("@dara")).toBeTruthy();
    expect(screen.getByText("#dawn")).toBeTruthy();
    expect(screen.getByText("1 post")).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url === "/api/posts?feed=explore&q=da")).toBe(true));

    fireEvent.click(within(people).getByText("Dara"));
    expect(await screen.findByRole("heading", { name: "Dara" })).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem("feed-recent-searches") ?? "[]")).toEqual([
      expect.objectContaining({ kind: "person", id: "dara", username: "dara" }),
    ]);
  });

  it("recent searches can be opened and cleared", async () => {
    window.localStorage.setItem("feed-recent-searches", JSON.stringify([{ kind: "tag", tag: "angkor" }]));
    mockApi({
      "/api/users/suggestions": () => [],
      "/api/search/feed": () => ({ people: [], tags: [] }),
      "/api/posts?": () => ({ posts: [], nextCursor: null }),
    });

    render(<FeedView me={me} initialRoute={{ kind: "explore" }} onReport={vi.fn()} onToast={vi.fn()} />);

    const recent = await screen.findByRole("region", { name: "Recent searches" });
    expect(within(recent).getByText("#angkor")).toBeTruthy();

    fireEvent.click(within(recent).getByRole("button", { name: "Clear all" }));
    expect(screen.queryByRole("region", { name: "Recent searches" })).toBeNull();
    expect(window.localStorage.getItem("feed-recent-searches")).toBe("[]");
  });
});
