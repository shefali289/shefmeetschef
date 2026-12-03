import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scrubBreadcrumb, scrubEvent } from "./scrub";
import { browserOptions, serverOptions, type SentryOptions } from "./sentry-options";

/*
 * Task 4 slice D contract (src/lib/monitoring/sentry-options.ts):
 *   serverOptions()  -> options when SENTRY_DSN is set, else null (server and edge).
 *   browserOptions() -> options when NEXT_PUBLIC_SENTRY_DSN is set, else null.
 *   Neither falls back to the other's DSN, and a blank DSN counts as unset. Null means
 *   Sentry.init is never called. Options: sendDefaultPii false, no tracing (tracesSampleRate unset;
 *   CHANGED IN TASK 4 REVIEW, was tracesSampleRate 0), no Replay,
 *   beforeSend = scrubEvent, beforeBreadcrumb = scrubBreadcrumb, environment from Netlify's
 *   CONTEXT (production, deploy-preview, branch-deploy). The env is read on every call.
 */

const SERVER_DSN = "https://abc123@o1.ingest.sentry.io/1";
const BROWSER_DSN = "https://pub456@o1.ingest.sentry.io/2";

beforeEach(() => {
  vi.stubEnv("SENTRY_DSN", "");
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
  vi.stubEnv("CONTEXT", "");
});
afterEach(() => vi.unstubAllEnvs());

function both(): [string, SentryOptions | null][] {
  return [
    ["server", serverOptions()],
    ["browser", browserOptions()],
  ];
}

function withBothDsns() {
  vi.stubEnv("SENTRY_DSN", SERVER_DSN);
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", BROWSER_DSN);
}

describe("Sentry options", () => {
  it("serverOptions and browserOptions are null without their DSN, so Sentry never starts", () => {
    expect(serverOptions()).toBeNull();
    expect(browserOptions()).toBeNull();

    vi.stubEnv("SENTRY_DSN", "   ");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "   ");
    expect(serverOptions()).toBeNull();
    expect(browserOptions()).toBeNull();

    // each side uses only its own DSN
    vi.stubEnv("SENTRY_DSN", SERVER_DSN);
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    expect(serverOptions()?.dsn).toBe(SERVER_DSN);
    expect(browserOptions()).toBeNull();

    vi.stubEnv("SENTRY_DSN", "");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", BROWSER_DSN);
    expect(serverOptions()).toBeNull();
    expect(browserOptions()?.dsn).toBe(BROWSER_DSN);
  });

  // CHANGED IN TASK 4 REVIEW (nit 6): tracesSampleRate is left unset instead of 0.
  it("sendDefaultPii false, no tracing (tracesSampleRate unset), no Replay", () => {
    withBothDsns();
    for (const [side, opts] of both()) {
      expect(opts, side).not.toBeNull();
      expect({ side, pii: opts!.sendDefaultPii, traces: "tracesSampleRate" in opts! }).toEqual({ side, pii: false, traces: false });
      expect({ side, replay: opts!.replaysSessionSampleRate ?? 0, onError: opts!.replaysOnErrorSampleRate ?? 0 })
        .toEqual({ side, replay: 0, onError: 0 });
      const integrations = Array.isArray(opts!.integrations) ? (opts!.integrations as { name?: string }[]) : [];
      expect(integrations.map((i) => i?.name).filter((n) => /replay/i.test(String(n)))).toEqual([]);
    }
  });

  it("beforeSend and beforeBreadcrumb are the scrubbers", () => {
    withBothDsns();
    for (const [side, opts] of both()) {
      expect(opts, side).not.toBeNull();
      const direct = opts!.beforeSend === (scrubEvent as unknown) && opts!.beforeBreadcrumb === (scrubBreadcrumb as unknown);
      if (direct) continue;
      // or wrappers that behave exactly like them
      const sent = opts!.beforeSend(
        { user: { email: "cook@example.com" }, message: "for cook@example.com", request: { url: "https://x.example/a?b=c" } },
        {},
      );
      expect({ side, sent }).toEqual({
        side,
        sent: scrubEvent({ user: { email: "cook@example.com" }, message: "for cook@example.com", request: { url: "https://x.example/a?b=c" } }),
      });
      expect({ side, crumb: opts!.beforeBreadcrumb({ category: "console", message: "hi" }, {}) }).toEqual({ side, crumb: null });
      expect({ side, crumb: opts!.beforeBreadcrumb({ category: "fetch", data: { url: "https://x.example/a?token=1" } }, {}) })
        .toEqual({ side, crumb: scrubBreadcrumb({ category: "fetch", data: { url: "https://x.example/a?token=1" } }) });
    }
    // the wrapper check above must not pass with identity functions
    const sent = serverOptions()!.beforeSend({ user: { email: "cook@example.com" } }, {});
    expect(sent?.user).toBeUndefined();
    expect(browserOptions()!.beforeBreadcrumb({ category: "ui.click" }, {})).toBeNull();
  });

  it("environment comes from CONTEXT on Netlify", () => {
    withBothDsns();
    for (const context of ["production", "deploy-preview", "branch-deploy"]) {
      vi.stubEnv("CONTEXT", context);
      for (const [side, opts] of both()) expect(opts, side).not.toBeNull();
      for (const [side, opts] of both()) expect({ side, env: opts!.environment }).toEqual({ side, env: context });
    }
    // off Netlify there is still a plain environment name
    vi.stubEnv("CONTEXT", "");
    for (const [side, opts] of both()) {
      expect({ side, env: typeof opts!.environment }).toEqual({ side, env: "string" });
      expect(opts!.environment.length).toBeGreaterThan(0);
    }
  });
});
