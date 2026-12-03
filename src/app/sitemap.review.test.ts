// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { LEGAL_PAGES } from "@/lib/legal";

/*
 * Task 4 review (nit 12): if listRecipes throws (Supabase down), the sitemap still returns its
 * static entries (home, /recipes, /challenges and the legal pages) instead of failing.
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/public", () => ({ createPublicSupabaseClient: vi.fn(() => ({ marker: "public" })) }));
vi.mock("@/lib/recipes", async (orig) => ({
  ...(await orig<typeof import("@/lib/recipes")>()),
  listRecipes: vi.fn(async () => {
    throw new Error("Could not load recipes: connection refused");
  }),
}));
vi.mock("@/lib/challenges/challenges", () => ({
  listChallenges: vi.fn(async () => ({ current: null, past: [] })),
}));

import sitemap from "./sitemap";

const SITE = "https://shef.example";
afterEach(() => vi.unstubAllEnvs());

describe("sitemap (review)", () => {
  it("returns the static entries when listRecipes throws", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
    const entries = await sitemap();
    const paths = entries.map((e) => {
      const p = new URL(e.url).pathname;
      return p === "/" ? "/" : p.replace(/\/+$/, "");
    });
    expect(paths).toEqual(expect.arrayContaining(["/", "/recipes", "/challenges", ...LEGAL_PAGES.map((p) => p.href)]));
    expect(paths.filter((p) => p.startsWith("/recipes/"))).toEqual([]);
  });
});
