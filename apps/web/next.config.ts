import path from "node:path";

import type { NextConfig } from "next";

// With the file extension: Node loads this config natively (ESM).
import { securityHeaders } from "./src/lib/security-headers.ts";

const isProduction = process.env.NODE_ENV === "production";

// This app's folder. Next loads this file as native ESM (no
// __dirname there; it runs from the app's folder) or, on older
// Node, as CommonJS (where __dirname is set and import.meta would
// not parse).
const appDir = typeof __dirname === "string" ? __dirname : process.cwd();

const nextConfig: NextConfig = {
  // Automatic memoization: a change (typing, presence, a new
  // message) re-renders only the parts that use it.
  reactCompiler: true,
  // The monorepo root (pnpm-lock.yaml, pnpm-workspace.yaml). Next
  // finds it on its own; naming it stops a warning when another
  // pnpm workspace sits above the repository on a computer.
  turbopack: {
    root: path.resolve(appDir, "../.."),
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders(isProduction),
      },
      {
        // The service worker must never be cached, so updates apply.
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          // The worker's own fetches follow this policy: it loads photos
          // from Supabase Storage (cache-first), so allow that origin.
          {
            key: "Content-Security-Policy",
            value: "default-src 'self'; script-src 'self'; connect-src 'self' https://*.supabase.co",
          },
        ],
      },
    ];
  },
  images: {
    // A new profile photo always gets a new address, so browsers
    // may keep one for a month (the default is 4 hours).
    minimumCacheTTL: 31 * 24 * 60 * 60,
    // Profile photos from the public Supabase "avatars" bucket.
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/public/avatars/**",
      },
    ],
  },
};

export default nextConfig;
