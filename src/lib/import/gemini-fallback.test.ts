import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  GEMINI_DEFAULT_MODEL,
  GEMINI_FALLBACK_MODELS,
  GeminiError,
  geminiGenerate,
  resetGeminiModelCache,
} from "./gemini-parser";

type Call = { model: string; body: { generationConfig: Record<string, unknown> } };
const OK = { candidates: [{ content: { parts: [{ text: "{}" }] } }] };

/** A fake Gemini: `reply(model, body)` gives [status, json]. */
function fakeGemini(reply: (model: string, body: Call["body"]) => [number, unknown]) {
  const calls: Call[] = [];
  const f = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const model = decodeURIComponent(String(input).match(/models\/([^:]+):generateContent/)![1]);
    const body = JSON.parse(String(init?.body));
    calls.push({ model, body });
    const [status, json] = reply(model, body);
    return new Response(JSON.stringify(json), { status });
  });
  return { f: f as unknown as typeof fetch, calls };
}
const request = { contents: [{ role: "user", parts: [{ text: "hi" }] }], generationConfig: { temperature: 0 } };
const gen = (f: typeof fetch, model?: string) => geminiGenerate({ apiKey: "k", fetch: f, model, request, timeoutMs: 1000 });
const err = (code: number, message: string): [number, unknown] => [code, { error: { code, message } }];

