import { expect, test, type Page } from "@playwright/test";

/*
 * PWA flows on the production build with no Supabase keys (sample recipes).
 * playwright.config.ts blocks service workers by default so they never leak between tests; this file
 * opts back in. Contract: the worker is registered from the root layout in production, claims the
 * page on activate, caches the anonymous copy of each Shef recipe page that is opened, and serves
 * /offline for anything else when there is no network.
 */
test.use({ serviceWorkers: "allow" });

const RECIPE = "/recipes/masala-chai";
const UNVISITED = "/recipes/vegan-dal-tadka";

/** Waits until the service worker is active and controls this page. */
async function waitForWorker(page: Page) {
  await expect
    .poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())), {
      message: "a service worker is registered for this page",
      timeout: 15000,
    })
    .toBe(true);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) {
    await page.reload();
  }
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 15000 }).toBe(true);
}

/** Every URL in every CacheStorage cache, as pathnames for same-origin entries. */
async function cachedUrls(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const out: string[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const req of await cache.keys()) {
        const u = new URL(req.url);
        out.push(u.origin === location.origin ? u.pathname + u.search : u.href);
      }
    }
    return out;
  });
}

test("the manifest is linked and served as JSON", async ({ page, request }) => {
  await page.goto("/");
  const href = await page.locator('link[rel="manifest"]').first().getAttribute("href");
  expect(href).toBeTruthy();
  const res = await request.get(href!);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toMatch(/application\/(manifest\+)?json/);
  const json = await res.json();
  expect(json.name).toBe("ShefMeetsChef");
  expect(json.start_url).toBe("/");
  expect(json.display).toBe("standalone");
  await expect(page.locator('meta[name="theme-color"]')).toHaveCount(1);
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);

  const sw = await request.get("/sw.js");
  expect(sw.status()).toBe(200);
  expect(sw.headers()["cache-control"]).toMatch(/no-cache/);
});

test("a recipe opened online opens offline", async ({ page, context }) => {
  await page.goto("/");
  await waitForWorker(page);
  await page.goto(RECIPE);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/masala chai/i);
  await expect.poll(() => cachedUrls(page), { timeout: 15000 }).toContain(RECIPE);

  await context.setOffline(true);
  try {
    await page.goto(RECIPE);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/masala chai/i);
    await expect(page.getByRole("heading", { name: /ingredients/i })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});

test("an unvisited page offline shows the offline page", async ({ page, context }) => {
  await page.goto("/");
  await waitForWorker(page);
  await expect.poll(() => cachedUrls(page), { timeout: 15000 }).toContain("/offline");

  await context.setOffline(true);
  try {
    await page.goto(UNVISITED);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/offline/i);
    await expect(page.getByRole("link", { name: /recipes/i }).first()).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});

test("/settings is never in the cache", async ({ page, context }) => {
  await page.goto("/");
  await waitForWorker(page);
  await page.goto("/settings");
  await page.goto(RECIPE);
  await expect.poll(() => cachedUrls(page), { timeout: 15000 }).toContain(RECIPE);
  const urls = await cachedUrls(page);
  expect(urls.filter((u) => u.startsWith("/settings"))).toEqual([]);

  await context.setOffline(true);
  try {
    await page.goto("/settings");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/offline/i);
  } finally {
    await context.setOffline(false);
  }
});
