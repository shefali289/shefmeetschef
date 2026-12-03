// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { NextConfig } from "next";

// Sentry's wrapper (slice D) passes the config through here; only the inner config matters.
vi.mock("@sentry/nextjs", () => ({ withSentryConfig: (config: unknown) => config }));

import * as configModule from "../next.config";

/*
 * Task 4 review (nit 6): the story routes read src/assets/fonts/*.ttf with fs at run time, so Netlify's
 * function bundle must include them. next.config.ts outputFileTracingIncludes has an entry whose key
 * covers each story route ("/recipes/[slug]/story" and "/remixes/[id]/story", exactly or as a glob)
 * and whose list includes "./src/assets/fonts/*.ttf". The default export may be an object or a
 * function (e.g. once wrapped by Sentry).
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

/** A tiny glob: "**" any characters, "*" anything but "/", everything else literal. */
function globMatches(glob: string, path: string): boolean {
  const re = glob
    .split(/(\*\*|\*)/)
    .map((part) => (part === "**" ? ".*" : part === "*" ? "[^/]*" : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")))
    .join("");
  return new RegExp(`^${re}$`).test(path);
}

const norm = (p: string) => p.replace(/^\.\//, "");

describe("next.config story fonts", () => {
  it("outputFileTracingIncludes bundles the fonts for both story routes", async () => {
    const config = await loadConfig();
    const includes = (config.outputFileTracingIncludes ?? {}) as Record<string, string[]>;
    for (const route of ["/recipes/[slug]/story", "/remixes/[id]/story"]) {
      const lists = Object.entries(includes)
        .filter(([key]) => globMatches(key, route))
        .flatMap(([, list]) => list.map(norm));
      expect({ route, fonts: lists.includes("src/assets/fonts/*.ttf") }).toEqual({ route, fonts: true });
    }
  });
});
