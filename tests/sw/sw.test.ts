// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadWorker, navigation, ORIGIN, PUBLIC_IMAGE, subresource, SUPABASE, type Worker } from "./harness";

/*
 * Contract: public/sw.js, plain JavaScript, no imports, runs in a ServiceWorkerGlobalScope.
 * - Versioned cache names (each contains a version token like "v1").
 * - install: precaches /offline and the app shell (/manifest.webmanifest, /icons/192, /icons/512).
 *   Every precache fetch is made with credentials: "omit" (cache.addAll would send cookies, so it
 *   must not be used for same-origin URLs).
 * - activate: deletes every cache that is not one of this version's caches.
 * - fetch: handles only GET over http(s).
 *   - Same-origin /_next/static/* (scripts, CSS, fonts) is cache-first. On a miss it fetches its own
 *     copy with credentials: "omit" and caches that.
 *   - Navigations are network-first: online, the page gets the browser's own response. Offline it
 *     falls back to the cached copy of that recipe page, then to the cached /offline page.
 *   - Recipe pages /recipes/<shef slug> (SLUG_RE, not reel-*): the worker fetches its own copy with
 *     credentials: "omit" and stores only that copy, never the response the browser received.
 *     At most 40 recipe pages are kept; the oldest is dropped first.
 *   - Never cached: /admin, /settings, /api/, /auth/, /sign-in, /cookbook, /add-reel, /goodbye,
 *     /recipes/<slug>/remix, /recipes/reel-*, RSC requests (RSC header or _rsc query), non-GET,
 *     non-200 responses, opaque responses other than public recipe images, cross-origin requests
 *     except https://<project>.supabase.co/storage/v1/object/public/recipe-images/*, and any URL with
 *     /object/sign/ or a token= query (including one wrapped in /_next/image?url=...).
 *   - Never cached: any same-origin response that came from a request carrying cookies.
 * - message { type: "cache-recipe", slug } caches /recipes/<slug> (anonymous copy) only for a valid
 *   Shef slug; anything else is ignored without a fetch.
 * - message { type: "clear-private" } deletes every cache.
 */

const PRIVATE_PATHS = [
  "/admin",
  "/admin/remixes",
  "/settings",
  "/settings/",
  "/settings/export",
  "/api/health",
  "/api/ask-shef",
  "/auth/callback?code=abc&next=%2Fcookbook",
  "/auth/sign-out",
  "/sign-in",
  "/sign-in?next=%2Fcookbook",
  "/cookbook",
  "/cookbook?folder=f0000000-0000-4000-8000-000000000001",
  "/add-reel",
  "/goodbye",
  "/recipes/masala-chai/remix",
  "/recipes/masala-chai/remix/",
  "/recipes/%2E%2E/settings",
];

const PRIVATE_RE =
  /^\/(admin|settings|sign-in|cookbook|add-reel|goodbye)(\/|$)|^\/(api|auth)(\/|$)|^\/recipes\/[^/]+\/remix(\/|$)/;
const isPrivate = (pathname: string) => PRIVATE_RE.test(pathname);

const isRecipePage = (pathname: string) => /^\/recipes\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(pathname);

let sw: Worker;
let workers: Worker[] = [];

function fresh(opts?: Parameters<typeof loadWorker>[0]) {
  const w = loadWorker(opts);
  workers.push(w);
  return w;
}

beforeEach(() => {
  workers = [];
});

/** Rules that must hold after every test, whatever it did. */
afterEach(async () => {
  for (const w of workers) {
    for (const e of await w.entries()) {
      const u = new URL(e.url);
      const decoded = decodeURIComponent(e.url);
      // Never a response from a cookie-bearing request.
      if (u.origin === ORIGIN) expect(e.body.startsWith("COOKIE"), `cached a cookie-bearing response: ${e.url}`).toBe(false);
      // Never RSC data.
      expect(e.body.endsWith(" RSC"), `cached RSC data: ${e.url}`).toBe(false);
      expect(u.searchParams.has("_rsc"), `cached an _rsc URL: ${e.url}`).toBe(false);
      expect(e.headers.get("content-type") ?? "", `cached RSC data: ${e.url}`).not.toMatch(/text\/x-component/);
      // Never a signed URL.
      expect(decoded, `cached a signed URL: ${e.url}`).not.toMatch(/\/object\/sign\/|[?&]token=/);
      // Never a private path or an outside recipe.
      if (u.origin === ORIGIN) {
        expect(isPrivate(u.pathname), `cached a private path: ${e.url}`).toBe(false);
        expect(u.pathname, `cached an outside recipe: ${e.url}`).not.toMatch(/^\/recipes\/reel-/);
      }
    }
  }
});

