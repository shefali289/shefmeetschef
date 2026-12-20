import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { parseCaption, resetGeminiModelCache } from "./gemini-parser";

function reply(output: unknown) {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] } }] }), {
    status: 200,
  });
}

async function systemPrompt(): Promise<string> {
  const f = vi.fn(async (_u: RequestInfo | URL, _i?: RequestInit) => reply({ has_recipe: false }));
  await parseCaption("Ingredients: 1 cup rice", { apiKey: "k", fetch: f as unknown as typeof fetch });
  const body = JSON.parse(String(f.mock.calls[0][1]?.body));
  return body.systemInstruction.parts.map((p: { text: string }) => p.text).join("\n");
}

beforeEach(() => {
  resetGeminiModelCache();
  vi.stubEnv("GEMINI_MODEL", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("recipe detection prompt", () => {
  it("no longer requires both ingredients and a method", async () => {
    const prompt = await systemPrompt();
    expect(prompt).not.toMatch(/ingredients and method/i);
    expect(prompt).toMatch(/ingredients or/i);
  });

  it("counts a caption that lists ingredients but keeps the method in the video", async () => {
    const prompt = await systemPrompt();
    expect(prompt).toMatch(/video/i);
    expect(prompt).toMatch(/comments/i);
    expect(prompt).toMatch(/empty/i); // steps may come back empty
  });

  it("names the caption shapes that are not reasons to say no", async () => {
    const prompt = await systemPrompt();
    expect(prompt).toMatch(/emoji/i);
    expect(prompt).toMatch(/hinglish|hindi/i);
    expect(prompt).toMatch(/hashtag/i);
    expect(prompt).toMatch(/dashes/i);
  });

  it("says no only for captions with no ingredients and no method", async () => {
    const prompt = await systemPrompt();
    expect(prompt).toMatch(/only when/i);
  });

  it("asks the model to name the dish when the caption has no title", async () => {
    const prompt = await systemPrompt();
    expect(prompt).toMatch(/name the dish/i);
  });
});

describe("ingredients-only reply", () => {
  it("becomes a draft with no steps", async () => {
    const f = vi.fn(async () =>
      reply({ has_recipe: true, title: "Masala Chaas", ingredients: [{ item: "curd", qty: 1, unit: "cup" }, "roasted jeera"] }),
    );
    const draft = await parseCaption("Masala chaas 🥛 curd, roasted jeera. Recipe in video!", {
      apiKey: "k",
      fetch: f as unknown as typeof fetch,
    });
    expect("noRecipe" in draft).toBe(false);
    if ("noRecipe" in draft) return;
    expect(draft.title).toBe("Masala Chaas");
    expect(draft.ingredients.map((i) => i.item)).toEqual(["curd", "roasted jeera"]);
    expect(draft.steps).toEqual([]);
  });
});
