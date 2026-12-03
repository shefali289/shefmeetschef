// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/middleware", () => ({ updateSession: vi.fn() }));

import { config } from "./middleware";

/*
 * Task 4 review (nit 7): the middleware (which calls auth.getUser() and may set cookies) skips the
 * public story PNGs, so they never get Set-Cookie and stay publicly cacheable. Only the exact
 * /recipes/<slug>/story and /remixes/<id>/story paths are skipped.
 */

function matches(path: string): boolean {
  const patterns = (Array.isArray(config.matcher) ? config.matcher : [config.matcher]) as (string | { source: string })[];
  return patterns.some((p) => new RegExp(`^${typeof p === "string" ? p : p.source}$`).test(path));
}

const UUID = "aaaaaaaa-0000-4000-8000-000000000001";

describe("middleware matcher (story images)", () => {
  it("skips /recipes/<slug>/story and /remixes/<id>/story", () => {
    for (const path of ["/recipes/masala-chai/story", `/remixes/${UUID}/story`]) {
      expect({ path, matched: matches(path) }).toEqual({ path, matched: false });
    }
  });

  it("still runs on /remixes/<id>, /recipes/story and /recipes/a/story/x", () => {
    for (const path of [`/remixes/${UUID}`, "/recipes/story", "/recipes/a/story/x", "/recipes/masala-chai", "/remixes"]) {
      expect({ path, matched: matches(path) }).toEqual({ path, matched: true });
    }
  });
});
