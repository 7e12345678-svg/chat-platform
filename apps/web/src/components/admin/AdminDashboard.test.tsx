import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DashboardOverview } from "@/lib/dashboard";
import { setLocaleForTests } from "@/lib/i18n";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import AdminDashboard from "./AdminDashboard";
import AdminReports from "./AdminReports";
import AdminSpeed from "./AdminSpeed";

const MB = 1024 ** 2;

const MONTH: DashboardOverview = {
  now: { accounts: 1284, online: 3, openedToday: 5, openedMonth: 11, openReports: 2, databaseBytes: 42 * MB, fileBytes: 950 * MB },
  period: {
    messages: { now: 122, before: 110 },
    people: { now: 9, before: 12 },
    accounts: { now: 4, before: 4 },
    calls: { now: 6, before: 1 },
    answeredCalls: { now: 5, before: 1 },
    posts: { now: 13, before: 0 },
  },
  days: [
    { day: "2026-12-22", messages: 40, people: 7, accounts: 1 },
    { day: "2026-12-23", messages: 21, people: 6, accounts: 0 },
  ],
  kinds: [
    { kind: "text", count: 100 },
    { kind: "voice", count: 20 },
    { kind: "deleted", count: 2 },
  ],
  speed: { value: 1900, samples: 12 },
};
const WEEK: DashboardOverview = { ...MONTH, period: { ...MONTH.period, messages: { now: 61, before: 50 } } };

const answer = (data: unknown, status = 200) =>
  new Response(JSON.stringify(status === 200 ? { success: true, data } : { success: false, message: data }), { status });

const fetchMock = vi.fn<(address: string) => Promise<Response>>();
const asked = (index = -1) => new URL(fetchMock.mock.calls.at(index)![0], "http://localhost").searchParams;
/** The card or tile with this title. */
const card = async (title: string) => (await screen.findByRole("heading", { name: title })).closest("li")!;

beforeEach(() => {
  router.replace.mockReset();
  fetchMock.mockReset().mockImplementation(async () => answer(MONTH));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  setLocaleForTests("en");
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AdminDashboard: right now", () => {
  it("shows who is here and how many accounts there are", async () => {
    render(<AdminDashboard />);

    expect(await card("Online now")).toHaveTextContent(/3.*5 opened the app today/);
    expect(await card("Accounts")).toHaveTextContent(/1,284.*11 opened the app in the last 30 days/);
  });

  it("leads to what needs doing: reports and speed", async () => {
    render(<AdminDashboard />);

    const reports = await card("Open reports");
    expect(reports).toHaveTextContent(/2.*Waiting for you/);
    expect(within(reports).getByRole("link")).toHaveAttribute("href", "/admin");

    const speed = await card("Speed");
    expect(speed).toHaveTextContent(/1\.9 s.*Good.*Until the main content shows/);
    expect(within(speed).getByRole("link")).toHaveAttribute("href", "/admin/speed");
  });

  it("says when the free room is running out", async () => {
    render(<AdminDashboard />);

    const database = await card("Database");
    expect(database).toHaveTextContent("42 MB");
    expect(database).toHaveTextContent("Supabase's Free plan includes 500 MB");
    expect(database).not.toHaveTextContent(/full|Filling/);
    expect(within(database).getByRole("meter").getAttribute("aria-valuetext")).toMatch(/^42\sMB \/ 500\sMB$/);

    const files = await card("Photos and files");
    expect(files).toHaveTextContent(/950 MB.*Almost full/);
  });

  it("stays useful when some numbers are missing", async () => {
    fetchMock.mockImplementation(async () =>
      answer({ ...MONTH, speed: null, now: { ...MONTH.now, openReports: 0, databaseBytes: null, fileBytes: null } }),
    );
    render(<AdminDashboard />);

    expect(await card("Open reports")).toHaveTextContent("Nothing to review");
    expect(await card("Speed")).toHaveTextContent(/No measurements yet/);
    expect(await card("Database")).toHaveTextContent("Couldn't be read");
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  });
});

