import { expect, test } from "@playwright/test";

// Task 4 slice D. Runs with no keys at all: no Supabase, Sentry, Cloudflare analytics or Turnstile.

const THIRD_PARTY = [
  /static\.cloudflareinsights\.com/,
  /cloudflareinsights\.com\/cdn-cgi\/rum/,
  /challenges\.cloudflare\.com/,
  /\.ingest\.(?:[a-z]+\.)?sentry\.io/,
  /sentry\.io\/api\//,
  /browser\.sentry-cdn\.com/,
];

test("/api/health returns ok", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toMatch(/no-store/);
  expect(await res.json()).toEqual({ status: "ok" });
  expect(res.headers()["set-cookie"]).toBeUndefined();

  const head = await request.head("/api/health");
  expect(head.status()).toBe(200);
});

test("no analytics, Sentry ingest or Turnstile requests without keys", async ({ page }) => {
  const seen: string[] = [];
  page.on("request", (req) => {
    if (THIRD_PARTY.some((re) => re.test(req.url()))) seen.push(req.url());
  });
  for (const path of ["/", "/recipes", "/recipes/masala-chai", "/privacy", "/sign-in"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
  // a browser error with no DSN goes nowhere either
  await page.evaluate(() => setTimeout(() => { throw new Error("e2e test error"); }, 0));
  await page.waitForTimeout(300);
  expect(seen).toEqual([]);
  expect(await page.locator('script[src*="cloudflareinsights"], script[src*="challenges.cloudflare.com"]').count()).toBe(0);
});

test("sign-in still shows not set up yet", async ({ page }) => {
  await page.goto("/sign-in");
  await expect(page.getByText(/sign-in is not set up yet/i)).toBeVisible();
  await expect(page.locator('input[name="cf-turnstile-response"]')).toHaveCount(0);
});
