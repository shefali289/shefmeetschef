import type { MetadataRoute } from "next";
import { COCOA, CREAM } from "@/lib/pwa/brand";

/** Served by Next at /manifest.webmanifest and linked from every page. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    // A stable identity for the installed app, even if start_url changes later.
    id: "/",
    name: "ShefMeetsChef",
    short_name: "ShefChef",
    description: "Indian, fusion and everyday recipes from Shef, a home cook in New Zealand.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    theme_color: COCOA,
    background_color: CREAM,
    icons: [
      { src: "/icons/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/512", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
