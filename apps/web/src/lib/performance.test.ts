// @vitest-environment node
import { readdirSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { rate, routeOf } from "./performance";

const ID = "6f9c2f0e-5b1d-4d55-9a51-0e5f3c9d7a11";

describe("routeOf", () => {
  it("takes ids, names and searches out of an address", () => {
    expect(routeOf(`/api/conversations/${ID}/messages?before=2026-12-20`)).toBe("/api/conversations/:id/messages");
    expect(routeOf("/api/users/sok.dara/profile")).toBe("/api/users/:id/profile");
    expect(routeOf("/api/search/feed?q=private+words")).toBe("/api/search/feed");
    expect(routeOf("https://chat.test/api/posts/")).toBe("/api/posts");
    expect(routeOf("/")).toBe("/");
    expect(routeOf("/?c=secret")).toBe("/");
  });

  it("knows every address of the app (a new folder must be added to the list)", () => {
    const app = path.resolve(__dirname, "../app");
    const folders = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = path.join(dir, name);
        return statSync(full).isDirectory() ? [name, ...folders(full)] : [];
      });

    const unknown = [...new Set([...folders(path.join(app, "api")), "api", "admin"])].filter(
      (name) => !name.startsWith("[") && routeOf(`/${name}`) !== `/${name}`,
    );
    expect(unknown).toEqual([]);
  });
});

describe("rate", () => {
  it("follows Google's limits for how a page feels", () => {
    expect(rate("LCP", 2500)).toBe("good");
    expect(rate("LCP", 2501)).toBe("fair");
    expect(rate("LCP", 4001)).toBe("poor");
    expect(rate("INP", 200)).toBe("good");
    expect(rate("INP", 501)).toBe("poor");
    expect(rate("CLS", 0.1)).toBe("good");
    expect(rate("CLS", 0.3)).toBe("poor");
  });

  it("and half a second, two seconds for an answer from the server", () => {
    expect(rate("api", 300)).toBe("good");
    expect(rate("api", 900)).toBe("fair");
    expect(rate("api", 2400)).toBe("poor");
  });
});
