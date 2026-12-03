// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

/*
 * Task 4 review (nit 9): next.config.ts passes sourcemaps explicitly as
 * { disable: !authToken, deleteSourcemapsAfterUpload: true }, so maps are never left in the
 * public build output after an upload.
 */

const { withSentryConfig } = vi.hoisted(() => ({
  withSentryConfig: vi.fn((config: unknown, _opts?: { sourcemaps?: unknown }) => config),
}));
vi.mock("@sentry/nextjs", () => ({ withSentryConfig }));

async function sourcemaps() {
  vi.resetModules();
  withSentryConfig.mockClear();
  await import("../next.config");
  expect(withSentryConfig).toHaveBeenCalledTimes(1);
  return withSentryConfig.mock.calls[0][1]?.sourcemaps;
}

afterEach(() => vi.unstubAllEnvs());

describe("next.config.ts source maps (review)", () => {
  it("disables upload without a token and always deletes maps after an upload", async () => {
    vi.stubEnv("SENTRY_AUTH_TOKEN", "");
    expect(await sourcemaps()).toEqual({ disable: true, deleteSourcemapsAfterUpload: true });
    vi.stubEnv("SENTRY_AUTH_TOKEN", "sntrys_fake_token");
    expect(await sourcemaps()).toEqual({ disable: false, deleteSourcemapsAfterUpload: true });
  });
});
