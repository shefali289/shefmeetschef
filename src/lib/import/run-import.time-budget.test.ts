import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { DraftRecipe } from "./gemini-parser";
import type { InstagramPost } from "./instagram";
import { IMPORT_TIME_BUDGET_MS, runImport, type ImportDeps } from "./run-import";

const ig = (id: string): InstagramPost => ({
  instagram_id: id,
  caption: `Recipe ${id}\n1 cup rice`,
  permalink: `https://www.instagram.com/reel/${id}/`,
  thumbnail_url: null,
  media_type: "VIDEO",
  timestamp: "2026-10-01T10:00:00+0000",
});
const draft = (title: string): DraftRecipe => ({
  title,
  description: null,
  ingredients: [{ qty: 1, unit: "cup", item: "rice", note: null }],
  steps: [{ text: "Cook it." }],
  base_servings: 2,
  prep_minutes: null,
  cook_minutes: null,
  cuisine: null,
  diet_tags: [],
  allergens: [],
  categories: [],
});

function deps(over: Partial<ImportDeps> = {}) {
  return {
    fetchInstagram: async () => [ig("a"), ig("b"), ig("c")],
    parseCaption: vi.fn(async (c: string) => draft(c.split("\n")[0])),
    existingIds: async () => ({ instagram: new Set<string>(), youtube: new Set<string>(), slugs: new Set<string>() }),
    saveDraft: vi.fn(async () => {}),
    recordSkip: vi.fn(async () => {}),
    maxParses: 3,
    ...over,
  } satisfies ImportDeps;
}

describe("runImport time budget", () => {
  it("keeps the default budget well inside Netlify's 30 second limit", () => {
    expect(IMPORT_TIME_BUDGET_MS).toBeLessThanOrEqual(8_000);
  });

  it("starts no new parse once the budget is spent and counts the rest as remaining", async () => {
    let t = 0;
    const d = deps({
      timeBudgetMs: 10_000,
      now: () => t,
      parseCaption: vi.fn(async (c: string) => {
        t += 6_000; // each Gemini call takes 6 s
        return draft(c.split("\n")[0]);
      }),
    });
    const summary = await runImport(d);
    // 0 s: parse a (-> 6 s), 6 s: parse b (-> 12 s), 12 s: over budget, stop.
    expect(d.parseCaption).toHaveBeenCalledTimes(2);
    expect(summary.imported).toBe(2);
    expect(summary.remaining).toBe(1);
  });

  it("parses nothing when fetching already used the budget", async () => {
    let t = 0;
    const d = deps({
      timeBudgetMs: 10_000,
      now: () => t,
      fetchInstagram: async () => {
        t += 11_000;
        return [ig("a"), ig("b")];
      },
    });
    const summary = await runImport(d);
    expect(d.parseCaption).not.toHaveBeenCalled();
    expect(summary.remaining).toBe(2);
  });

  it("parses up to maxParses when there is time", async () => {
    const d = deps({ now: () => 0 });
    const summary = await runImport(d);
    expect(d.parseCaption).toHaveBeenCalledTimes(3);
    expect(summary.remaining).toBe(0);
  });
});

describe("Gemini caption timeout", () => {
  it("gives one call at least 16 seconds while budget plus one call stays under 25 seconds", async () => {
    const { GEMINI_PARSE_TIMEOUT_MS } = await import("./gemini-parser");
    expect(GEMINI_PARSE_TIMEOUT_MS).toBeGreaterThanOrEqual(16_000);
    expect(IMPORT_TIME_BUDGET_MS + GEMINI_PARSE_TIMEOUT_MS).toBeLessThanOrEqual(25_000);
  });
});
