import { describe, expect, it } from "vitest";

import nextConfig from "../../next.config";
import { contentSecurityPolicy, PERMISSIONS_POLICY, securityHeaders } from "./security-headers";

const value = (headers: { key: string; value: string }[], key: string) =>
  headers.find((header) => header.key === key)?.value;

describe("security headers", () => {
  it("forces HTTPS and blocks framing in production", () => {
    const headers = securityHeaders(true);

    expect(value(headers, "Strict-Transport-Security")).toBe("max-age=31536000; includeSubDomains");
    expect(value(headers, "X-Frame-Options")).toBe("DENY");
    expect(value(headers, "Content-Security-Policy")).toContain("frame-ancestors 'none'");
  });

  it("lets development tools frame the app", () => {
    const headers = securityHeaders(false);

    expect(value(headers, "Strict-Transport-Security")).toBeUndefined();
    expect(value(headers, "X-Frame-Options")).toBeUndefined();
    expect(contentSecurityPolicy(false)).not.toContain("frame-ancestors");
  });

  it("blocks plugins, <base> hijacking and form posts to other sites, without touching scripts", () => {
    const policy = contentSecurityPolicy(true);

    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("base-uri 'self'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).not.toMatch(/script-src|default-src|connect-src/);
  });

  it("keeps calls, location, sharing and copying working for the app itself", () => {
    for (const feature of ["camera", "microphone", "display-capture", "geolocation", "web-share", "clipboard-write"]) {
      expect(PERMISSIONS_POLICY).toContain(`${feature}=(self)`);
    }
    expect(PERMISSIONS_POLICY).toContain("payment=()");
    expect(PERMISSIONS_POLICY).toContain("usb=()");
  });

  it("keeps the basic headers in both modes", () => {
    for (const production of [true, false]) {
      const headers = securityHeaders(production);
      expect(value(headers, "X-Content-Type-Options")).toBe("nosniff");
      expect(value(headers, "Referrer-Policy")).toBe("strict-origin-when-cross-origin");
      expect(value(headers, "Cross-Origin-Opener-Policy")).toBe("same-origin-allow-popups");
    }
  });

  it("is sent with every response, and the service worker keeps its own policy", async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((rule) => rule.source === "/(.*)");
    const worker = rules.find((rule) => rule.source === "/sw.js");

    expect(value(all!.headers, "Permissions-Policy")).toBe(PERMISSIONS_POLICY);
    expect(value(worker!.headers, "Content-Security-Policy")).toContain("connect-src 'self' https://*.supabase.co");
    // Same key on both: the later rule (the worker's) wins for /sw.js.
    expect(rules.indexOf(worker!)).toBeGreaterThan(rules.indexOf(all!));
  });
});
