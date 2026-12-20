import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";

import { THEME_SCRIPT } from "@/lib/theme";

import "./globals.css";

/* ============================================================
   FONT SYSTEM
   ============================================================ */

/**
 * Primary application font.
 *
 * Used for:
 * - Navigation
 * - Messages
 * - Buttons
 * - Forms
 * - Headings
 * - General UI
 */
const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

/**
 * Monospace font, for code in messages. Most people never see
 * it: downloaded only when a message uses it.
 */
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  preload: false,
});


/* ============================================================
   APPLICATION METADATA
   ============================================================ */

export const metadata: Metadata = {
  title: "Chat Platform",
  description: "Modern real-time communication platform",
  applicationName: "Chat Platform",
  appleWebApp: {
    capable: true,
    title: "Chat",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
  formatDetection: { telephone: false },
};

/** Phone polish: notch-safe layout, fixed scale like a native app. */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#0b0f14",
  colorScheme: "dark light",
  interactiveWidget: "resizes-content",
};


/**
 * iOS Safari ignores user-scalable=no: stop pinch-zoom (gesture
 * events and two-finger moves) so the app stays at its size.
 */
const ZOOM_LOCK_SCRIPT = `(function () {
  var stop = function (event) { event.preventDefault(); };
  document.addEventListener("gesturestart", stop, { passive: false });
  document.addEventListener("gesturechange", stop, { passive: false });
  document.addEventListener("touchmove", function (event) {
    if (event.touches && event.touches.length > 1) event.preventDefault();
  }, { passive: false });
})();`;

/* ============================================================
   ROOT LAYOUT
   ============================================================ */

/**
 * RootLayout
 *
 * Global layout for the entire web application.
 *
 * Responsibilities:
 * - Loads global CSS
 * - Loads application fonts
 * - Defines HTML language
 * - Provides the root body container
 * - Provides global metadata
 */
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      data-theme="dark"
      // The theme script below changes theme/lang before React loads.
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: ZOOM_LOCK_SCRIPT }} />
      </head>
      <body className="min-h-full antialiased">
        {children}
      </body>
    </html>
  );
}


