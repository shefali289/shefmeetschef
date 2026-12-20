import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { DraftValidationError, parseCaption, resetGeminiModelCache, type DraftRecipe } from "./gemini-parser";

/*
 * Real Gemini replies are messier than the schema: reels list ingredients but say "method in the
 * video", amounts come back as 0 or "to taste", steps as plain strings. A draft is reviewed by
 * Shef before publishing, so the parser keeps whatever is usable instead of failing the post.
 */
const BASE = {
  has_recipe: true,
  title: "Paneer Tikka",
  description: "Smoky air fryer paneer.",
  ingredients: [
    { qty: 200, unit: "g", item: "paneer", note: null },
    { qty: 2, unit: "tbsp", item: "yoghurt", note: null },
  ],
  steps: [{ text: "Marinate." }, { text: "Air fry 10 minutes." }],
  base_servings: 2,
  prep_minutes: 10,
  cook_minutes: 10,
  cuisine: "indian",
  diet_tags: [],
  allergens: [],
  categories: [],
};

const reply = (output: unknown) =>
  vi.fn(
    async () =>
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] } }] }), {
        status: 200,
      }),
  );
const parse = (output: unknown) =>
  parseCaption("caption", { apiKey: "k", model: "gemini-test", fetch: reply(output) as unknown as typeof fetch });
const draft = async (output: unknown) => {
  const r = await parse(output);
  if ("noRecipe" in r) throw new Error("expected a draft");
  return r as DraftRecipe;
};

beforeEach(() => resetGeminiModelCache());

describe("parseCaption keeps usable drafts", () => {
  it("accepts a recipe with ingredients but no steps (method in the video)", async () => {
    const d = await draft({ ...BASE, steps: [] });
    expect(d.steps).toEqual([]);
    expect(d.ingredients).toHaveLength(2);
    const { steps: _s, ...noSteps } = BASE;
    expect((await draft(noSteps)).steps).toEqual([]);
  });

  it("accepts a recipe with steps but no ingredient list", async () => {
    const d = await draft({ ...BASE, ingredients: [] });
    expect(d.ingredients).toEqual([]);
    expect(d.steps).toHaveLength(2);
  });

  it("treats a reply with neither ingredients nor steps as no recipe", async () => {
    await expect(parse({ ...BASE, ingredients: [], steps: [] })).resolves.toEqual({ noRecipe: true });
  });

  it("turns zero, negative or non-numeric amounts into no amount", async () => {
    const d = await draft({
      ...BASE,
      ingredients: [
        { qty: 0, unit: null, item: "salt", note: null },
        { qty: -1, unit: "tsp", item: "chilli", note: null },
        { qty: "to taste", unit: null, item: "pepper", note: null },
        { qty: "1.5", unit: "cup", item: "rice", note: null },
      ],
    });
    expect(d.ingredients.map((i) => i.qty)).toEqual([null, null, null, 1.5]);
    expect(d.ingredients[2].note).toBe("to taste");
  });

  it("drops ingredients and steps that are blank, and accepts steps as plain strings", async () => {
    const d = await draft({
      ...BASE,
      ingredients: [{ qty: 1, unit: null, item: "  ", note: null }, ...BASE.ingredients, { nonsense: true }],
      steps: ["Marinate.", { text: "" }, { text: "Air fry." }, 42],
    });
    expect(d.ingredients.map((i) => i.item)).toEqual(["paneer", "yoghurt"]);
    expect(d.steps).toEqual([{ text: "Marinate." }, { text: "Air fry." }]);
  });

  it("accepts numbers sent as strings for servings and minutes, and ignores bad ones", async () => {
    const d = await draft({ ...BASE, base_servings: "4", prep_minutes: "15", cook_minutes: "about 20" });
    expect(d.base_servings).toBe(4);
    expect(d.prep_minutes).toBe(15);
    expect(d.cook_minutes).toBeNull();
  });

  it("accepts tags given as a single string or null", async () => {
    const d = await draft({ ...BASE, diet_tags: "vegetarian", allergens: null, categories: undefined });
    expect(d.diet_tags).toEqual(["vegetarian"]);
    expect(d.allergens).toEqual([]);
  });

  it("still fails without a title, and names the field", async () => {
    const err = await parse({ ...BASE, title: "  " }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DraftValidationError);
    expect((err as Error).message).toContain("title");
  });
});

describe("parseCaption accepts other reply shapes", () => {
  it("reads ingredients given as plain lines", async () => {
    const d = await draft({ ...BASE, ingredients: ["200 g paneer", "2 tbsp yoghurt", "  "] });
    expect(d.ingredients).toEqual([
      { qty: null, unit: null, item: "200 g paneer", note: null },
      { qty: null, unit: null, item: "2 tbsp yoghurt", note: null },
    ]);
  });

  it("reads common other field names (name, quantity, amount, instruction)", async () => {
    const d = await draft({
      ...BASE,
      ingredients: [
        { name: "paneer", quantity: 200, unit: "g" },
        { ingredient: "salt", amount: "to taste" },
      ],
      steps: [{ instruction: "Marinate." }, { step: "Air fry." }, { description: "Serve." }],
    });
    expect(d.ingredients).toEqual([
      { qty: 200, unit: "g", item: "paneer", note: null },
      { qty: null, unit: null, item: "salt", note: "to taste" },
    ]);
    expect(d.steps.map((s) => s.text)).toEqual(["Marinate.", "Air fry.", "Serve."]);
  });

  it("reads other list names (instructions, method)", async () => {
    const { steps: _s, ...noSteps } = BASE;
    expect((await draft({ ...noSteps, instructions: ["Mix.", "Bake."] })).steps).toHaveLength(2);
    expect((await draft({ ...noSteps, method: "Mix everything and bake." })).steps).toEqual([
      { text: "Mix everything and bake." },
    ]);
  });

  it("unwraps a reply nested under recipe or sent as a one-item list", async () => {
    expect((await draft({ recipe: BASE })).title).toBe("Paneer Tikka");
    expect((await draft([BASE])).title).toBe("Paneer Tikka");
  });

  it("trusts the content over has_recipe: false when a recipe is clearly there", async () => {
    expect((await draft({ ...BASE, has_recipe: false })).ingredients).toHaveLength(2);
    // Title alone is not a recipe.
    await expect(parse({ has_recipe: false, title: "Happy Diwali" })).resolves.toEqual({ noRecipe: true });
  });
});
