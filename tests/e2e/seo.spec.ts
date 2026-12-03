import { expect, test } from "@playwright/test";
import { LEGAL_PAGES } from "../../src/lib/legal";
import { sampleRecipes } from "../../src/lib/sample-recipes";

// Task 4 slice B. Runs with no Supabase env vars: sample recipes, no challenges.

const PRIVATE = [/\/admin(\/|<|$)/, /\/settings(\/|<|$)/, /\/cookbook(\/|<|$)/, /\/add-reel(\/|<|$)/, /\/sign-in(\/|<|$)/, /\/goodbye(\/|<|$)/, /\/remixes(\/|<|$)/, /\/offline(\/|<|$)/];

test("/robots.txt disallows admin, settings, add-reel and cookbook and names the sitemap", async ({ request }) => {
  const res = await request.get("/robots.txt");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toMatch(/^text\/plain/);
  const text = await res.text();
  for (const path of ["/admin", "/settings", "/add-reel", "/cookbook", "/api/", "/auth/"]) {
    expect(text).toMatch(new RegExp(`^Disallow: ${path.replace(/\//g, "\\/")}\\s*$`, "m"));
  }
  expect(text).toMatch(/^User-Agent: \*\s*$/im);
  expect(text).toMatch(/^Allow: \/\s*$/m);
  expect(text).toMatch(/^Sitemap: https?:\/\/\S+\/sitemap\.xml\s*$/m);
});

test("/sitemap.xml lists the sample recipes and legal pages and no private paths", async ({ request }) => {
  const res = await request.get("/sitemap.xml");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toMatch(/xml/);
  const xml = await res.text();
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  for (const r of sampleRecipes.filter((s) => s.status === "live" && s.source === "shef")) {
    expect(locs).toContain(`/recipes/${r.slug}`);
  }
  for (const p of LEGAL_PAGES) expect(locs).toContain(p.href);
  expect(locs).toContain("/recipes");
  for (const loc of locs) {
    for (const re of PRIVATE) expect({ loc, private: re.test(loc) }).toEqual({ loc, private: false });
  }
});

test("the masala-chai story image is a 1080x1920 PNG", async ({ request }) => {
  const res = await request.get("/recipes/masala-chai/story");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toMatch(/^image\/png/);
  expect(res.headers()["cache-control"] ?? "").toMatch(/public/);
  expect(res.headers()["set-cookie"]).toBeUndefined();
  const buf = await res.body();
  expect(buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true);
  expect({ width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }).toEqual({ width: 1080, height: 1920 });

  // outside or unknown slugs are 404
  expect((await request.get("/recipes/no-such-recipe/story")).status()).toBe(404);
});
