import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    // Everything except Next internals, static files and the PWA files (service worker, manifest,
    // icons), the health check and the public story images, which must answer fast, never touch the
    // session and never get Set-Cookie (the story PNGs are cached publicly).
    "/((?!_next/static|_next/image|favicon.ico|sw\\.js$|manifest\\.webmanifest$|icons/|api/health$|(?:recipes|remixes)/[^/]+/story$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|txt|xml)$).*)",
  ],
};
