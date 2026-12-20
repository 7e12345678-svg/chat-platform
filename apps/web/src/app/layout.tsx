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
 * Monospace font.
 *
 * Used later for:
 * - Code
 * - Technical information
 * - IDs
 * - Developer/admin interfaces
 */
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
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

/** Phone polish: notch-safe layout, no zoom on input focus quirks. */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0b0f14",
  colorScheme: "dark light",
  interactiveWidget: "resizes-content",
};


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
      </head>
      <body className="min-h-full antialiased">
        {children}
      </body>
    </html>
  );
}


