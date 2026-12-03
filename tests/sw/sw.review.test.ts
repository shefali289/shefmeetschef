// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadWorker, navigation, ORIGIN, PUBLIC_IMAGE, subresource, type Worker } from "./harness";

/*
 * Review follow-ups for public/sw.js (task 4 slice C). Same harness as sw.test.ts.
 *
 * The harness does not expose the worker's global scope, so this file wraps node:vm.createContext
 * to keep a handle on each sandbox. Through it a test can swap the worker's `fetch` (to record the
 * RequestInit or to hold a response back) and `caches` (to hold back caches.open), and reach the
 * fake Cache prototype (to make cache.put reject like a full quota).
 *
 * Contract added by the review:
 * - After clear-private (every cache gone, shell included), the next successful online navigation
 *   precaches /offline again, so the offline fallback recovers.
 * - A failed cache write (cache.put rejects, e.g. QuotaExceededError) never turns a network success
 *   into a failure: /_next/static and public recipe images still get the network response.
 * - cache-recipe for a page already in the pages cache makes no fetch.
 * - RSC requests: an in-app RSC request (RSC header, ?_rsc=<id> only) for /recipes/<shef slug> with no
 *   next-router-prefetch header stores an anonymous HTML copy (credentials omit), never the RSC body.
 *   A prefetch (next-router-prefetch: 1), any extra query key, /recipes/reel-* and
 *   /recipes/<slug>/remix make no worker fetch at all.
 * - The build assets the /offline page links to are precached in the same cache as /offline (the
 *   shell, never trimmed), so filling the static cache never evicts them.
 * - A clear-private that arrives while a cache-recipe is still in flight (fetch or caches.open
 *   pending) means the late result is never stored.
 * - Every anonymous page/shell fetch (credentials "omit") also uses cache: "no-store", so the HTTP
 *   cache can never hand back a copy fetched with cookies.
 * - Cross-origin public recipe images are cached only when res.type === "cors" and status 200; an
 *   opaque (no-cors) or a 404 response is not cached.
 */

type Sandbox = Record<string, unknown>;

const { contexts } = vi.hoisted(() => ({ contexts: [] as Record<string, unknown>[] }));

vi.mock("node:vm", async (orig) => {
  const real = await orig<typeof import("node:vm")>();
  const createContext = ((sandbox: Record<string, unknown>, ...rest: unknown[]) => {
    const ctx = (real.createContext as (...a: unknown[]) => Record<string, unknown>)(sandbox, ...rest);
    contexts.push(ctx);
    return ctx;
  }) as typeof real.createContext;
  return { ...real, createContext, default: { ...real, createContext } };
});

interface Loaded {
  sw: Worker;
  ctx: Sandbox;
}

function fresh(): Loaded {
  const sw = loadWorker();
  const ctx = contexts[contexts.length - 1];
  if (!ctx) throw new Error("could not capture the worker sandbox");
  return { sw, ctx };
}

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return new URL(input, ORIGIN).href;
  if (input instanceof URL) return input.href;
  return new URL(input.url, ORIGIN).href;
}

/** Worker-made fetches (not the browser's own pass-through fetch). */
const workerFetches = (sw: Worker, pred: (u: URL) => boolean = () => true) =>
  sw.fetchLog.filter((f) => f.by === "worker" && pred(new URL(f.url)));

/** The name of the cache that holds /offline. */
async function shellCacheName(sw: Worker): Promise<string> {
  const offline = await sw.cachedFor("/offline");
  if (!offline) throw new Error("/offline is not cached");
  return offline.cacheName;
}

