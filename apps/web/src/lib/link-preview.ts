import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/* ============================================================
 * LINK PREVIEWS (server only)
 *
 * Fetching a URL a user typed is a classic SSRF risk, so:
 * - only http/https on ports 80/443, no user:pass@
 * - every hostname is resolved first and ALL its addresses
 *   must be public; the request then connects to exactly that
 *   checked address (no second DNS lookup to race against)
 * - at most 3 redirects, each checked the same way
 * - 5 s timeout, 512 KB of HTML, text/html only
 * ============================================================ */

export interface LinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  siteName: string | null;
}

const TIMEOUT_MS = 5000;
const MAX_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;

const blocked = new BlockList();

for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}

// Forms that carry an IPv4 address inside an IPv6 one (old
// IPv4-compatible ::a.b.c.d, SIIT, 6to4, Teredo) are blocked
// whole: they could reach a private IPv4 host through a relay.
for (const [network, prefix] of [
  ["::", 96],
  ["::ffff:0:0:0", 96],
  ["64:ff9b::", 96],
  ["2001::", 32],
  ["2002::", 16],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}

/** True for loopback, private, link-local and other non-public IPs. */
export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);

  if (family === 4) {
    return blocked.check(address, "ipv4");
  }

  if (family === 6) {
    const mapped = address.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);

    if (mapped) {
      return blocked.check(mapped[1], "ipv4");
    }

    return blocked.check(address, "ipv6");
  }

  return true;
}

/** Checks a URL's form (not its DNS). Returns the URL or null. */
export function parsePublicUrl(value: string): URL | null {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== "80" && url.port !== "443") return null;

  const host = url.hostname.replace(/^\[|\]$/g, "");

  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return null;
  }

  if (isIP(host) && isPrivateAddress(host)) {
    return null;
  }

  url.hash = "";
  return url;
}

/** Resolve and check a hostname. Returns one public address. */
async function resolvePublic(hostname: string): Promise<{ address: string; family: number } | null> {
  const host = hostname.replace(/^\[|\]$/g, "");

  if (isIP(host)) {
    return isPrivateAddress(host) ? null : { address: host, family: isIP(host) };
  }

  const addresses = await lookup(host, { all: true }).catch(() => []);

  if (addresses.length === 0 || addresses.some((item) => isPrivateAddress(item.address))) {
    return null;
  }

  return addresses[0];
}

type FetchResult =
  | { kind: "html"; html: string; url: URL }
  | { kind: "redirect"; location: string }
  | { kind: "fail" };

function fetchOnce(url: URL, target: { address: string; family: number }): Promise<FetchResult> {
  return new Promise((resolve) => {
    // Connect to the address we checked, whatever DNS says now.
    const pinnedLookup: LookupFunction = (_hostname, options, callback) => {
      if (options?.all) {
        callback(null, [{ address: target.address, family: target.family }]);
      } else {
        callback(null, target.address, target.family);
      }
    };

    const client = url.protocol === "https:" ? https : http;

    const request = client.get(
      url,
      {
        lookup: pinnedLookup,
        timeout: TIMEOUT_MS,
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; ChatLinkPreview/1.0)",
          Accept: "text/html,application/xhtml+xml",
          "Accept-Language": "en,*;q=0.5",
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;

        if (status >= 300 && status < 400 && response.headers.location) {
          response.resume();
          resolve({ kind: "redirect", location: response.headers.location });
          return;
        }

        const type = String(response.headers["content-type"] ?? "");

        if (status !== 200 || !/text\/html|application\/xhtml/i.test(type)) {
          response.resume();
          resolve({ kind: "fail" });
          return;
        }

        const chunks: Buffer[] = [];
        let size = 0;

        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          chunks.push(chunk);

          // Metadata lives in <head>: the start is enough.
          if (size >= MAX_BYTES) {
            response.destroy();
          }
        });

        const finish = () =>
          resolve({ kind: "html", html: Buffer.concat(chunks).toString("utf8"), url });

        response.on("end", finish);
        response.on("close", finish);
        response.on("error", () => resolve({ kind: "fail" }));
      },
    );

    const deadline = setTimeout(() => request.destroy(), TIMEOUT_MS);

    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve({ kind: "fail" }));
    request.on("close", () => clearTimeout(deadline));
  });
}

/** Fetch a page's HTML safely, following up to 3 checked redirects. */
export async function fetchPublicHtml(start: URL): Promise<{ html: string; url: URL } | null> {
  let url = start;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const target = await resolvePublic(url.hostname);

    if (!target) {
      return null;
    }

    const result = await fetchOnce(url, target);

    if (result.kind === "html") {
      return { html: result.html, url: result.url };
    }

    if (result.kind === "fail") {
      return null;
    }

    const next = parsePublicUrl(new URL(result.location, url).toString());

    if (!next) {
      return null;
    }

    url = next;
  }

  return null;
}

/* ---------------- HTML metadata ---------------- */

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  "#39": "'",
  nbsp: " ",
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (match, code: string) => {
    const lower = code.toLowerCase();

    if (lower in ENTITIES) return ENTITIES[lower];

    if (lower.startsWith("#x")) {
      const point = Number.parseInt(lower.slice(2), 16);
      return point > 0 && point < 0x110000 ? String.fromCodePoint(point) : match;
    }

    if (lower.startsWith("#")) {
      const point = Number.parseInt(lower.slice(1), 10);
      return point > 0 && point < 0x110000 ? String.fromCodePoint(point) : match;
    }

    return match;
  });
}

function clean(value: string | undefined, max: number): string | null {
  if (!value) return null;

  const text = decodeEntities(value).replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

function attribute(tag: string, name: string): string | undefined {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return match ? (match[1] ?? match[2] ?? match[3]) : undefined;
}

/** Read og:/twitter: tags and <title> from a page. */
export function parseMetadata(html: string, pageUrl: URL): LinkPreview {
  const head = html.slice(0, MAX_BYTES);
  const meta = new Map<string, string>();

  for (const [tag] of head.matchAll(/<meta\b[^>]*>/gi)) {
    const key = (attribute(tag, "property") ?? attribute(tag, "name"))?.toLowerCase();
    const content = attribute(tag, "content");

    if (key && content !== undefined && !meta.has(key)) {
      meta.set(key, content);
    }
  }

  const titleTag = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];

  let imageUrl: string | null = null;
  const rawImage = meta.get("og:image") ?? meta.get("og:image:url") ?? meta.get("twitter:image");

  if (rawImage) {
    try {
      const resolved = new URL(decodeEntities(rawImage), pageUrl);

      if (resolved.protocol === "https:" || resolved.protocol === "http:") {
        imageUrl = resolved.toString().slice(0, 1000);
      }
    } catch {
      imageUrl = null;
    }
  }

  return {
    url: pageUrl.toString(),
    title: clean(meta.get("og:title") ?? meta.get("twitter:title") ?? titleTag, 200),
    description: clean(
      meta.get("og:description") ?? meta.get("twitter:description") ?? meta.get("description"),
      300,
    ),
    imageUrl,
    siteName: clean(meta.get("og:site_name"), 100) ?? pageUrl.hostname.replace(/^www\./, ""),
  };
}
