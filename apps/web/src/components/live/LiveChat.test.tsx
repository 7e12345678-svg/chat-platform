import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { testComment } from "@/test/liveControllers";

import { LiveChat } from "./LiveChat";

afterEach(cleanup);

describe("LiveChat", () => {
  it("lists comments by name; hearts only float", () => {
    render(<LiveChat comments={[testComment("1", "hi!"), testComment("2", null, "heart")]} hearts={1} />);

    const lines = screen.getAllByRole("listitem").map((item) => item.textContent);
    expect(lines).toEqual(["Sok: hi!"]);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("sends a comment and clears the box", async () => {
    const onComment = vi.fn(async (): Promise<string | null> => null);
    const onHeart = vi.fn();
    render(<LiveChat comments={[]} hearts={0} onComment={onComment} onHeart={onHeart} />);

    const box = screen.getByRole("textbox", { name: "Comment…" });
    expect(box).toHaveAttribute("maxLength", "300");
    await userEvent.type(box, "hello{Enter}");

    expect(onComment).toHaveBeenCalledWith("hello");
    expect(box).toHaveValue("");

    await userEvent.click(screen.getByRole("button", { name: "Send a heart" }));
    expect(onHeart).toHaveBeenCalled();
  });

  it("keeps the comment and shows why it wasn't sent", async () => {
    const onComment = vi.fn(async (): Promise<string | null> => "Too many requests. Try again in 30 seconds.");
    render(<LiveChat comments={[]} hearts={0} onComment={onComment} onHeart={vi.fn()} />);

    const box = screen.getByRole("textbox", { name: "Comment…" });
    await userEvent.type(box, "hello{Enter}");

    expect(screen.getByRole("alert")).toHaveTextContent("Too many requests. Try again in 30 seconds.");
    expect(box).toHaveValue("hello");
  });

  it("floats a heart for each one sent", () => {
    const { rerender, container } = render(<LiveChat comments={[]} hearts={0} />);
    expect(container.querySelectorAll(".live-heart")).toHaveLength(0);

    rerender(<LiveChat comments={[]} hearts={3} />);
    expect(container.querySelectorAll(".live-heart")).toHaveLength(3);

    rerender(<LiveChat comments={[]} hearts={30} />);
    expect(container.querySelectorAll(".live-heart")).toHaveLength(8);
  });
});
