import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { GeminiError, type DraftRecipe } from "./gemini-parser";
import type { InstagramPost } from "./instagram";
import { importKey, parseImportKeys, runImport, type ImportDeps } from "./run-import";

const ig = (id: string): InstagramPost => ({
  instagram_id: id,
  caption: `Recipe ${id}`,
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
    fetchInstagram: async () => [ig("1"), ig("2"), ig("3")],
    parseCaption: vi.fn(async (c: string) => draft(c)),
    existingIds: async () => ({ instagram: new Set<string>(), youtube: new Set<string>(), slugs: new Set<string>() }),
    saveDraft: vi.fn(async () => {}),
    recordSkip: vi.fn(async () => {}),
    maxParses: 1,
    ...over,
  } satisfies ImportDeps;
}

describe("runImport tryLast", () => {
  it("parses posts that failed earlier in this Import all after the others", async () => {
    const d = deps({ tryLast: ["instagram:1"] });
    await runImport(d);
    expect(d.parseCaption).toHaveBeenCalledWith("Recipe 2");
  });

  it("still tries them once nothing else is waiting", async () => {
    const d = deps({ fetchInstagram: async () => [ig("1")], tryLast: ["instagram:1"] });
    await runImport(d);
    expect(d.parseCaption).toHaveBeenCalledWith("Recipe 1");
  });

  it("reports the keys of posts that failed", async () => {
    const d = deps({
      parseCaption: vi.fn(async () => {
        throw new GeminiError("The operation was aborted due to timeout");
      }),
    });
    const s = await runImport(d);
    expect(s.failed.map(importKey)).toEqual(["instagram:1"]);
  });
});

describe("parseImportKeys", () => {
  it("keeps well-formed keys and drops anything else", () => {
    expect(
      parseImportKeys(["instagram:18126271063940708", "youtube:dQw4w9WgXcQ", "x:1", "instagram:", 5, "instagram:a b"]),
    ).toEqual(["instagram:18126271063940708", "youtube:dQw4w9WgXcQ"]);
  });
  it("returns [] for anything that is not a list and caps the length", () => {
    expect(parseImportKeys("instagram:1")).toEqual([]);
    expect(parseImportKeys(undefined)).toEqual([]);
    expect(parseImportKeys(Array.from({ length: 500 }, (_, i) => `instagram:${i}`))).toHaveLength(200);
  });
});
