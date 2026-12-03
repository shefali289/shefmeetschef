// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/middleware", () => ({ updateSession: vi.fn() }));

import { config } from "./middleware";

/*
 * Contract: src/middleware.ts config.matcher (a single path pattern). The middleware calls
 * auth.getUser() on every match, so it must skip /sw.js, /manifest.webmanifest, /icons/* and
 * /api/health (these must answer fast, never touch the session, and the worker script must not get
 * Set-Cookie). Pages and other API routes still match.
 */

function matches(path: string): boolean {
  const patterns = (Array.isArray(config.matcher) ? config.matcher : [config.matcher]) as (string | { source: string })[];
  return patterns.some((p) => new RegExp(`^${typeof p === "string" ? p : p.source}$`).test(path));
}

describe("middleware matcher", () => {
  it("the matcher skips sw.js, manifest.webmanifest, /icons/ and /api/health", () => {
    for (const path of ["/sw.js", "/manifest.webmanifest", "/icons/192", "/icons/512", "/api/health"]) {
      expect(matches(path), `${path} skipped`).toBe(false);
    }
    // Everything else that needs the session still runs through it.
    for (const path of ["/", "/recipes", "/recipes/masala-chai", "/settings", "/cookbook", "/admin", "/offline", "/api/ask-shef", "/api/healthcheck", "/auth/callback"]) {
      expect(matches(path), `${path} matched`).toBe(true);
    }
  });
});
