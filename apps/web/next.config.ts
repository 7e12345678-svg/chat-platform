import type { NextConfig } from "next";

const isProduction = process.env.NODE_ENV === "production";

const nextConfig: NextConfig = {
  // Automatic memoization: a change (typing, presence, a new
  // message) re-renders only the parts that use it.
  reactCompiler: true,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Production: no framing (clickjacking). In development, mobile
          // simulator extensions show the app in an iframe, so allow it.
          ...(isProduction ? [{ key: "X-Frame-Options", value: "DENY" }] : []),
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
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
