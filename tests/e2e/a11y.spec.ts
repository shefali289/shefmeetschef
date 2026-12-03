import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Runs with no Supabase env vars: sample recipes, sign-in and settings not set up.
const PAGES = [
  "/",
  "/recipes",
  "/recipes/masala-chai",
  "/privacy",
  "/terms",
  "/disclaimer",
  "/contact",
  "/data-deletion",
  "/sign-in",
  "/settings",
];

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test("no violations on /, /recipes, /recipes/masala-chai, /privacy, /terms, /disclaimer, /contact, /data-deletion, /sign-in and /settings", async ({ page }) => {
  // Reveal respects reduced motion, so content is fully visible (no mid-fade contrast) when axe runs
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const path of PAGES) {
    const res = await page.goto(path);
    expect({ path, status: res?.status() }).toEqual({ path, status: 200 });
    // the page really rendered (an empty page would pass axe)
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveCount(1);
    const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    const violations = results.violations.map((v) => ({
      path,
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
    }));
    expect(violations).toEqual([]);
  }
});

// Task 4 slice C: the page the service worker shows offline.
test("no violations on /offline", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const res = await page.goto("/offline");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveCount(1);
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const violations = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    nodes: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
  }));
  expect(violations).toEqual([]);
});

// Task 4 slice B: the public remix and challenge lists (not set up without Supabase).
test("no violations on /remixes and /challenges", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const path of ["/remixes", "/challenges"]) {
    const res = await page.goto(path);
    expect({ path, status: res?.status() }).toEqual({ path, status: 200 });
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveCount(1);
    const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    const violations = results.violations.map((v) => ({
      path,
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
    }));
    expect(violations).toEqual([]);
  }
});
