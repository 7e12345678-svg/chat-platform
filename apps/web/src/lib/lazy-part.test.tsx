import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { lazyPart } from "./lazy-part";

afterEach(cleanup);

function Hello({ name }: { name: string; onClose?: () => void }) {
  return <p>Hello {name}</p>;
}

describe("lazyPart", () => {
  it("downloads nothing until it is shown, then passes the props on", async () => {
    const load = vi.fn(async () => Hello);
    const Part = lazyPart(load);

    expect(load).not.toHaveBeenCalled();

    render(<Part name="Dara" />);
    expect(await screen.findByText("Hello Dara")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("shows the placeholder while it downloads", async () => {
    let finish: (component: typeof Hello) => void = () => undefined;
    const Part = lazyPart(() => new Promise<typeof Hello>((resolve) => (finish = resolve)), {
      placeholder: <p>Wait</p>,
    });

    render(<Part name="Dara" />);
    expect(screen.getByText("Wait")).toBeTruthy();

    finish(Hello);
    expect(await screen.findByText("Hello Dara")).toBeTruthy();
    expect(screen.queryByText("Wait")).toBeNull();
  });

  it("is there on the first paint once preloaded", async () => {
    const load = vi.fn(async () => Hello);
    const Part = lazyPart(load, { placeholder: <p>Wait</p> });

    await Part.preload();
    render(<Part name="Dara" />);

    // No waiting: the placeholder must never flash.
    expect(screen.getByText("Hello Dara")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("says so when the download fails, and tries again on request", async () => {
    const load = vi.fn<() => Promise<typeof Hello>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(Hello);
    const Part = lazyPart(load);

    render(<Part name="Dara" />);
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't load this part");

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Hello Dara")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("can be closed after a failed download", async () => {
    const onClose = vi.fn();
    const Part = lazyPart(async (): Promise<typeof Hello> => Promise.reject(new Error("offline")), {
      onDismiss: (props) => props.onClose?.(),
    });

    render(<Part name="Dara" onClose={onClose} />);
    await userEvent.click(await screen.findByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not report a failed preload: the part tries again when opened", async () => {
    const load = vi.fn<() => Promise<typeof Hello>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(Hello);
    const Part = lazyPart(load);

    await expect(Part.preload()).resolves.toBeUndefined();
    render(<Part name="Dara" />);
    await waitFor(() => expect(screen.getByText("Hello Dara")).toBeTruthy());
  });

  it("stays silent when nobody asked for the part", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const load = vi.fn(async () => Promise.reject(new Error("offline")));
    const Part = lazyPart<{ name: string }>(load, { quiet: true });

    const { container } = render(<Part name="Dara" />);
    await waitFor(() => expect(load).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(container.textContent).toBe("");
  });
});
