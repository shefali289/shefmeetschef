// ShefMeetsChef service worker (task 4 slice C). Plain JavaScript, no imports.
// Rules: docs/plans/task-4.md (slice C) and tests/sw/sw.test.ts.
//
// It only ever stores anonymous copies: recipe pages and the app shell are fetched again by the
// worker with credentials "omit", so nothing signed-in (save state, email, signed photo URLs) is
// cached. Private paths, outside recipes (reel-*), RSC data, the API and signed URLs are never cached.

// Bump VERSION on every change to this file, to /offline or to the root layout, so browsers drop
// the old caches (and the old precached /offline page) on activate.
const VERSION = "v1";
const SHELL = `smc-shell-${VERSION}`;
const STATIC = `smc-static-${VERSION}`;
const PAGES = `smc-pages-${VERSION}`;
const IMAGES = `smc-images-${VERSION}`;
const CURRENT = [SHELL, STATIC, PAGES, IMAGES];

const SHELL_URLS = ["/offline", "/manifest.webmanifest", "/icons/192", "/icons/512"];
const MAX_PAGES = 40;
const MAX_STATIC = 150;
const MAX_IMAGES = 50;
// Anonymous copies: no cookies, and never from (or into) the HTTP cache, which may hold a signed-in copy.
const ANON = { credentials: "omit", cache: "no-store" };

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RECIPE_RE = /^\/recipes\/([^/]+)$/;
const SUPABASE_HOST_RE = /^[a-z0-9-]+\.supabase\.co$/;
const PUBLIC_IMAGES_PATH = "/storage/v1/object/public/recipe-images/";

// Bumped by clear-private, so a page fetch that started before the clear never writes after it.
let generation = 0;

/** A Shef recipe slug (outside recipes are "reel-*" and private to their owner). */
function isShefSlug(slug) {
  return typeof slug === "string" && slug.length <= 200 && SLUG_RE.test(slug) && !slug.startsWith("reel-");
}

/** The Shef slug for a same-origin /recipes/<slug> URL, or null. */
function recipeSlug(url) {
  const m = RECIPE_RE.exec(url.pathname);
  return m && isShefSlug(m[1]) ? m[1] : null;
}

function pageUrl(slug) {
  return new URL(`/recipes/${slug}`, self.location.origin).href;
}

function isPublicRecipeImage(url) {
  return (
    url.protocol === "https:" &&
    SUPABASE_HOST_RE.test(url.hostname) &&
    url.pathname.startsWith(PUBLIC_IMAGES_PATH) &&
    url.search === "" &&
    !url.pathname.includes("/object/sign/")
  );
}

function isRsc(request, url) {
  return request.headers.has("rsc") || url.searchParams.has("_rsc");
}

/** A full, plain 200 from this origin (never a redirect, partial or error). */
function cacheable(res) {
  return res.status === 200 && res.type === "basic" && !res.redirected;
}

/** Drops the oldest entries (Cache keys are in insertion order, and put moves an entry to the end). */
async function trim(cache, max) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

/** Fetches the anonymous copy of a Shef recipe page and keeps it (at most MAX_PAGES). */
async function cachePage(slug) {
  if (!isShefSlug(slug)) return;
  const gen = generation;
  const url = pageUrl(slug);
  const res = await fetch(url, ANON);
  const type = res.headers.get("content-type") || "";
  if (!cacheable(res) || !type.startsWith("text/html")) return;
  const cache = await caches.open(PAGES);
  // A clear-private that arrived while this was in flight wins.
  if (gen !== generation) return;
  await cache.put(url, res);
  await trim(cache, MAX_PAGES);
}

/** A saved recipe already kept offline is not fetched again. */
async function keepPage(slug) {
  if (!isShefSlug(slug)) return;
  const cached = await caches.match(pageUrl(slug), { cacheName: PAGES });
  if (!cached) await cachePage(slug);
}

/**
 * The build assets (scripts, CSS, fonts) an HTML page links to, cached so the page can start
 * offline. Best effort: a missing asset never fails the install.
 */
