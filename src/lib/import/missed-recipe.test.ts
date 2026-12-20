import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  captionLooksLikeRecipe,
  DraftValidationError,
  GEMINI_PARSE_TIMEOUT_MS,
  GeminiError,
  parseCaption,
  resetGeminiModelCache,
} from "./gemini-parser";
import { CAFE_VIBES_CAPTION, PANEER_CHIPS_CAPTION, YOUTUBE_PROMO_CAPTION } from "./fixtures/shef-captions";

const ok = (output: unknown) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] } }] }), {
    status: 200,
  });
const RECIPE = { has_recipe: true, title: "Sweet & Spicy Paneer Chips", ingredients: ["Paneer", "Honey"], steps: ["Air fry"] };

function fake(replies: unknown[]) {
  const calls: { model: string; body: { systemInstruction: { parts: { text: string }[] } }; timeout?: AbortSignal }[] = [];
  const f = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const model = decodeURIComponent(String(input).match(/models\/([^:]+):generateContent/)![1]);
    calls.push({ model, body: JSON.parse(String(init?.body)) });
    return ok(replies[Math.min(calls.length - 1, replies.length - 1)]);
  });
  return { f: f as unknown as typeof fetch, calls };
}

beforeEach(() => {
  resetGeminiModelCache();
  vi.stubEnv("GEMINI_MODEL", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("captionLooksLikeRecipe", () => {
  it("spots Shef's Ingredients / Recipe layout", () => {
    expect(captionLooksLikeRecipe(PANEER_CHIPS_CAPTION)).toBe(true);
  });
  it("spots an ingredients heading in any case, with or without a colon", () => {
    expect(captionLooksLikeRecipe("Dal\nINGREDIENTS\n- dal\n- salt\n- water")).toBe(true);
    expect(captionLooksLikeRecipe("Dal 👇\nIngredients 👇\n• dal\n• salt")).toBe(true);
  });
  it("spots a method heading with a list under it", () => {
    expect(captionLooksLikeRecipe("Tea\nMethod:\n1. Boil water\n2. Add leaves\n3. Strain")).toBe(true);
  });
  it("ignores captions with no recipe", () => {
    expect(captionLooksLikeRecipe(CAFE_VIBES_CAPTION)).toBe(false);
    expect(captionLooksLikeRecipe(YOUTUBE_PROMO_CAPTION)).toBe(false);
    expect(captionLooksLikeRecipe("Full recipe on my YouTube, link in bio!")).toBe(false);
    expect(captionLooksLikeRecipe("Dal tadka!\nIngredients 👇\nin the comments\n#dal")).toBe(false);
  });
});

describe("parseCaption second look", () => {
  it("asks the fast model again, with a note, when the fast one says no recipe to a recipe caption", async () => {
    const { f, calls } = fake([{ has_recipe: false }, RECIPE]);
    const draft = await parseCaption(PANEER_CHIPS_CAPTION, { apiKey: "k", fetch: f });
    expect("noRecipe" in draft).toBe(false);
    expect(calls).toHaveLength(2);
    // The fast model again, with the note: the slow gemini-flash-latest timed out live.
    expect(calls[1].model).toBe(calls[0].model);
    expect(calls[1].model).not.toBe("gemini-flash-latest");
    const second = calls[1].body.systemInstruction.parts.map((p) => p.text).join("\n");
    expect(second).toMatch(/does contain a recipe|has a recipe/i);
  });

  it("uses the chosen model for the second look when one is set", async () => {
    const { f, calls } = fake([{ has_recipe: false }, RECIPE]);
    await parseCaption(PANEER_CHIPS_CAPTION, { apiKey: "k", fetch: f, model: "gemini-2.5-flash-lite" });
    expect(calls.map((c) => c.model)).toEqual(["gemini-2.5-flash-lite", "gemini-2.5-flash-lite"]);
  });

  it("does not ask again when the caption has no recipe", async () => {
    const { f, calls } = fake([{ has_recipe: false }]);
    const draft = await parseCaption(CAFE_VIBES_CAPTION, { apiKey: "k", fetch: f });
    expect(draft).toEqual({ noRecipe: true });
    expect(calls).toHaveLength(1);
  });

  it("does not ask again when the first answer is already a recipe", async () => {
    const { f, calls } = fake([RECIPE]);
    await parseCaption(PANEER_CHIPS_CAPTION, { apiKey: "k", fetch: f });
    expect(calls).toHaveLength(1);
  });

  it("marks the post failed (shown on /admin, never retried in a loop) when both say no", async () => {
    const { f } = fake([{ has_recipe: false }, { has_recipe: false }]);
    const e = await parseCaption(PANEER_CHIPS_CAPTION, { apiKey: "k", fetch: f }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DraftValidationError);
    expect(String((e as Error).message)).toMatch(/recipe/i);
  });

  it("keeps both looks inside one parse time limit", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const timeouts: number[] = [];
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
      timeouts.push(ms);
      return realTimeout(ms);
    });
    const { f } = fake([{ has_recipe: false }, RECIPE]);
    const slow = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      now += 5_000; // the first look takes 5 s
      return (f as unknown as (i: RequestInfo | URL, n?: RequestInit) => Promise<Response>)(input, init);
    });
    await parseCaption(PANEER_CHIPS_CAPTION, { apiKey: "k", fetch: slow as unknown as typeof fetch });
    expect(timeouts[0]).toBe(GEMINI_PARSE_TIMEOUT_MS);
    expect(timeouts[1]).toBeLessThanOrEqual(GEMINI_PARSE_TIMEOUT_MS - 5_000);
  });

  it("fails without a second call when too little time is left", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const { f, calls } = fake([{ has_recipe: false }, RECIPE]);
    const slow = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      now += GEMINI_PARSE_TIMEOUT_MS - 1_000;
      return (f as unknown as (i: RequestInfo | URL, n?: RequestInit) => Promise<Response>)(input, init);
    });
    const e = await parseCaption(PANEER_CHIPS_CAPTION, { apiKey: "k", fetch: slow as unknown as typeof fetch }).catch(
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(GeminiError);
    expect(calls).toHaveLength(1);
  });
});

describe("prompt", () => {
  it("says ingredient lists without amounts and a 'Recipe:' heading are a recipe", async () => {
    const { f, calls } = fake([RECIPE]);
    await parseCaption(PANEER_CHIPS_CAPTION, { apiKey: "k", fetch: f });
    const prompt = calls[0].body.systemInstruction.parts.map((p) => p.text).join("\n");
    expect(prompt).toMatch(/without amounts|no amounts/i);
    expect(prompt).toMatch(/"Recipe:"/);
  });
});
