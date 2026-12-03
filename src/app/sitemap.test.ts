// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Challenge, ChallengeList } from "@/lib/challenges/types";
import { LEGAL_PAGES } from "@/lib/legal";
import { sampleRecipes } from "@/lib/sample-recipes";
import type { Recipe } from "@/lib/types";

/*
 * Contract (task 4 slice B): src/app/sitemap.ts default export sitemap(): MetadataRoute.Sitemap
 * (sync or async).
 * - Lists, as absolute URLs on siteUrl() (NEXT_PUBLIC_SITE_URL): home, /recipes, every live Shef
 *   recipe from listRecipes(), /challenges, /challenges/<id> for the current and past challenges
 *   from listChallenges(createPublicSupabaseClient(), ...), and the five LEGAL_PAGES. Nothing else.
 * - Filters again in code: a recipe that is not status "live" and source "shef" is never listed,
 *   even if the loader returns it.
 * - Never lists /remixes, /remixes/<id> or any private page (admin, settings, cookbook, add-reel,
 *   sign-in, goodbye, offline, auth, api).
 * - Cookie-free: never reads the visitor's session (createSupabaseServerClient, cookies()).
 * - Without Supabase: the sample recipes, and no /challenges/<id> pages.
 * - A failed challenge lookup still returns everything else.
 * - Recipe lastModified: updated_at when present, else published_at.
 */

vi.mock("server-only", () => ({}));

const { sessionClient, cookies, publicClient } = vi.hoisted(() => ({
  sessionClient: vi.fn(async () => {
    throw new Error("sitemap must not read the session");
  }),
  cookies: vi.fn(async () => {
    throw new Error("sitemap must not read cookies");
  }),
  publicClient: { marker: "public-anon-client" },
}));

vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: sessionClient }));
vi.mock("next/headers", () => ({ cookies, headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/supabase/public", () => ({
  createPublicSupabaseClient: vi.fn(() =>
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ? publicClient : null,
  ),
}));
vi.mock("@/lib/recipes", async (orig) => {
  const actual = await orig<typeof import("@/lib/recipes")>();
  return { ...actual, listRecipes: vi.fn(actual.listRecipes) };
});
vi.mock("@/lib/challenges/challenges", async (orig) => {
  const actual = await orig<typeof import("@/lib/challenges/challenges")>();
  return { ...actual, listChallenges: vi.fn(actual.listChallenges) };
});

import { listChallenges } from "@/lib/challenges/challenges";
import { listRecipes } from "@/lib/recipes";
import sitemap from "./sitemap";

const SITE = "https://shef.example";
const C1 = "11111111-1111-4111-8111-111111111111";
const C2 = "22222222-2222-4222-8222-222222222222";
const C3 = "33333333-3333-4333-8333-333333333333";

const recipe = (over: Partial<Recipe> & Record<string, unknown>): Recipe =>
  ({ ...sampleRecipes[0], ...over }) as Recipe;

const challenge = (id: string, over: Partial<Challenge> = {}): Challenge => ({
  id,
  title: `Challenge ${id.slice(0, 4)}`,
  description: null,
  startsOn: "2026-11-01",
  endsOn: "2026-11-07",
  baseRecipeId: null,
  baseRecipeSlug: "masala-chai",
  baseRecipeTitle: "Masala Chai",
  winnerRemixId: null,
  winner: null,
  ...over,
});

const LIVE = [
  recipe({ id: "r1", slug: "masala-chai", title: "Masala Chai", published_at: "2026-06-02T08:00:00Z" }),
  recipe({ id: "r2", slug: "vegan-dal-tadka", title: "Vegan Dal Tadka", published_at: "2026-07-05T08:00:00Z" }),
];
const CHALLENGES: ChallengeList = { current: challenge(C1), past: [challenge(C2), challenge(C3)] };

function withSupabase() {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.mocked(listRecipes).mockResolvedValue(LIVE);
  vi.mocked(listChallenges).mockResolvedValue(CHALLENGES);
}

/** The URLs, with the home page written without a trailing slash. */
async function urls(): Promise<string[]> {
  const entries = await sitemap();
  return entries.map((e) => (e.url === `${SITE}/` ? SITE : e.url));
}

const paths = (list: string[]) =>
  list.map((u) => {
    const p = new URL(u).pathname;
    return p === "/" ? "/" : p.replace(/\/+$/, "");
  });

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  const recipes = await vi.importActual<typeof import("@/lib/recipes")>("@/lib/recipes");
  const challenges = await vi.importActual<typeof import("@/lib/challenges/challenges")>("@/lib/challenges/challenges");
  vi.mocked(listRecipes).mockReset().mockImplementation(recipes.listRecipes);
  vi.mocked(listChallenges).mockReset().mockImplementation(challenges.listChallenges);
  sessionClient.mockClear();
  cookies.mockClear();
});

