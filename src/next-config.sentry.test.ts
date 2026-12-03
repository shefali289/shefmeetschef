// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

/*
 * Task 4 slice D contract (next.config.ts): the config is wrapped with withSentryConfig from
 * @sentry/nextjs, always (with no DSN the SDK simply never starts). Options: telemetry false, and
 * source map upload off (sourcemaps.disable true) unless SENTRY_AUTH_TOKEN is set; with the token
 * it uploads using SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT. The existing headers (the
 * /sw.js no-cache rule from slice C) are kept.
 */

type SentryBuildOptions = {
  telemetry?: boolean;
  authToken?: string;
  org?: string;
  project?: string;
  sourcemaps?: { disable?: boolean };
  [key: string]: unknown;
};

const { withSentryConfig } = vi.hoisted(() => ({
  withSentryConfig: vi.fn((config: unknown, _opts?: SentryBuildOptions) => config),
}));
vi.mock("@sentry/nextjs", () => ({ withSentryConfig }));

async function loadConfig() {
  vi.resetModules();
  withSentryConfig.mockClear();
  return (await import("../next.config")).default as { headers?: () => Promise<{ source: string }[]> };
}

afterEach(() => vi.unstubAllEnvs());

describe("next.config.ts with Sentry", () => {
  it("withSentryConfig is applied with telemetry off and source map upload off without SENTRY_AUTH_TOKEN", async () => {
    vi.stubEnv("SENTRY_AUTH_TOKEN", "");
    vi.stubEnv("SENTRY_DSN", "");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    const config = await loadConfig();
    expect(withSentryConfig).toHaveBeenCalledTimes(1);
    const opts = withSentryConfig.mock.calls[0][1] ?? {};
    expect(opts.telemetry).toBe(false);
    expect(opts.sourcemaps?.disable).toBe(true);
    expect(opts.authToken ?? "").toBe("");

    // the slice C service worker header is still there
    const headers = await config.headers?.();
    expect(headers?.map((h) => h.source)).toContain("/sw.js");
  });

  it("uploads source maps only when SENTRY_AUTH_TOKEN is set", async () => {
    vi.stubEnv("SENTRY_AUTH_TOKEN", "sntrys_fake_token");
    vi.stubEnv("SENTRY_ORG", "shef-org");
    vi.stubEnv("SENTRY_PROJECT", "shefmeetschef");
    await loadConfig();
    expect(withSentryConfig).toHaveBeenCalledTimes(1);
    const opts = withSentryConfig.mock.calls[0][1] ?? {};
    expect(opts.telemetry).toBe(false);
    expect(opts.sourcemaps?.disable ?? false).toBe(false);
    expect(opts).toMatchObject({ authToken: "sntrys_fake_token", org: "shef-org", project: "shefmeetschef" });
  });
});
