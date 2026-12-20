import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ApiPost } from "@/lib/posts-shared";

import { clearSharedPostCache, SharedPostCard } from "../SharedPostCard";

const post = {
  id: "44444444-4444-4444-8444-444444444444",
  author: { id: "dara", username: "dara", displayName: "Dara", avatarUrl: null },
  caption: "Dawn at Angkor",
  media: [{ kind: "video", url: "https://img.test/v.mp4", posterUrl: "https://img.test/p.jpg", width: 720, height: 1280 }],
  isReel: true,
} as unknown as ApiPost;

function mockFetch(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => clearSharedPostCache());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SharedPostCard", () => {
  it("shows the post and opens it", async () => {
    mockFetch(200, { success: true, data: post });
    const onOpen = vi.fn();

    const { container } = render(<SharedPostCard postId={post.id} isMine={false} onOpen={onOpen} />);

    const card = await screen.findByRole("button", { name: "Open Dara's post" });
    expect(screen.getByText("Dawn at Angkor")).toBeTruthy();
    expect(container.querySelector("img")?.getAttribute("src")).toBe("https://img.test/p.jpg");

    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledWith(post.id);
  });

  it("a post I can't see says so, and is asked for once", async () => {
    const fetchMock = mockFetch(404, { success: false, message: "Post not found" });

    render(
      <>
        <SharedPostCard postId={post.id} isMine />
        <SharedPostCard postId={post.id} isMine />
      </>,
    );

    expect(await screen.findAllByText(/This post isn't available anymore/)).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