const ticks = async (n = 20) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("public/sw.js (review follow-ups)", () => {
  it("after clear-private, the next online navigation precaches /offline again", async () => {
    const { sw } = fresh();
    await sw.start();
    await sw.fetchEvent(navigation("/recipes/masala-chai"));
    await sw.message({ type: "clear-private" });
    expect(await sw.cacheNames(), "control: clear-private emptied every cache").toEqual([]);

    const res = await sw.fetchEvent(navigation("/"));
    expect(res.response, "the navigation itself still succeeds").not.toBeNull();

    const offline = await sw.cachedFor("/offline");
    expect(offline, "/offline is precached again after the next online navigation").toBeDefined();
    expect(offline!.body, "the re-precached /offline is an anonymous copy").toMatch(/^ANON GET/);

    // And the fallback works again.
    sw.setOnline(false);
    const unvisited = await sw.fetchEvent(navigation("/recipes/never-opened"));
    expect(unvisited.response, "offline: an unvisited page shows /offline again").not.toBeNull();
    expect(await unvisited.response!.text()).toBe(offline!.body);
  });

  /** Makes every fake cache.put reject, like a full storage quota. */
  async function failCacheWrites(sw: Worker, ctx: Sandbox) {
    const storage = ctx.caches as { open(name: string): Promise<object> };
    const anyCache = await storage.open((await sw.cacheNames())[0]);
    const proto = Object.getPrototypeOf(anyCache) as { put: (...a: unknown[]) => Promise<void> };
    vi.spyOn(proto, "put").mockImplementation(() =>
      Promise.reject(new DOMException("The quota has been exceeded.", "QuotaExceededError")),
    );
  }

  it("a failed cache write still returns the network response for /_next/static", async () => {
    const { sw, ctx } = fresh();
    await sw.start();
    await failCacheWrites(sw, ctx);
    const js = await sw.fetchEvent(subresource("/_next/static/chunks/app/page-quota.js", { destination: "script" }));
    expect(js.response, "the network response is returned despite the failed put").not.toBeNull();
    expect(js.response!.status).toBe(200);
    expect(await js.response!.text()).toMatch(/^ANON GET .*page-quota\.js/);
  });

  it("a failed cache write still returns the network response for a public recipe image", async () => {
    const { sw, ctx } = fresh();
    await sw.start();
    await failCacheWrites(sw, ctx);
    const img = await sw.fetchEvent(subresource(PUBLIC_IMAGE, { mode: "cors", destination: "image" }));
    expect(img.response, "the network response is returned despite the failed put").not.toBeNull();
    expect(img.response!.status).toBe(200);
    expect(await img.response!.text()).toContain(PUBLIC_IMAGE);
  });

  it("a cache-recipe message for a page already in the pages cache makes no fetch", async () => {
    const { sw } = fresh();
    await sw.start();
    await sw.message({ type: "cache-recipe", slug: "masala-chai" });
    expect(await sw.cachedFor("/recipes/masala-chai"), "control: the first message caches the page").toBeDefined();
    sw.fetchLog.length = 0;

    await sw.message({ type: "cache-recipe", slug: "masala-chai" });
    expect(sw.fetchLog.map((f) => f.url), "already cached: no fetch").toEqual([]);
    expect(await sw.cachedFor("/recipes/masala-chai")).toBeDefined();
  });

  describe("RSC requests", () => {
    it("an in-app RSC request to /recipes/<slug> stores an anonymous HTML copy and never the RSC body", async () => {
      const { sw } = fresh();
      await sw.start();
      const res = await sw.fetchEvent(
        subresource("/recipes/masala-chai?_rsc=x", { headers: { RSC: "1", "Next-Router-State-Tree": "%5B%5D" } }),
      );
      expect(res.handled, "the RSC request itself is left to the browser").toBe(false);

      const anon = workerFetches(sw, (u) => u.pathname === "/recipes/masala-chai");
      expect(anon.length, "the worker fetched its own copy").toBeGreaterThanOrEqual(1);
      for (const f of anon) {
        expect(f.credentials).toBe("omit");
        expect(f.rsc, "the worker's copy is a plain HTML request").toBe(false);
        expect(f.url).toBe(`${ORIGIN}/recipes/masala-chai`);
      }

      const entry = await sw.cachedFor("/recipes/masala-chai");
      expect(entry).toBeDefined();
      expect(entry!.body).toMatch(/^ANON GET /);
      expect(entry!.body.endsWith(" RSC")).toBe(false);
      expect(entry!.headers.get("content-type") ?? "").toMatch(/^text\/html/);
      for (const e of await sw.entries()) {
        expect(new URL(e.url).searchParams.has("_rsc"), e.url).toBe(false);
        expect(e.body.endsWith(" RSC"), e.url).toBe(false);
      }
    });

    it("an RSC prefetch (next-router-prefetch: 1) makes no credentials-omit fetch", async () => {
      const { sw } = fresh();
      await sw.start();
      await sw.fetchEvent(
        subresource("/recipes/masala-chai?_rsc=x", { headers: { RSC: "1", "Next-Router-Prefetch": "1" } }),
      );
      expect(sw.fetchLog.filter((f) => f.credentials === "omit").map((f) => f.url)).toEqual([]);
      expect(await sw.cachedFor("/recipes/masala-chai")).toBeUndefined();
    });

    it("an RSC request with another query key (?_rsc=x&foo=1) makes no worker fetch", async () => {
      const { sw } = fresh();
      await sw.start();
      await sw.fetchEvent(subresource("/recipes/masala-chai?_rsc=x&foo=1", { headers: { RSC: "1" } }));
      expect(workerFetches(sw).map((f) => f.url)).toEqual([]);
      expect(await sw.cachedFor("/recipes/masala-chai")).toBeUndefined();
    });

    it("RSC requests to /recipes/reel-x and /recipes/x/remix make no worker fetch", async () => {
      const { sw } = fresh();
      await sw.start();
      for (const path of ["/recipes/reel-x?_rsc=x", "/recipes/x/remix?_rsc=x", "/recipes/reel-x", "/recipes/x/remix"]) {
        await sw.fetchEvent(subresource(path, { headers: { RSC: "1" } }));
      }
      expect(workerFetches(sw).map((f) => f.url)).toEqual([]);
      expect((await sw.cachedPaths()).filter((p) => p.startsWith("/recipes/"))).toEqual([]);
    });
  });

  it("assets precached for /offline go in the shell cache, so trimming the static cache never evicts them", async () => {
    const { sw } = fresh();
    const offlineAssets = ["/_next/static/chunks/offline-abc123.js", "/_next/static/css/offline-def456.css"];
    sw.reply("/offline", {
      body: `<html><head><link rel="stylesheet" href="${offlineAssets[1]}"></head><body><script src="${offlineAssets[0]}"></script></body></html>`,
    });
    await sw.start();
    const shell = await shellCacheName(sw);
    for (const path of offlineAssets) {
      const e = await sw.cachedFor(path);
      expect(e, `${path} is precached`).toBeDefined();
      expect(e!.cacheName, `${path} is in the shell cache with /offline`).toBe(shell);
    }

    // Fill the static cache well past any cap.
    for (let i = 0; i < 220; i++) {
      await sw.fetchEvent(subresource(`/_next/static/chunks/filler-${i}.js`, { destination: "script" }));
    }
    for (const path of offlineAssets) {
      expect(await sw.cachedFor(path), `${path} survives static-cache trimming`).toBeDefined();
    }
  });

  describe("clear-private during a pending cache-recipe", () => {
    it("a cache-recipe whose fetch is still pending when clear-private arrives is not stored", async () => {
      const { sw, ctx } = fresh();
      await sw.start();
      const realFetch = ctx.fetch as FetchFn;
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      ctx.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        if (new URL(urlOf(input)).pathname.startsWith("/recipes/")) await gate;
        return realFetch(input, init);
      };

      const pending = sw.message({ type: "cache-recipe", slug: "masala-chai" });
      await ticks();
      await sw.message({ type: "clear-private" });
      release();
      await pending;
      await ticks();
      expect(await sw.cachedFor("/recipes/masala-chai"), "the late page is not stored").toBeUndefined();
    });

    it("a cache-recipe whose caches.open is still pending when clear-private arrives is not stored", async () => {
      const { sw, ctx } = fresh();
      await sw.start();
      const storage = ctx.caches as Record<string, (...a: unknown[]) => Promise<unknown>>;
      const realOpen = storage.open.bind(storage);
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let armed = true;
      // Hold back every caches.open the worker makes while armed (clear-private uses keys/delete).
      ctx.caches = new Proxy(storage, {
        get(target, prop, receiver) {
          if (prop === "open") {
            return async (name: string) => {
              if (armed) await gate;
              return realOpen(name);
            };
          }
          const v = Reflect.get(target, prop, receiver);
          return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      });

      const pending = sw.message({ type: "cache-recipe", slug: "masala-chai" });
      await ticks();
      await sw.message({ type: "clear-private" });
      armed = false;
      release();
      await pending;
      await ticks();
      expect(await sw.cachedFor("/recipes/masala-chai"), "the late page is not stored").toBeUndefined();
    });
  });

  it("the credentials-omit page and shell fetches also use cache: no-store", async () => {
    const { sw, ctx } = fresh();
    const realFetch = ctx.fetch as FetchFn;
    const seen: { url: string; credentials: string; cache: string }[] = [];
    ctx.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : null;
      seen.push({
        url: urlOf(input),
        credentials: String(init?.credentials ?? req?.credentials ?? "same-origin"),
        cache: String(init?.cache ?? req?.cache ?? "default"),
      });
      return realFetch(input, init);
    };

    await sw.start(); // precaches /offline, manifest and icons
    await sw.fetchEvent(navigation("/recipes/masala-chai"));
    await sw.message({ type: "cache-recipe", slug: "vegan-dal-tadka" });
    await sw.fetchEvent(subresource("/recipes/butter-chicken-pasta?_rsc=x", { headers: { RSC: "1" } }));

    const anon = seen.filter((f) => f.credentials === "omit" && !new URL(f.url).pathname.startsWith("/_next/static/"));
    const paths = anon.map((f) => new URL(f.url).pathname);
    for (const p of ["/offline", "/recipes/masala-chai", "/recipes/vegan-dal-tadka", "/recipes/butter-chicken-pasta"]) {
      expect(paths, `control: ${p} was fetched anonymously`).toContain(p);
    }
    for (const f of anon) expect(f.cache, `${f.url} uses cache: no-store`).toBe("no-store");
  });

  describe("cross-origin public recipe images", () => {
    it("an opaque (no-cors) recipe image response is not cached", async () => {
      const { sw } = fresh();
      await sw.start();
      const res = await sw.fetchEvent(subresource(PUBLIC_IMAGE, { mode: "no-cors", destination: "image" }));
      expect(res.response, "the image still loads").not.toBeNull();
      expect((await sw.cachedPaths()).filter((p) => !p.startsWith("/"))).toEqual([]);
    });

    it("a 404 cors recipe image response is not cached", async () => {
      const { sw } = fresh();
      await sw.start();
      sw.reply(PUBLIC_IMAGE, { status: 404 });
      await sw.fetchEvent(subresource(PUBLIC_IMAGE, { mode: "cors", destination: "image" }));
      expect((await sw.cachedPaths()).filter((p) => !p.startsWith("/"))).toEqual([]);
    });

    it("a 200 cors recipe image response is cached", async () => {
      const { sw } = fresh();
      await sw.start();
      await sw.fetchEvent(subresource(PUBLIC_IMAGE, { mode: "cors", destination: "image" }));
      const e = (await sw.entries()).find((x) => x.url === PUBLIC_IMAGE);
      expect(e, "control: a cors 200 image is cached").toBeDefined();
      expect(e!.type).toBe("cors");
      expect(e!.status).toBe(200);
    });
  });
});
