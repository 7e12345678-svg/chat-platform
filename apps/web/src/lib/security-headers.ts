/* ============================================================
 * SECURITY HEADERS
 *
 * Sent with every page and API response (next.config.ts).
 *
 * - The browser features the app uses (calls: camera, mic and
 *   screen share; location messages; the share sheet) stay
 *   allowed for the app itself and are off for anything it
 *   embeds. Everything else is off.
 * - Production only: HTTPS for a year (HSTS) and no framing by
 *   other sites. In development, mobile simulator extensions
 *   show the app in an iframe, so framing stays allowed there.
 * - The policy adds no script rules: plugins, <base> and form
 *   posts to other sites are blocked, which needs no nonce.
 * ============================================================ */

export interface Header {
  key: string;
  value: string;
}

export const PERMISSIONS_POLICY = [
  "camera=(self)",
  "microphone=(self)",
  "display-capture=(self)",
  "geolocation=(self)",
  "web-share=(self)",
  "clipboard-write=(self)",
  "fullscreen=(self)",
  "autoplay=(self)",
  "payment=()",
  "usb=()",
  "serial=()",
  "bluetooth=()",
  "hid=()",
  "midi=()",
  "magnetometer=()",
  "gyroscope=()",
  "accelerometer=()",
  "browsing-topics=()",
].join(", ");

export function contentSecurityPolicy(isProduction: boolean): string {
  return [
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    ...(isProduction ? ["frame-ancestors 'none'"] : []),
  ].join("; ");
}

export function securityHeaders(isProduction: boolean): Header[] {
  return [
    { key: "X-Content-Type-Options", value: "nosniff" },
    ...(isProduction
      ? [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ]
      : []),
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: PERMISSIONS_POLICY },
    { key: "Content-Security-Policy", value: contentSecurityPolicy(isProduction) },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  ];
}
