import type { NextConfig } from "next";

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
          { key: "X-Frame-Options", value: "DENY" },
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
