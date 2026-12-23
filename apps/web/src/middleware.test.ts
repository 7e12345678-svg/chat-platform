import { NextRequest } from "next/server";
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const getUser = vi.fn();
const getSession = vi.fn();

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({
    auth: {
      getUser,
      getSession,
    },
  })),
}));

describe("auth proxy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("allows authenticated users to access /", async () => {
    getUser.mockResolvedValue({
      data: {
        user: {
          id: "user-123",
        },
      },
      error: null,
    });

    const { proxy } = await import("./proxy");

    const request = new NextRequest(
      "http://localhost/",
    );

    const response = await proxy(request);

    expect(response.status).toBe(200);
    expect(
      response.headers.get("location"),
    ).toBeNull();
  });

  it("redirects unauthenticated users from / to /auth/login", async () => {
    getUser.mockResolvedValue({
      data: {
        user: null,
      },
      error: null,
    });

    const { proxy } = await import("./proxy");

    const request = new NextRequest(
      "http://localhost/",
    );

    const response = await proxy(request);

    expect(response.status).toBe(307);
    expect(
      response.headers.get("location"),
    ).toBe(
      "http://localhost/auth/login",
    );
  });

  it("allows unauthenticated users to access /auth/login", async () => {
    getUser.mockResolvedValue({
      data: {
        user: null,
      },
      error: null,
    });

    const { proxy } = await import("./proxy");

    const request = new NextRequest(
      "http://localhost/auth/login",
    );

    const response = await proxy(request);

    expect(response.status).toBe(200);
    expect(
      response.headers.get("location"),
    ).toBeNull();
  });

  it("allows unauthenticated users to access /auth/signup", async () => {
    getUser.mockResolvedValue({
      data: {
        user: null,
      },
      error: null,
    });

    const { proxy } = await import("./proxy");

    const request = new NextRequest(
      "http://localhost/auth/signup",
    );

    const response = await proxy(request);

    expect(response.status).toBe(200);
    expect(
      response.headers.get("location"),
    ).toBeNull();
  });

  it("allows unauthenticated users to access API routes", async () => {
    getUser.mockResolvedValue({
      data: {
        user: null,
      },
      error: null,
    });

    const { proxy } = await import("./proxy");

    const request = new NextRequest(
      "http://localhost/api/conversations",
    );

    const response = await proxy(request);

    expect(response.status).toBe(200);
    expect(
      response.headers.get("location"),
    ).toBeNull();
  });

  it("does not match API, Next.js internals or static PWA files", async () => {
    const { config } = await import("./proxy");

    expect(config.matcher).toEqual([
      "/((?!api|_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|icons/).*)",
    ]);
  });
});
describe("auth proxy: group invite links (?join=)", () => {
  const CODE = "Ab3_-Ab3_-Ab3_-x";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps the invite code when a signed-out person is sent to log in", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    const { proxy } = await import("./proxy");

    const response = await proxy(new NextRequest(`http://localhost/?join=${CODE}`));

    expect(response.headers.get("location")).toBe(`http://localhost/auth/login?join=${CODE}`);
  });

  it("keeps the invite code when the two-factor code is still needed", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "u1", factors: [{ status: "verified" }] } }, error: null });
    const payload = btoa(JSON.stringify({ aal: "aal1" }));
    getSession.mockResolvedValue({ data: { session: { access_token: `x.${payload}.y` } } });
    const { proxy } = await import("./proxy");

    const response = await proxy(new NextRequest(`http://localhost/?join=${CODE}`));

    expect(response.headers.get("location")).toBe(`http://localhost/auth/login?mfa=1&join=${CODE}`);
  });
});
