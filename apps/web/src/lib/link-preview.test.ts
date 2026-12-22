// @vitest-environment node
import { describe, expect, it } from "vitest";

import { isPrivateAddress, parseMetadata, parsePublicUrl } from "./link-preview";

describe("isPrivateAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "0.0.0.0",
    "100.64.0.1",
    "::1",
    "fe80::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:7f00:1",
    "::7f00:1",
    "::ffff:0:7f00:1",
    "2002:7f00:1::",
    "2001:0:4136:e378:8000:63bf:3fff:fdd2",
    "not-an-ip",
  ])("blocks %s", (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each(["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"])("allows %s", (address) => {
    expect(isPrivateAddress(address)).toBe(false);
  });
});

describe("parsePublicUrl", () => {
  it("accepts normal web URLs and drops the hash", () => {
    expect(parsePublicUrl("https://example.com/a?b=1#c")?.toString()).toBe("https://example.com/a?b=1");
  });

  it.each([
    "ftp://example.com",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "http://localhost:3000",
    "http://127.0.0.1/",
    "http://[::1]/",
    "http://[::127.0.0.1]/",
    "http://[2002:a9fe:a9fe::]/",
    "http://169.254.169.254/latest/meta-data",
    "https://user:pass@example.com",
    "https://example.com:8443/",
    "http://printer.local/",
    "not a url",
  ])("rejects %s", (value) => {
    expect(parsePublicUrl(value)).toBeNull();
  });
});

describe("parseMetadata", () => {
  const page = new URL("https://news.example.com/story");

  it("reads Open Graph tags and resolves relative images", () => {
    const html = `<html><head>
      <title>Fallback</title>
      <meta property="og:title" content="Big &amp; News">
      <meta content='A short description' property='og:description'>
      <meta property="og:image" content="/img/cover.jpg">
      <meta property="og:site_name" content="Example News">
    </head></html>`;

    expect(parseMetadata(html, page)).toEqual({
      url: "https://news.example.com/story",
      title: "Big & News",
      description: "A short description",
      imageUrl: "https://news.example.com/img/cover.jpg",
      siteName: "Example News",
    });
  });

  it("falls back to <title>, meta description and the host name", () => {
    const html = `<title> Plain   page </title><meta name="description" content="Desc">`;
    expect(parseMetadata(html, new URL("https://www.site.test/"))).toMatchObject({
      title: "Plain page",
      description: "Desc",
      imageUrl: null,
      siteName: "site.test",
    });
  });

  it("ignores non-web image URLs", () => {
    const html = `<meta property="og:title" content="x"><meta property="og:image" content="javascript:alert(1)">`;
    expect(parseMetadata(html, page).imageUrl).toBeNull();
  });
});
