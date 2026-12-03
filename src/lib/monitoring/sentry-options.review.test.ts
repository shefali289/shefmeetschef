import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserOptions, serverOptions } from "./sentry-options";

/*
 * Task 4 review:
 * - Blocking 1: @sentry/nextjs 10 supports dataCollection.urlQueryParams; both option sets turn it
 *   off (dataCollection: { urlQueryParams: false }), so the SDK collects no query strings at all.
 * - Nit 6: no tracing. tracesSampleRate is left unset (not 0), so no tracing code paths run.
 */

beforeEach(() => {
  vi.stubEnv("SENTRY_DSN", "https://abc123@o1.ingest.sentry.io/1");
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://pub456@o1.ingest.sentry.io/2");
});
afterEach(() => vi.unstubAllEnvs());

const sides = () => [
  ["server", serverOptions()],
  ["browser", browserOptions()],
] as const;

describe("Sentry options (review)", () => {
  it("turns off URL query parameter collection", () => {
    for (const [side, opts] of sides()) {
      expect(opts, side).not.toBeNull();
      const dc = (opts as Record<string, unknown>).dataCollection as { urlQueryParams?: unknown } | undefined;
      expect({ side, urlQueryParams: dc?.urlQueryParams }).toEqual({ side, urlQueryParams: false });
    }
  });

  it("leaves tracesSampleRate unset (no tracing)", () => {
    for (const [side, opts] of sides()) {
      expect(opts, side).not.toBeNull();
      expect({ side, has: "tracesSampleRate" in opts! }).toEqual({ side, has: false });
      expect({ side, has: "tracesSampler" in opts! }).toEqual({ side, has: false });
    }
  });
});
