import { expect, test } from "@playwright/test";

// Runs with no Supabase env vars and no CONTACT_EMAIL: the site serves sample recipes and sign-in
// is not set up.
const LEGAL: [RegExp, string][] = [
  [/privacy/i, "/privacy"],
  [/terms/i, "/terms"],
  [/disclaimer/i, "/disclaimer"],
  [/contact/i, "/contact"],
  [/data deletion/i, "/data-deletion"],
];

test("footer links reach each legal page by keyboard", async ({ page }) => {
  for (const [name, href] of LEGAL) {
    await page.goto("/");
    const link = page.getByRole("contentinfo").getByRole("link", { name }).and(page.locator(`a[href="${href}"]`));
    await expect(link).toHaveCount(1);

    let reached = false;
    for (let i = 0; i < 120 && !reached; i++) {
      await page.keyboard.press("Tab");
      reached = await link.evaluate((el) => el === document.activeElement);
    }
    expect({ href, reached }).toEqual({ href, reached: true });
    const box = await link.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);

    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByText(/Draft, not yet reviewed/)).toBeVisible();
  }
});

test("/contact shows no email address without CONTACT_EMAIL", async ({ page }) => {
  await page.goto("/contact");
  await expect(page.locator('a[href^="mailto:"]')).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("main").getByRole("link", { name: /instagram/i }).first()).toBeVisible();
});

test("/settings shows not set up yet without Supabase", async ({ page }) => {
  const res = await page.goto("/settings");
  expect(res?.status()).toBe(200);
  await expect(page.getByText(/not set up yet/i)).toBeVisible();
  // not configured is not the same as signed out: no bounce to sign-in
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  // no Settings link in the header when sign-in is not set up
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /settings/i })).toHaveCount(0);
});

test("/settings/export is not found without Supabase", async ({ request }) => {
  const res = await request.get("/settings/export", { maxRedirects: 0 });
  expect(res.status()).toBe(404);
});