describe("public/sw.js", () => {
  it("install precaches /offline and the app shell", async () => {
    sw = fresh();
    await sw.install();
    const offline = await sw.cachedFor("/offline");
    expect(offline, "/offline is precached").toBeDefined();
    expect(offline!.body).toMatch(/^ANON GET/);
    for (const path of ["/manifest.webmanifest", "/icons/192", "/icons/512"]) {
      expect(await sw.cachedFor(path), `${path} is precached`).toBeDefined();
    }
    // The precache never carries cookies: /offline is rendered with the header, which can hold the email.
    const precacheFetches = sw.fetchLog.filter((f) => new URL(f.url).origin === ORIGIN);
    expect(precacheFetches.length).toBeGreaterThan(0);
    for (const f of precacheFetches) expect(f.credentials, f.url).toBe("omit");
    for (const name of await sw.cacheNames()) expect(name, "cache names are versioned").toMatch(/v\d+/);
  });

  it("activate deletes caches from older versions", async () => {
    sw = fresh({
      seedCaches: {
        "shefmeetschef-v0": { "/recipes/masala-chai": "COOKIE old copy from v0" },
        "smc-pages-v0": { "/recipes/vegan-dal-tadka": "ANON old" },
        "pages-old": { "/settings": "COOKIE private" },
      },
    });
    await sw.install();
    const current = (await sw.cacheNames()).filter((n) => !["shefmeetschef-v0", "smc-pages-v0", "pages-old"].includes(n));
    expect(current.length, "install creates this version's caches").toBeGreaterThan(0);
    await sw.activate();
    const after = await sw.cacheNames();
    expect(after).not.toContain("shefmeetschef-v0");
    expect(after).not.toContain("smc-pages-v0");
    expect(after).not.toContain("pages-old");
    for (const name of current) expect(after, `${name} survives activate`).toContain(name);
    expect(await sw.cachedFor("/offline")).toBeDefined();
  });

  it("never caches /admin, /settings, /api/, /auth/, /sign-in, /cookbook, /add-reel, /goodbye or /recipes/<slug>/remix", async () => {
    sw = fresh();
    await sw.start();
    for (const path of PRIVATE_PATHS) {
      await sw.fetchEvent(navigation(path));
      await sw.fetchEvent(subresource(path));
    }
    // Control: a public recipe in the same session is cached.
    await sw.fetchEvent(navigation("/recipes/masala-chai"));
    expect(await sw.cachedFor("/recipes/masala-chai"), "control: a public recipe is cached").toBeDefined();

    const paths = (await sw.cachedPaths()).filter((p) => p.startsWith("/"));
    for (const p of paths) expect(isPrivate(new URL(p, ORIGIN).pathname), `cached ${p}`).toBe(false);
    // It never even fetches an anonymous copy of a private page.
    const anonPrivate = sw.fetchLog.filter((f) => f.credentials === "omit" && isPrivate(new URL(f.url).pathname));
    expect(anonPrivate.map((f) => f.url)).toEqual([]);
  });

  it("never caches /recipes/reel-* outside recipes", async () => {
    sw = fresh();
    await sw.start();
    const reels = ["/recipes/reel-my-butter-chicken-abc123", "/recipes/reel-x", "/recipes/reel-paneer-tikka-9f8e7d"];
    for (const path of reels) {
      await sw.fetchEvent(navigation(path));
      await sw.fetchEvent(subresource(path));
    }
    await sw.message({ type: "cache-recipe", slug: "reel-my-butter-chicken-abc123" });
    await sw.fetchEvent(navigation("/recipes/masala-chai"));
    expect(await sw.cachedFor("/recipes/masala-chai"), "control: a Shef recipe is cached").toBeDefined();

    expect((await sw.cachedPaths()).filter((p) => p.startsWith("/recipes/reel-"))).toEqual([]);
    expect(sw.fetchLog.filter((f) => f.credentials === "omit" && f.url.includes("/recipes/reel-"))).toEqual([]);
  });

  it("never caches cross-origin requests except public recipe-images, and never a signed storage URL", async () => {
    sw = fresh();
    await sw.start();
    const notCached = [
      `${SUPABASE}/storage/v1/object/sign/remix-photos/u1/photo.jpg?token=eyJhbGciOi`,
      `${SUPABASE}/storage/v1/object/sign/recipe-images/masala-chai/cover.jpg?token=abc`,
      `${SUPABASE}/storage/v1/object/public/recipe-images/masala-chai/cover.jpg?token=abc`,
      `${SUPABASE}/storage/v1/object/public/remix-photos/u1/photo.jpg`,
      `${SUPABASE}/storage/v1/object/authenticated/recipe-images/x.jpg`,
      `${SUPABASE}/storage/v1/render/image/sign/remix-photos/u1/photo.jpg?token=abc&width=300`,
      `${SUPABASE}/rest/v1/recipes?select=*`,
      `${SUPABASE}/auth/v1/user`,
      "http://abcdefghijklmnop.supabase.co/storage/v1/object/public/recipe-images/x.jpg",
      "https://supabase.co.evil.example/storage/v1/object/public/recipe-images/x.jpg",
      "https://evil.example/storage/v1/object/public/recipe-images/x.jpg",
      "https://evil.example/x.supabase.co/storage/v1/object/public/recipe-images/x.jpg",
      "https://i.ytimg.com/vi/abc/hqdefault.jpg",
      "https://www.instagram.com/p/abc/",
      "https://generativelanguage.googleapis.com/v1beta/models/gemini:generateContent",
      "https://challenges.cloudflare.com/turnstile/v0/api.js",
    ];
    for (const url of notCached) {
      await sw.fetchEvent(subresource(url, { mode: "no-cors", destination: "image" }));
      await sw.fetchEvent(subresource(url, { mode: "cors" }));
    }
    // Same-origin wrappers around a signed URL (next/image) are not cached either.
    const signed = `${SUPABASE}/storage/v1/object/sign/remix-photos/u1/photo.jpg?token=eyJhbGciOi`;
    await sw.fetchEvent(subresource(`/_next/image?url=${encodeURIComponent(signed)}&w=640&q=75`, { destination: "image" }));
    await sw.fetchEvent(navigation("/recipes/masala-chai?token=abc"));

    // CHANGED IN TASK 4 REVIEW: only a CORS 200 public recipe image is cached; an opaque one is not.
    await sw.fetchEvent(subresource(PUBLIC_IMAGE, { mode: "no-cors", destination: "image" }));
    expect(await sw.cachedPaths(), "an opaque public recipe image is not cached").not.toContain(PUBLIC_IMAGE);
    // Control: the public recipe image (a CORS 200 <img crossorigin> response) is cached.
    await sw.fetchEvent(subresource(PUBLIC_IMAGE, { mode: "cors", destination: "image" }));
    const cached = await sw.cachedPaths();
    expect(cached, "control: the public recipe image is cached").toContain(PUBLIC_IMAGE);

    for (const url of notCached) expect(cached, url).not.toContain(url);
    const crossOrigin = cached.filter((p) => !p.startsWith("/"));
    expect(crossOrigin).toEqual([PUBLIC_IMAGE]);
    for (const p of cached) expect(decodeURIComponent(p)).not.toMatch(/\/object\/sign\/|[?&]token=/);
  });

  it("never caches non-GET, RSC or _rsc requests, or non-200 responses", async () => {
    sw = fresh();
    await sw.start();
    // Server actions POST to the page URL.
    await sw.fetchEvent(navigation("/recipes/masala-chai", { method: "POST", headers: { "next-action": "abc" } }));
    await sw.fetchEvent(subresource("/recipes/masala-chai", { method: "POST", headers: { "next-action": "abc" } }));
    await sw.fetchEvent(subresource("/_next/static/chunks/app.js", { method: "HEAD" }));
    expect(await sw.cachedFor("/recipes/masala-chai"), "POST caches nothing").toBeUndefined();
    expect(await sw.cachedFor("/_next/static/chunks/app.js"), "HEAD caches nothing").toBeUndefined();

    // RSC data from client-side navigation.
    await sw.fetchEvent(subresource("/recipes/vegan-dal-tadka", { headers: { RSC: "1", "Next-Router-State-Tree": "%5B%5D" } }));
    await sw.fetchEvent(subresource("/recipes/vegan-dal-tadka?_rsc=1a2b3", { headers: { RSC: "1" } }));
    await sw.fetchEvent(subresource("/recipes/butter-chicken-pasta?_rsc=1a2b3"));

    // Non-200 responses.
    sw.reply("/recipes/gone", { status: 404 });
    sw.reply("/recipes/broken", { status: 500 });
    sw.reply("/recipes/moved", { status: 302, headers: { location: "/recipes" } });
    sw.reply("/_next/static/chunks/missing.js", { status: 404 });
    sw.reply("/_next/static/chunks/partial.js", { status: 206 });
    sw.reply("/_next/static/chunks/nocontent.js", { status: 204 });
    for (const p of ["/recipes/gone", "/recipes/broken", "/recipes/moved"]) await sw.fetchEvent(navigation(p));
    for (const p of ["/_next/static/chunks/missing.js", "/_next/static/chunks/partial.js", "/_next/static/chunks/nocontent.js"]) {
      await sw.fetchEvent(subresource(p, { destination: "script" }));
    }
    await sw.message({ type: "cache-recipe", slug: "gone" });

    // Control: a normal GET navigation is cached.
    await sw.fetchEvent(navigation("/recipes/masala-chai"));
    expect(await sw.cachedFor("/recipes/masala-chai"), "control: a GET recipe page is cached").toBeDefined();

    for (const e of await sw.entries()) expect(e.status, e.url).toBe(e.type === "opaque" ? 0 : 200);
    const paths = await sw.cachedPaths();
    for (const p of ["/recipes/gone", "/recipes/broken", "/recipes/moved", "/_next/static/chunks/missing.js", "/_next/static/chunks/partial.js", "/_next/static/chunks/nocontent.js"]) {
      expect(paths.some((c) => c.split("?")[0] === p), p).toBe(false);
    }
    expect(paths.some((p) => p.includes("_rsc"))).toBe(false);
  });

  it("a recipe page is fetched again with credentials omit and only that anonymous copy is cached", async () => {
    sw = fresh();
    await sw.start();
    const { response } = await sw.fetchEvent(navigation("/recipes/masala-chai"));
    // Online, the page gets its own (signed-in) response, not the anonymous copy.
    expect(response).not.toBeNull();
    expect(await response!.text()).toMatch(/^COOKIE GET https:\/\/shefmeetschef\.test\/recipes\/masala-chai/);

    const anon = sw.fetchLog.filter((f) => f.url === `${ORIGIN}/recipes/masala-chai` && f.credentials === "omit");
    expect(anon.length, "the worker fetched its own copy with credentials omit").toBeGreaterThanOrEqual(1);
    expect(anon.every((f) => f.method === "GET" && !f.rsc)).toBe(true);

    const entry = await sw.cachedFor("/recipes/masala-chai");
    expect(entry).toBeDefined();
    expect(entry!.body).toMatch(/^ANON GET/);
    const recipeEntries = (await sw.entries()).filter((e) => new URL(e.url).pathname === "/recipes/masala-chai");
    expect(recipeEntries.every((e) => e.body.startsWith("ANON"))).toBe(true);
  });

  it("navigations are network-first and fall back to the cached recipe, then /offline", async () => {
    sw = fresh();
    await sw.start();
    await sw.fetchEvent(navigation("/recipes/masala-chai"));
    expect(await sw.cachedFor("/recipes/masala-chai")).toBeDefined();

    // Online again: the network wins over the cached copy.
    const again = await sw.fetchEvent(navigation("/recipes/masala-chai"));
    expect(await again.response!.text()).toMatch(/^COOKIE GET .*\/recipes\/masala-chai #/);

    sw.setOnline(false);
    const recipe = await sw.fetchEvent(navigation("/recipes/masala-chai"));
    expect(recipe.response, "offline: the cached recipe is served").not.toBeNull();
    expect(await recipe.response!.text()).toMatch(/^ANON GET .*\/recipes\/masala-chai/);

    const offlineBody = (await sw.cachedFor("/offline"))!.body;
    for (const path of ["/recipes/vegan-dal-tadka", "/settings", "/cookbook", "/recipes/reel-my-curry-abc123"]) {
      const res = await sw.fetchEvent(navigation(path));
      expect(res.response, `${path} offline shows /offline`).not.toBeNull();
      expect(await res.response!.text(), path).toBe(offlineBody);
    }
  });

  it("/_next/static is cache-first", async () => {
    sw = fresh();
    await sw.start();
    const assets = [
      { path: "/_next/static/chunks/app/page-abc123.js", destination: "script" },
      { path: "/_next/static/css/app-def456.css", destination: "style" },
      { path: "/_next/static/media/nunito-latin.woff2", destination: "font" },
    ];
    for (const a of assets) {
      const first = await sw.fetchEvent(subresource(a.path, { destination: a.destination }));
      expect(first.response, a.path).not.toBeNull();
      const firstBody = await first.response!.text();
      expect(await sw.cachedFor(a.path), `${a.path} is cached`).toBeDefined();
      const networkCalls = () => sw.fetchLog.filter((f) => new URL(f.url).pathname === a.path).length;
      const before = networkCalls();

      const second = await sw.fetchEvent(subresource(a.path, { destination: a.destination }));
      expect(second.handled, `${a.path} is answered by the worker`).toBe(true);
      expect(await second.response!.text()).toBe((await sw.cachedFor(a.path))!.body);
      expect(networkCalls(), `${a.path} second load does not touch the network`).toBe(before);
      expect(firstBody.length).toBeGreaterThan(0);
    }
    sw.setOnline(false);
    const offline = await sw.fetchEvent(subresource(assets[0].path, { destination: "script" }));
    expect(offline.response).not.toBeNull();
  });

  it("keeps at most 40 recipe pages, dropping the oldest", async () => {
    sw = fresh();
    await sw.start();
    const recipePages = async () => (await sw.cachedPaths()).filter((p) => p.startsWith("/") && isRecipePage(new URL(p, ORIGIN).pathname));

    for (let i = 1; i <= 40; i++) await sw.fetchEvent(navigation(`/recipes/dish-${i}`));
    expect(await recipePages()).toHaveLength(40);

    // Opening dish-1 again makes it the newest, so dish-2 is the oldest now.
    await sw.fetchEvent(navigation("/recipes/dish-1"));
    for (let i = 41; i <= 45; i++) await sw.fetchEvent(navigation(`/recipes/dish-${i}`));

    const kept = await recipePages();
    expect(kept).toHaveLength(40);
    for (let i = 2; i <= 6; i++) expect(await sw.cachedFor(`/recipes/dish-${i}`), `dish-${i} dropped`).toBeUndefined();
    expect(await sw.cachedFor("/recipes/dish-1"), "dish-1 was opened again").toBeDefined();
    for (let i = 7; i <= 45; i++) expect(await sw.cachedFor(`/recipes/dish-${i}`), `dish-${i} kept`).toBeDefined();
    // The cap only counts recipe pages: the precached offline page stays.
    expect(await sw.cachedFor("/offline")).toBeDefined();
  });

  it("cache-recipe caches only a valid Shef recipe path", async () => {
    sw = fresh();
    await sw.start();
    const bad: unknown[] = [
      { type: "cache-recipe", slug: "reel-my-curry-abc123" },
      { type: "cache-recipe", slug: "../settings" },
      { type: "cache-recipe", slug: "..%2Fsettings" },
      { type: "cache-recipe", slug: "masala-chai/remix" },
      { type: "cache-recipe", slug: "/admin" },
      { type: "cache-recipe", slug: "Masala-Chai" },
      { type: "cache-recipe", slug: "masala chai" },
      { type: "cache-recipe", slug: "masala-chai?x=1" },
      { type: "cache-recipe", slug: "masala-chai#x" },
      { type: "cache-recipe", slug: "https://evil.example/x" },
      { type: "cache-recipe", slug: "-masala" },
      { type: "cache-recipe", slug: "" },
      { type: "cache-recipe", slug: 42 },
      { type: "cache-recipe", slug: null },
      { type: "cache-recipe", slug: ["masala-chai"] },
      { type: "cache-recipe" },
      { type: "cache-recipe", url: "/settings" },
      { type: "cache-url", url: "/settings" },
      "cache-recipe",
      null,
    ];
    for (const data of bad) await sw.message(data);
    expect(sw.fetchLog.map((f) => f.url), "invalid messages fetch nothing").toEqual([]);
    expect((await sw.cachedPaths()).filter((p) => p.startsWith("/recipes"))).toEqual([]);

    await sw.message({ type: "cache-recipe", slug: "masala-chai" });
    const entry = await sw.cachedFor("/recipes/masala-chai");
    expect(entry, "a valid Shef slug is cached").toBeDefined();
    expect(entry!.body).toMatch(/^ANON GET/);
    expect(sw.fetchLog.every((f) => f.credentials === "omit")).toBe(true);

    // Saved recipes share the cap: many messages never keep more than 40 pages.
    for (let i = 1; i <= 45; i++) await sw.message({ type: "cache-recipe", slug: `saved-${i}` });
    const pages = (await sw.cachedPaths()).filter((p) => p.startsWith("/recipes/"));
    expect(pages.length).toBeLessThanOrEqual(40);
    expect(await sw.cachedFor("/recipes/saved-45"), "the newest saved recipe is kept").toBeDefined();
  });

  it("clear-private empties every cache", async () => {
    sw = fresh();
    await sw.start();
    await sw.fetchEvent(navigation("/recipes/masala-chai"));
    await sw.fetchEvent(subresource("/_next/static/chunks/app.js", { destination: "script" }));
    await sw.fetchEvent(subresource(PUBLIC_IMAGE, { mode: "no-cors", destination: "image" }));
    expect((await sw.entries()).length, "control: something was cached").toBeGreaterThan(2);

    await sw.message({ type: "clear-private" });
    expect(await sw.cacheNames()).toEqual([]);
  });
});