describe("AdminDashboard: activity", () => {
  it("compares each number with the days before", async () => {
    render(<AdminDashboard />);

    expect(await card("Messages")).toHaveTextContent(/122.*12 more than the 30 days before/);
    expect(await card("People who sent a message")).toHaveTextContent(/9.*3 fewer than the 30 days before/);
    expect(await card("New accounts")).toHaveTextContent(/4.*Same as the 30 days before/);
    expect(await card("Calls")).toHaveTextContent(/6.*5 answered.*5 more than the 30 days before/);
    expect(await card("Posts")).toHaveTextContent(/13.*13 more than the 30 days before/);
  });

  it("draws messages, people and new accounts by day", async () => {
    render(<AdminDashboard />);

    expect(await screen.findByRole("slider", { name: "Messages" })).toHaveAttribute("aria-valuetext", "Today, so far: 21 messages");
    expect(screen.getByRole("slider", { name: "People who sent a message" })).toHaveAttribute("aria-valuetext", "Today, so far: 6 people");
    expect(screen.getByRole("slider", { name: "New accounts" })).toHaveAttribute("aria-valuetext", "Today, so far: 0 accounts");
  });

  it("lists what people send", async () => {
    render(<AdminDashboard />);

    const rows = within(await screen.findByRole("list", { name: "What people send" })).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual(["Text100", "Voice messages20", "Deleted since2"]);
  });

  it("says so when nobody sent anything", async () => {
    fetchMock.mockImplementation(async () => answer({ ...MONTH, kinds: [] }));
    render(<AdminDashboard />);
    expect(await screen.findByText("No messages in these days.")).toBeInTheDocument();
  });

  it("has every number in a table, newest day first", async () => {
    render(<AdminDashboard />);

    const rows = within(await screen.findByRole("table", { hidden: true })).getAllByRole("row", { hidden: true });
    expect(rows.map((row) => [...row.children].map((cell) => cell.textContent))).toEqual([
      ["Day", "Messages", "People who sent a message", "New accounts"],
      ["Today, so far", "21", "6", "0"],
      ["Tue, Dec 22", "40", "7", "1"],
    ]);
  });

  it("looks back as far as asked, and keeps the numbers until the new ones arrive", async () => {
    render(<AdminDashboard />);
    await card("Messages");
    expect(asked().get("days")).toBe("30");
    expect(asked().get("tz")).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);

    let arrive!: (response: Response) => void;
    fetchMock.mockImplementation(() => new Promise((resolve) => (arrive = resolve)));
    fireEvent.click(screen.getByRole("tab", { name: "7 days" }));

    await waitFor(() => expect(asked().get("days")).toBe("7"));
    expect(screen.getByRole("tab", { name: "7 days" })).toHaveAttribute("aria-selected", "true");
    // Still the 30 days, and still called that.
    expect(await card("Messages")).toHaveTextContent(/122.*the 30 days before/);

    arrive(answer(WEEK));
    await waitFor(async () => expect(await card("Messages")).toHaveTextContent(/61.*11 more than the 7 days before/));
  });
});

describe("AdminDashboard: staying up to date", () => {
  const visible = (state: "visible" | "hidden") => vi.spyOn(document, "hidden", "get").mockReturnValue(state === "hidden");

  it("counts again every minute, only while someone looks", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    render(<AdminDashboard />);
    await card("Messages");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    act(() => void vi.advanceTimersByTime(60_000));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    visible("hidden");
    act(() => void vi.advanceTimersByTime(300_000));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Back on screen: right away.
    visible("visible");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  });

  it("can be asked to, and says when it last did", async () => {
    render(<AdminDashboard />);
    expect(await screen.findByText(/^Updated \d/)).toBeInTheDocument();

    fetchMock.mockImplementation(async () => answer(WEEK));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(async () => expect(await card("Messages")).toHaveTextContent("61"));
  });

  it("keeps the last numbers when the connection drops, and recovers", async () => {
    render(<AdminDashboard />);
    await card("Messages");

    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Network error");
    expect(await card("Messages")).toHaveTextContent("122");

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("says what to do when the database isn't ready for it", async () => {
    fetchMock.mockImplementation(async () => answer("Run the newest database migration first", 503));
    render(<AdminDashboard />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Run the newest database migration first");
    expect(screen.queryByText("Loading...")).not.toBeInTheDocument();
  });
});

describe("AdminDashboard: who and where", () => {
  it("is for admins only, and asks others to sign in", async () => {
    fetchMock.mockImplementation(async () => answer("Admins only", 403));
    const { unmount } = render(<AdminDashboard />);
    expect(await screen.findByRole("heading", { name: "Admins only" })).toBeInTheDocument();
    unmount();

    fetchMock.mockImplementation(async () => answer("Authentication required", 401));
    render(<AdminDashboard />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/auth/login"));
  });

  it("is one tap away from the reports and the speed page", async () => {
    for (const Page of [AdminReports, AdminSpeed]) {
      fetchMock.mockImplementation(async () => answer(Page === AdminReports ? [] : { vitals: [], routes: [] }));
      render(<Page />);
      expect(await screen.findByRole("link", { name: "Dashboard" })).toHaveAttribute("href", "/admin/dashboard");
      cleanup();
    }
  });

  it("is all in Khmer for Khmer readers", async () => {
    setLocaleForTests("km");
    const kinds = ["text", "photo", "video", "voice", "file", "sticker", "gif", "poll", "location", "deleted"] as const;
    fetchMock.mockImplementation(async () => answer({ ...MONTH, kinds: kinds.map((kind) => ({ kind, count: 1 })) }));
    const { container } = render(<AdminDashboard />);
    await screen.findByRole("table", { hidden: true });

    // Everything a person can read or have read out.
    const texts = [...container.querySelectorAll("*")].flatMap((element) => [
      ...[...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent ?? ""),
      ...["aria-label", "aria-valuetext", "title"].map((name) => element.getAttribute(name) ?? ""),
    ]);
    const english = texts.flatMap((text) => text.match(/[A-Za-z]{2,}/g) ?? []);
    // Names and units stay as they are.
    expect(english.filter((word) => !["App", "Database", "Supabase", "Free", "MB", "GB", "GIF"].includes(word))).toEqual([]);
  });
});
