// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import robots from "./robots";

/*
 * Contract (task 4 slice B): src/app/robots.ts default export robots(): MetadataRoute.Robots.
 * - One rule for every user agent ("*"): allow "/", disallow /admin, /settings, /add-reel,
 *   /cookbook, /api/ and /auth/. Nothing public is disallowed.
 * - sitemap: <siteUrl()>/sitemap.xml (NEXT_PUBLIC_SITE_URL).
 * Robots rules are only a hint; RLS and the server checks are the real protection.
 */

const SITE = "https://shef.example";

type Rule = { userAgent?: string | string[]; allow?: string | string[]; disallow?: string | string[] };
const list = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

function starRule(): Rule {
  const r = robots();
  const rules = (Array.isArray(r.rules) ? r.rules : [r.rules]) as Rule[];
  const star = rules.filter((x) => list(x.userAgent).includes("*"));
  expect(star).toHaveLength(1);
  return star[0];
}

afterEach(() => vi.unstubAllEnvs());

describe("robots.txt", () => {
  it("disallows /admin, /settings, /add-reel, /cookbook, /api/ and /auth/", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
    const disallow = list(starRule().disallow);
    for (const path of ["/admin", "/settings", "/add-reel", "/cookbook", "/api/", "/auth/"]) {
      expect(disallow).toContain(path);
    }
  });

  it("allows everything else and names the sitemap on NEXT_PUBLIC_SITE_URL", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
    const rule = starRule();
    expect(list(rule.allow)).toContain("/");
    const disallow = list(rule.disallow);
    // public pages stay crawlable
    for (const path of ["/", "/recipes", "/recipes/masala-chai", "/challenges", "/privacy", "/recipes/masala-chai/story"]) {
      const blocked = disallow.some((d) => d === path || (d.endsWith("/") ? path.startsWith(d) : path === d || path.startsWith(`${d}/`)));
      expect({ path, blocked }).toEqual({ path, blocked: false });
    }
    expect(disallow).not.toContain("/");
    const r = robots();
    expect(list(r.sitemap)).toEqual([`${SITE}/sitemap.xml`]);
  });
});
