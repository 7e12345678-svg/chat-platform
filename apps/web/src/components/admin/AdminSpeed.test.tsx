import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PerformanceOverview } from "@/lib/performance";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import AdminReports from "./AdminReports";
import AdminSpeed from "./AdminSpeed";

const EVERYONE: PerformanceOverview = {
  vitals: [
    { metric: "LCP", samples: 12, p75: 1900 },
    { metric: "INP", samples: 9, p75: 320 },
    { metric: "CLS", samples: 12, p75: 0.31 },
  ],
  routes: [
    { target: "/api/posts", samples: 8, p50: 300, p75: 2400, p95: 3100 },
    { target: "/api/stories", samples: 40, p50: 90, p75: 140, p95: 400 },
  ],
};
const PHONES: PerformanceOverview = { vitals: [{ metric: "LCP", samples: 5, p75: 4200 }], routes: [] };

const answer = (data: unknown, status = 200) =>
  new Response(JSON.stringify(status === 200 ? { success: true, data } : { success: false, message: data }), { status });

const fetchMock = vi.fn<(address: string) => Promise<Response>>();
const tile = async (label: string) => (await screen.findByText(label)).closest("li")!;

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => answer(EVERYONE));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AdminSpeed", () => {
  it("says in plain words how fast the app feels, and whether that's good", async () => {
    render(<AdminSpeed />);

    const shows = await tile("The main content shows");
    expect(shows).toHaveTextContent("1.9 s");
    expect(shows).toHaveTextContent("Good");
    expect(shows).toHaveTextContent("12");

    const taps = await tile("A tap gets an answer");
    expect(taps).toHaveTextContent("320 ms");
    expect(taps).toHaveTextContent("Needs work");

    const jumps = await tile("Things jump around");
    expect(jumps).toHaveTextContent("0.31");
    expect(jumps).toHaveTextContent("Poor");
  });

  it("lists what the server takes longest for, with every number", async () => {
    render(<AdminSpeed />);

    const rows = within(await screen.findByRole("list", { name: "Waiting for the server" })).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("/api/posts");
    for (const number of ["2.4 s", "Poor", "300 ms", "3.1 s", "8"]) {
      expect(rows[0]).toHaveTextContent(number);
    }
    expect(rows[1]).toHaveTextContent("/api/stories");
    expect(rows[1]).toHaveTextContent("140 ms");
    expect(rows[1]).toHaveTextContent("Good");
  });

  it("shows one kind of device, and keeps the numbers until the new ones arrive", async () => {
    render(<AdminSpeed />);
    await tile("The main content shows");
    expect(fetchMock).toHaveBeenLastCalledWith("/api/admin/performance", expect.anything());

    let arrive!: (response: Response) => void;
    fetchMock.mockImplementation(() => new Promise((resolve) => (arrive = resolve)));
    fireEvent.click(screen.getByRole("tab", { name: "Phones" }));

    await waitFor(() => expect(fetchMock).toHaveBeenLastCalledWith("/api/admin/performance?device=phone", expect.anything()));
    expect(await tile("The main content shows")).toHaveTextContent("1.9 s");

    arrive(answer(PHONES));
    await waitFor(async () => expect(await tile("The main content shows")).toHaveTextContent("4.2 s"));
    expect(screen.queryByText("/api/posts")).not.toBeInTheDocument();
  });

  it("says so when nothing was measured yet", async () => {
    fetchMock.mockImplementation(async () => answer({ vitals: [], routes: [] }));
    render(<AdminSpeed />);
    expect(await screen.findByText(/^No measurements yet/)).toBeInTheDocument();
  });

  it("says what to do when the database isn't ready for it", async () => {
    fetchMock.mockImplementation(async () => answer("Run the newest database migration first", 503));
    render(<AdminSpeed />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Run the newest database migration first");
    expect(screen.queryByText("Loading...")).not.toBeInTheDocument();
  });

  it("recovers when the connection is back", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<AdminSpeed />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Network error");

    fireEvent.click(screen.getByRole("tab", { name: "Computers" }));
    await tile("The main content shows");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("is for admins only, and asks others to sign in", async () => {
    fetchMock.mockImplementation(async () => answer("Admins only", 403));
    const { unmount } = render(<AdminSpeed />);
    expect(await screen.findByRole("heading", { name: "Admins only" })).toBeInTheDocument();
    unmount();

    fetchMock.mockImplementation(async () => answer("You must be signed in", 401));
    render(<AdminSpeed />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/auth/login"));
  });

  it("is one tap away from the reports, and back", async () => {
    render(<AdminSpeed />);
    expect(await screen.findByRole("link", { name: "Moderation" })).toHaveAttribute("href", "/admin");
    cleanup();

    fetchMock.mockImplementation(async () => answer([]));
    render(<AdminReports />);
    expect(await screen.findByRole("link", { name: "Speed" })).toHaveAttribute("href", "/admin/speed");
  });
});
