import type { MetadataRoute } from "next";

/** Web app manifest: makes the chat installable (PWA). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Chat Platform",
    short_name: "Chat",
    description: "Modern real-time communication platform",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0b0f14",
    theme_color: "#0b0f14",
    categories: ["social", "communication"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
