import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { GEMINI_DEFAULT_MODEL, geminiModel, parseCaption } from "./gemini-parser";

afterEach(() => vi.unstubAllEnvs());

describe("geminiModel", () => {
  it("defaults to the gemini-flash-lite-latest alias, which Google keeps on a live model", () => {
    vi.stubEnv("GEMINI_MODEL", "");
    expect(GEMINI_DEFAULT_MODEL).toBe("gemini-flash-lite-latest");
    expect(geminiModel()).toBe("gemini-flash-lite-latest");
  });

  it("uses GEMINI_MODEL when set, trimmed", () => {
    vi.stubEnv("GEMINI_MODEL", " gemini-3-flash \n");
    expect(geminiModel()).toBe("gemini-3-flash");
  });

  it("ignores a GEMINI_MODEL that is not a plain model name", () => {
    for (const bad of ["../files", "gemini?x=1", "a/b", "Gemini Flash"]) {
      vi.stubEnv("GEMINI_MODEL", bad);
      expect(geminiModel()).toBe(GEMINI_DEFAULT_MODEL);
    }
  });

  it("parseCaption calls the configured model", async () => {
    vi.stubEnv("GEMINI_MODEL", "gemini-3-flash");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({}), { status: 500 }));
    await parseCaption("Dal\n1 cup lentils", { apiKey: "k", fetch: fetchMock as unknown as typeof fetch }).catch(() => {});
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("/models/gemini-3-flash:generateContent");
  });
});
