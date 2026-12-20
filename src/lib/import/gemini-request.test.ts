import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { GeminiError, geminiRequestError, parseCaption, thinkingConfigFor, thinkingLadderFor } from "./gemini-parser";

describe("thinkingConfigFor", () => {
  it("asks each model family for the least thinking it allows", () => {
    expect(thinkingConfigFor("gemini-2.5-flash")).toEqual({ thinkingBudget: 0 });
    expect(thinkingConfigFor("gemini-2.5-flash-lite")).toEqual({ thinkingBudget: 0 });
    expect(thinkingConfigFor("gemini-flash-latest")).toEqual({ thinkingLevel: "minimal" });
    expect(thinkingConfigFor("gemini-flash-lite-latest")).toEqual({ thinkingLevel: "minimal" });
    expect(thinkingConfigFor("gemini-3-flash")).toEqual({ thinkingLevel: "minimal" });
    expect(thinkingConfigFor("gemini-3.5-flash-lite")).toEqual({ thinkingLevel: "minimal" });
    // Pro models only allow low or high.
    expect(thinkingConfigFor("gemini-3-pro")).toEqual({ thinkingLevel: "low" });
    expect(thinkingConfigFor("gemini-pro-latest")).toEqual({ thinkingLevel: "low" });
    expect(thinkingConfigFor("gemini-2.0-flash")).toBeUndefined();
  });

  it("parseCaption never sends both thinking settings", async () => {
    const f = vi.fn(async (_u: RequestInfo | URL, _i?: RequestInit) => new Response("{}", { status: 500 }));
    await parseCaption("Dal\n1 cup lentils", { apiKey: "k", model: "gemini-flash-lite-latest", fetch: f as unknown as typeof fetch }).catch(
      () => {},
    );
    const body = JSON.parse(String(f.mock.calls[0][1]?.body));
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: "minimal" });
  });
});

describe("thinkingLadderFor", () => {
  it("steps down to a setting the model accepts, ending with none", () => {
    expect(thinkingLadderFor("gemini-flash-lite-latest")).toEqual([
      { thinkingLevel: "minimal" },
      { thinkingLevel: "low" },
      undefined,
    ]);
    expect(thinkingLadderFor("gemini-2.5-flash")).toEqual([{ thinkingBudget: 0 }, undefined]);
    expect(thinkingLadderFor("gemini-3-pro")).toEqual([{ thinkingLevel: "low" }, undefined]);
    expect(thinkingLadderFor("gemini-2.0-flash")).toEqual([undefined]);
  });
});

describe("geminiRequestError", () => {
  it("includes Google's error message, shortened", async () => {
    const res = new Response(JSON.stringify({ error: { code: 400, message: "Thinking budget is not supported for this model." } }), {
      status: 400,
    });
    const e = await geminiRequestError(res);
    expect(e).toBeInstanceOf(GeminiError);
    expect(e.status).toBe(400);
    expect(e.message).toBe("Gemini request failed with status 400: Thinking budget is not supported for this model.");
  });

  it("caps the message and removes anything that looks like an API key", async () => {
    const long = `Bad key AIzaSyA1234567890abcdefghijklmnopqrstuv and ${"x".repeat(500)}`;
    const e = await geminiRequestError(new Response(JSON.stringify({ error: { message: long } }), { status: 400 }));
    expect(e.message).not.toContain("AIzaSyA1234567890");
    expect(e.message.length).toBeLessThanOrEqual(240);
  });

  it("falls back to the status alone when the body is not JSON", async () => {
    const e = await geminiRequestError(new Response("<html>", { status: 503 }));
    expect(e.message).toBe("Gemini request failed with status 503");
  });
});