beforeEach(() => {
  resetGeminiModelCache();
  vi.stubEnv("GEMINI_MODEL", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("geminiGenerate", () => {
  it("starts with the fast Lite model and tries a list of fallbacks", () => {
    expect(GEMINI_DEFAULT_MODEL).toBe("gemini-flash-lite-latest");
    expect(GEMINI_FALLBACK_MODELS[0]).toBe(GEMINI_DEFAULT_MODEL);
    expect(GEMINI_FALLBACK_MODELS.length).toBeGreaterThanOrEqual(3);
  });

  it("returns the first OK response", async () => {
    const { f, calls } = fakeGemini(() => [200, OK]);
    const res = await gen(f);
    expect(res.ok).toBe(true);
    expect(calls.map((c) => c.model)).toEqual([GEMINI_DEFAULT_MODEL]);
  });

  it("moves to the next model on 404 (retired model)", async () => {
    const { f, calls } = fakeGemini((m) => (m === GEMINI_FALLBACK_MODELS[0] ? err(404, "not found") : [200, OK]));
    const res = await gen(f);
    expect(res.ok).toBe(true);
    expect(calls.map((c) => c.model)).toEqual([GEMINI_FALLBACK_MODELS[0], GEMINI_FALLBACK_MODELS[1]]);
  });

  it("retries without thinkingConfig when a model answers 400", async () => {
    const { f, calls } = fakeGemini((_m, body) =>
      body.generationConfig.thinkingConfig ? err(400, "Thinking budget is not supported") : [200, OK],
    );
    const res = await gen(f, "gemini-2.5-flash");
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0].body.generationConfig.thinkingConfig).toEqual({ thinkingBudget: 0 });
    expect(calls[1].body.generationConfig).not.toHaveProperty("thinkingConfig");
  });

  it("moves on from a model that answers 400 for every setting", async () => {
    const { f, calls } = fakeGemini((m) => (m === GEMINI_FALLBACK_MODELS[0] ? err(400, "bad") : [200, OK]));
    const res = await gen(f);
    expect(res.ok).toBe(true);
    expect(calls.at(-1)!.model).toBe(GEMINI_FALLBACK_MODELS[1]);
  });

  it("remembers the model that worked for later calls", async () => {
    const { f, calls } = fakeGemini((m) => (m === GEMINI_FALLBACK_MODELS[0] ? err(404, "gone") : [200, OK]));
    await gen(f);
    calls.length = 0;
    await gen(f);
    expect(calls.map((c) => c.model)).toEqual([GEMINI_FALLBACK_MODELS[1]]);
  });

  it("tries GEMINI_MODEL first", async () => {
    vi.stubEnv("GEMINI_MODEL", "gemini-9-ultra");
    const { f, calls } = fakeGemini(() => [200, OK]);
    await gen(f);
    expect(calls[0].model).toBe("gemini-9-ultra");
  });

  it("does not fall back on rate limits or server errors", async () => {
    const { f, calls } = fakeGemini(() => err(429, "Resource exhausted"));
    const e = await gen(f).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(GeminiError);
    expect((e as GeminiError).status).toBe(429);
    expect(calls).toHaveLength(1);
  });

  it("throws Google's message when every model fails", async () => {
    const { f, calls } = fakeGemini(() => err(400, "API key not valid"));
    const e = (await gen(f).catch((x: unknown) => x)) as GeminiError;
    expect(e).toBeInstanceOf(GeminiError);
    expect(e.message).toContain("API key not valid");
    expect(new Set(calls.map((c) => c.model)).size).toBe(GEMINI_FALLBACK_MODELS.length);
  });

  it("tries minimal, then low, then no thinking setting on 400 before changing model", async () => {
    const { f, calls } = fakeGemini((_m, body) => {
      const t = body.generationConfig.thinkingConfig as { thinkingLevel?: string } | undefined;
      return t?.thinkingLevel === "minimal" ? err(400, "minimal not supported") : [200, OK];
    });
    const res = await gen(f);
    expect(res.ok).toBe(true);
    expect(calls.map((c) => c.body.generationConfig.thinkingConfig)).toEqual([
      { thinkingLevel: "minimal" },
      { thinkingLevel: "low" },
    ]);
  });

  it("stops at once on a bad API key or an unsupported region", async () => {
    for (const [status, reason] of [
      ["INVALID_ARGUMENT", "API_KEY_INVALID"],
      ["FAILED_PRECONDITION", undefined],
    ]) {
      resetGeminiModelCache();
      const { f, calls } = fakeGemini(() => [
        400,
        { error: { code: 400, message: "nope", status, details: reason ? [{ reason }] : [] } },
      ]);
      const e = (await gen(f).catch((x: unknown) => x)) as GeminiError;
      expect(e.fatal).toBe(true);
      expect(calls).toHaveLength(1);
    }
  });

  it.each([500, 502, 503, 504])("moves to the next model on %i (model busy or down)", async (code) => {
    const { f, calls } = fakeGemini((m) => (m === GEMINI_FALLBACK_MODELS[0] ? err(code, "overloaded") : [200, OK]));
    const res = await gen(f);
    expect(res.ok).toBe(true);
    expect(calls.map((c) => c.model)).toEqual([GEMINI_FALLBACK_MODELS[0], GEMINI_FALLBACK_MODELS[1]]);
  });

  it("throws Google's message when every model is busy", async () => {
    const { f, calls } = fakeGemini(() => err(503, "The model is overloaded"));
    const e = (await gen(f).catch((x: unknown) => x)) as GeminiError;
    expect(e.status).toBe(503);
    expect(e.message).toContain("overloaded");
    expect(new Set(calls.map((c) => c.model)).size).toBe(GEMINI_FALLBACK_MODELS.length);
  });

  it("throws a rate limit on the next model after a busy one", async () => {
    const { f, calls } = fakeGemini((m) => (m === GEMINI_FALLBACK_MODELS[0] ? err(503, "busy") : err(429, "quota")));
    const e = (await gen(f).catch((x: unknown) => x)) as GeminiError;
    expect(e.status).toBe(429);
    expect(calls).toHaveLength(2);
  });

  it("forgets a remembered model that is busy", async () => {
    const ok = fakeGemini((m) => (m === GEMINI_DEFAULT_MODEL ? err(404, "gone") : [200, OK]));
    await gen(ok.f); // remembers the second model
    const busy = fakeGemini((m) => (m === GEMINI_FALLBACK_MODELS[1] ? err(503, "busy") : err(404, "gone")));
    await gen(busy.f).catch(() => {});
    const next = fakeGemini(() => [200, OK]);
    await gen(next.f);
    expect(next.calls[0].model).toBe(GEMINI_DEFAULT_MODEL);
  });

  it("still stops at once on a rate limit (429)", async () => {
    const { f, calls } = fakeGemini(() => err(429, "quota"));
    await gen(f).catch(() => {});
    expect(calls).toHaveLength(1);
  });

  it("shares one timeout across every attempt", async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    const f = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal);
      return new Response(JSON.stringify({ error: { message: "gone" } }), { status: 404 });
    });
    await gen(f as unknown as typeof fetch).catch(() => {});
    expect(signals.length).toBeGreaterThan(1);
    expect(new Set(signals).size).toBe(1);
  });

  it("forgets a remembered model that times out", async () => {
    const ok = fakeGemini((m) => (m === GEMINI_DEFAULT_MODEL ? err(404, "gone") : [200, OK]));
    await gen(ok.f); // remembers the second model
    const slow = vi.fn(async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    });
    await gen(slow as unknown as typeof fetch).catch(() => {});
    expect((slow.mock.calls[0] as unknown[])[0]).toContain(GEMINI_FALLBACK_MODELS[1]);
    const next = fakeGemini(() => [200, OK]);
    await gen(next.f);
    // The timed-out model is no longer tried first.
    expect(next.calls[0].model).toBe(GEMINI_DEFAULT_MODEL);
    expect(slow).toHaveBeenCalledTimes(1);
  });

  it("never remembers the slow last-resort model", async () => {
    const last = GEMINI_FALLBACK_MODELS.at(-1)!;
    const { f, calls } = fakeGemini((m) => (m === last ? [200, OK] : err(404, "gone")));
    await gen(f);
    calls.length = 0;
    await gen(f);
    expect(calls[0].model).toBe(GEMINI_DEFAULT_MODEL);
  });

  it("uses only the pinned model when one is given", async () => {
    const { f, calls } = fakeGemini(() => err(404, "gone"));
    await gen(f, "gemini-x").catch(() => {});
    expect(new Set(calls.map((c) => c.model))).toEqual(new Set(["gemini-x"]));
  });
});