describe("sitemap.xml", () => {
  it("lists home, /recipes, every live Shef recipe, /challenges and each challenge, and the five legal pages as absolute URLs on NEXT_PUBLIC_SITE_URL", async () => {
    withSupabase();
    const list = await urls();
    const expected = [
      SITE,
      `${SITE}/recipes`,
      `${SITE}/recipes/masala-chai`,
      `${SITE}/recipes/vegan-dal-tadka`,
      `${SITE}/challenges`,
      `${SITE}/challenges/${C1}`,
      `${SITE}/challenges/${C2}`,
      `${SITE}/challenges/${C3}`,
      ...LEGAL_PAGES.map((p) => `${SITE}${p.href}`),
    ];
    expect([...list].sort()).toEqual([...expected].sort());
    expect(LEGAL_PAGES).toHaveLength(5);
    // each listed once, every one absolute on the site origin
    expect(new Set(list).size).toBe(list.length);
    for (const u of list) expect(new URL(u).origin).toBe(SITE);
    // challenges are read with the cookie-free public client, never the visitor's session
    expect(vi.mocked(listChallenges).mock.calls[0]?.[0]).toBe(publicClient);
    expect(sessionClient).not.toHaveBeenCalled();
    expect(cookies).not.toHaveBeenCalled();
  });

  it("never lists an outside or draft recipe, even if the loader returns one", async () => {
    withSupabase();
    vi.mocked(listRecipes).mockResolvedValue([
      ...LIVE,
      recipe({ id: "o1", slug: "reel-nanis-dal-abc123", title: "Nani's Dal", source: "outside" }),
      recipe({ id: "d1", slug: "secret-draft-cake", title: "Secret Draft Cake", status: "draft", published_at: null }),
      recipe({ id: "d2", slug: "outside-draft", source: "outside", status: "draft" }),
    ]);
    const list = await urls();
    expect(list).toContain(`${SITE}/recipes/masala-chai`);
    const joined = list.join("\n");
    expect(joined).not.toContain("reel-nanis-dal-abc123");
    expect(joined).not.toContain("secret-draft-cake");
    expect(joined).not.toContain("outside-draft");
  });

  it("never lists /remixes, /remixes/<id>, /admin, /settings, /cookbook, /add-reel, /sign-in or /goodbye", async () => {
    withSupabase();
    // a winner remix id must not leak in as a /remixes/<id> page
    vi.mocked(listChallenges).mockResolvedValue({
      current: challenge(C1),
      past: [
        challenge(C2, {
          winnerRemixId: "44444444-4444-4444-8444-444444444444",
          winner: { remixId: "44444444-4444-4444-8444-444444444444", authorName: "Priya", photoUrl: "https://abc.supabase.co/x.jpg?token=t" },
        }),
      ],
    });
    const list = paths(await urls());
    // the public pages are there (so this check is not passing on an empty sitemap)
    expect(list).toEqual(expect.arrayContaining(["/", "/recipes", "/recipes/masala-chai", "/challenges", `/challenges/${C2}`]));
    const forbidden = [/^\/remixes(\/|$)/, /^\/admin(\/|$)/, /^\/settings(\/|$)/, /^\/cookbook(\/|$)/, /^\/add-reel(\/|$)/, /^\/sign-in(\/|$)/, /^\/goodbye(\/|$)/, /^\/offline(\/|$)/, /^\/auth(\/|$)/, /^\/api(\/|$)/];
    for (const p of list) {
      for (const re of forbidden) expect({ path: p, private: re.test(p) }).toEqual({ path: p, private: false });
    }
    // no signed URL or token ever ends up in the sitemap
    expect((await urls()).join("\n")).not.toMatch(/token=|supabase\.co/);
  });

  it("without Supabase uses the sample recipes and skips challenge pages", async () => {
    const list = paths(await urls());
    for (const r of sampleRecipes.filter((s) => s.status === "live" && s.source === "shef")) {
      expect(list).toContain(`/recipes/${r.slug}`);
    }
    expect(list).toContain("/");
    expect(list).toContain("/recipes");
    for (const p of LEGAL_PAGES) expect(list).toContain(p.href);
    expect(list.filter((p) => /^\/challenges\/.+/.test(p))).toEqual([]);
    expect(sessionClient).not.toHaveBeenCalled();
  });

  it("a failed challenge lookup still returns the rest", async () => {
    withSupabase();
    vi.mocked(listChallenges).mockRejectedValue(new Error("challenges table is down"));
    const list = paths(await urls());
    expect(list).toEqual(expect.arrayContaining(["/", "/recipes", "/recipes/masala-chai", "/recipes/vegan-dal-tadka", ...LEGAL_PAGES.map((p) => p.href)]));
    expect(list.filter((p) => /^\/challenges\/.+/.test(p))).toEqual([]);
  });

  it("lastModified comes from updated_at or published_at", async () => {
    withSupabase();
    vi.mocked(listRecipes).mockResolvedValue([
      recipe({ id: "r1", slug: "masala-chai", published_at: "2026-06-02T08:00:00Z", updated_at: "2026-11-20T10:30:00Z" }),
      recipe({ id: "r2", slug: "vegan-dal-tadka", published_at: "2026-07-05T08:00:00Z" }),
      recipe({ id: "r3", slug: "butter-chicken-pasta", published_at: null }),
    ]);
    const entries = await sitemap();
    const at = (slug: string) => {
      const e = entries.find((x) => x.url === `${SITE}/recipes/${slug}`);
      expect(e, slug).toBeDefined();
      return e!.lastModified === undefined ? undefined : new Date(e!.lastModified).toISOString();
    };
    expect(at("masala-chai")).toBe("2026-11-20T10:30:00.000Z");
    expect(at("vegan-dal-tadka")).toBe("2026-07-05T08:00:00.000Z");
    expect(at("butter-chicken-pasta")).toBeUndefined();
  });

  /* ---------- edge cases ---------- */

  it("edge: a bad NEXT_PUBLIC_SITE_URL falls back to siteUrl()'s default, never a javascript: or relative URL", async () => {
    withSupabase();
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "javascript:alert(1)");
    const entries = await sitemap();
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) expect(new URL(e.url).protocol).toMatch(/^https?:$/);
  });
});