async function precacheAssets(html, cache) {
  const urls = new Set();
  for (const m of html.matchAll(/(?:src|href)="(\/_next\/static\/[^"?#]+)"/g)) {
    urls.add(new URL(m[1], self.location.origin).href);
  }
  await Promise.all(
    [...urls].map(async (url) => {
      try {
        const res = await fetch(url, ANON);
        if (cacheable(res)) await cache.put(url, res);
      } catch {
        // Offline page still shows its text without this asset.
      }
    }),
  );
}

async function clearAll() {
  generation++;
  const names = await caches.keys();
  await Promise.all(names.map((name) => caches.delete(name)));
}

/**
 * The offline page, its build assets, the manifest and icons. The assets go in the shell cache too,
 * which is never trimmed, so filling the static cache cannot break the offline page.
 */
async function precacheShell() {
  const cache = await caches.open(SHELL);
  // Not cache.addAll: that would send cookies, and /offline renders the header.
  await Promise.all(
    SHELL_URLS.map(async (path) => {
      const url = new URL(path, self.location.origin).href;
      const res = await fetch(url, ANON);
      if (!cacheable(res)) throw new TypeError(`precache failed: ${path}`);
      if (path === "/offline") await precacheAssets(await res.clone().text(), cache);
      await cache.put(url, res);
    }),
  );
}

/** After clear-private the shell is gone too; the next online navigation puts it back. */
async function ensureShell() {
  if (!(await caches.has(SHELL))) await precacheShell();
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheShell().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => !CURRENT.includes(n)).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

/** Network first. Offline: the cached recipe copy, then /offline. */
async function navigate(event, url) {
  const slug = url.search === "" ? recipeSlug(url) : null;
  try {
    const res = await fetch(event.request);
    if (slug && res.status === 200) event.waitUntil(cachePage(slug).catch(() => undefined));
    event.waitUntil(ensureShell().catch(() => undefined));
    return res;
  } catch (err) {
    const recipe = recipeSlug(url);
    const cached =
      (recipe && (await caches.match(pageUrl(recipe), { cacheName: PAGES }))) ||
      (await caches.match(new URL("/offline", self.location.origin).href, { cacheName: SHELL }));
    if (cached) return cached;
    throw err;
  }
}

/** Cache first for hashed build assets (scripts, CSS, fonts). */
async function staticAsset(event, url) {
  // Any cache: the shell holds the /offline page's assets.
  const hit = await caches.match(url.href);
  if (hit) return hit;
  const res = await fetch(url.href, { credentials: "omit" });
  if (cacheable(res)) event.waitUntil(store(STATIC, url.href, res.clone(), MAX_STATIC));
  return res;
}

/** Writes to a cache without ever failing the response (e.g. a full storage quota). */
async function store(name, url, res, max) {
  try {
    const cache = await caches.open(name);
    await cache.put(url, res);
    await trim(cache, max);
  } catch {
    // The page already has its network response.
  }
}

/** Network first for public recipe images, with the cached copy offline. */
async function recipeImage(event) {
  const request = event.request;
  try {
    const res = await fetch(request);
    // CORS 200 only: opaque responses can hide errors and take a large share of the storage quota.
    if (res.type === "cors" && res.status === 200) {
      event.waitUntil(store(IMAGES, request.url, res.clone(), MAX_IMAGES));
    }
    return res;
  } catch (err) {
    const cached = await caches.match(request.url, { cacheName: IMAGES });
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  if (url.origin !== self.location.origin) {
    if (isPublicRecipeImage(url)) event.respondWith(recipeImage(event));
    return;
  }

  if (isRsc(request, url)) {
    // In-app link to a recipe: keep an anonymous HTML copy (never the RSC payload). Prefetches of
    // links the visitor never opened are skipped.
    const slug = recipeSlug(url);
    const onlyRscQuery = [...url.searchParams.keys()].every((k) => k === "_rsc");
    if (slug && onlyRscQuery && !request.headers.has("next-router-prefetch")) {
      event.waitUntil(cachePage(slug).catch(() => undefined));
    }
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(navigate(event, url));
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) event.respondWith(staticAsset(event, url));
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;
  if (data.type === "cache-recipe" && isShefSlug(data.slug)) {
    event.waitUntil(keepPage(data.slug).catch(() => undefined));
  } else if (data.type === "clear-private") {
    event.waitUntil(clearAll());
  }
});
