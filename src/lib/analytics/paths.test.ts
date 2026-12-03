import { describe, expect, it } from "vitest";
import { LEGAL_PAGES } from "@/lib/legal";
import { isTrackedPath } from "./paths";

/*
 * Task 4 slice D contract (src/lib/analytics/paths.ts, client-safe):
 *   isTrackedPath(pathname) is an allow-list. True only for public pages: /, /recipes, a Shef
 *   recipe /recipes/<slug> (not reel-*), /remixes, /remixes/<uuid>, /challenges,
 *   /challenges/<uuid> and the five legal pages. A trailing slash is allowed. Everything else,
 *   including unknown paths, is false.
 */

const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("analytics paths", () => {
  it("tracks /, /recipes, Shef recipe pages, /remixes, /remixes/<id>, /challenges, challenge pages and the legal pages", () => {
    const tracked = [
      "/",
      "/recipes",
      "/recipes/",
      "/recipes/masala-chai",
      "/recipes/butter-chicken-2",
      "/remixes",
      `/remixes/${UUID}`,
      "/challenges",
      `/challenges/${UUID}`,
      ...LEGAL_PAGES.map((p) => p.href),
    ];
    expect(LEGAL_PAGES.map((p) => p.href)).toEqual(["/privacy", "/terms", "/disclaimer", "/contact", "/data-deletion"]);
    for (const path of tracked) expect({ path, tracked: isTrackedPath(path) }).toEqual({ path, tracked: true });
  });

  it("never tracks /admin, /settings, /cookbook, /add-reel, /sign-in, /auth, /recipes/<slug>/remix, /recipes/reel-*, /offline or /goodbye", () => {
    const private_ = [
      "/admin",
      "/admin/",
      "/admin/recipes/11111111-1111-4111-8111-111111111111",
      "/admin/remixes",
      "/settings",
      "/cookbook",
      "/cookbook/folder-1",
      "/add-reel",
      "/sign-in",
      "/auth/callback",
      "/auth/sign-out",
      "/recipes/masala-chai/remix",
      "/recipes/reel-nanis-butter-chicken",
      "/recipes/reel-x/remix",
      "/offline",
      "/goodbye",
      // and anything else that is not on the allow-list
      "/api/health",
      "/recipes/masala-chai/story",
      "/remixes/not-a-uuid",
      `/remixes/${UUID}/story`,
      "/challenges/new",
      "/unknown-page",
      "/recipes/../admin",
      "/recipes/Masala Chai",
      "",
      "admin",
      "//evil.example/recipes",
    ];
    for (const path of private_) expect({ path, tracked: isTrackedPath(path) }).toEqual({ path, tracked: false });
  });
});
