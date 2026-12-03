// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { NextConfig } from "next";
import * as configModule from "../next.config";

/*
 * Contract: next.config.ts headers() has an entry for source "/sw.js" with
 * Cache-Control containing no-cache and max-age=0 (never immutable, so a fixed or kill-switch worker
 * reaches browsers on the next visit) and Content-Type application/javascript (or text/javascript).
 * The default export may be a config object or a config function (e.g. once wrapped by Sentry).
 */

async function loadConfig(): Promise<NextConfig> {
  const exported = (configModule as { default: unknown }).default;
  if (typeof exported === "function") {
    return (await (exported as (phase: string, ctx: unknown) => unknown)("phase-production-server", {
      defaultConfig: {},
    })) as NextConfig;
  }
  return exported as NextConfig;
}

describe("next.config headers", () => {
  it("sw.js is served with Cache-Control no-cache, max-age=0 and Content-Type JavaScript", async () => {
    const config = await loadConfig();
    expect(typeof config.headers, "next.config has headers()").toBe("function");
    const rules = await config.headers!();
    const sw = rules.find((r) => r.source === "/sw.js");
    expect(sw, "a headers rule for /sw.js").toBeDefined();
    const get = (name: string) => sw!.headers.find((h) => h.key.toLowerCase() === name)?.value ?? "";
    const cacheControl = get("cache-control").toLowerCase();
    expect(cacheControl).toMatch(/(^|,\s*)no-cache(\s*,|$)/);
    expect(cacheControl).toMatch(/(^|,\s*)max-age=0(\s*,|$)/);
    expect(cacheControl).not.toMatch(/immutable/);
    expect(get("content-type").toLowerCase()).toMatch(/^(application|text)\/javascript(;|$)/);
  });
});
