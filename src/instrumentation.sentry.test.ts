// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/*
 * Task 4 slice D contract (Sentry start-up; supports "When the DSNs are set, Sentry records server
 * and browser errors"):
 * - src/instrumentation.ts: register() calls Sentry.init(serverOptions()) on the nodejs and edge
 *   runtimes only when serverOptions() is not null (SENTRY_DSN set), and exports
 *   onRequestError = Sentry.captureRequestError so server component and route errors are sent.
 * - src/instrumentation-client.ts: calls Sentry.init(browserOptions()) only when
 *   NEXT_PUBLIC_SENTRY_DSN is set. CHANGED IN TASK 4 REVIEW (nit 5): it loads @sentry/nextjs only
 *   through a dynamic import("@sentry/nextjs") when the DSN is set (no static import), so visitors
 *   download no Sentry code while Sentry is off. Init therefore happens asynchronously.
 * - CHANGED IN TASK 4 REVIEW (nit 6): no tracesSampleRate in the init options (no tracing).
 * Next.js only loads these files from src/ when the app lives in src/app.
 */

const { init, captureRequestError } = vi.hoisted(() => ({
  init: vi.fn(),
  captureRequestError: vi.fn(),
}));
vi.mock("@sentry/nextjs", () => ({
  init,
  captureRequestError,
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  withSentryConfig: vi.fn((c: unknown) => c),
}));
vi.mock("server-only", () => ({}));

const DSN = "https://abc123@o1.ingest.sentry.io/1";

afterEach(() => {
  vi.unstubAllEnvs();
  init.mockClear();
});

async function register(runtime: string) {
  vi.resetModules();
  vi.stubEnv("NEXT_RUNTIME", runtime);
  const mod = (await import("./instrumentation")) as { register: () => Promise<void>; onRequestError?: unknown };
  await mod.register();
  return mod;
}

describe("Sentry start-up", () => {
  it("register() starts server Sentry only when SENTRY_DSN is set", async () => {
    vi.stubEnv("SENTRY_DSN", "");
    await register("nodejs");
    await register("edge");
    expect(init).not.toHaveBeenCalled();

    vi.stubEnv("SENTRY_DSN", DSN);
    await register("nodejs");
    expect(init).toHaveBeenCalledTimes(1);
    expect(init.mock.calls[0][0]).toMatchObject({ dsn: DSN, sendDefaultPii: false });
    expect("tracesSampleRate" in init.mock.calls[0][0]).toBe(false);

    init.mockClear();
    await register("edge");
    expect(init).toHaveBeenCalledTimes(1);
    expect(init.mock.calls[0][0]).toMatchObject({ dsn: DSN, sendDefaultPii: false });
  });

  it("exports onRequestError so server errors reach Sentry", async () => {
    const mod = await register("nodejs");
    expect(mod.onRequestError).toBe(captureRequestError);
  });

  // CHANGED IN TASK 4 REVIEW (nit 5): init happens after a dynamic import, so the test waits for it.
  it("instrumentation-client starts browser Sentry only with NEXT_PUBLIC_SENTRY_DSN", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    vi.resetModules();
    await import("./instrumentation-client");
    await new Promise((r) => setTimeout(r, 30));
    expect(init).not.toHaveBeenCalled();

    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    vi.resetModules();
    await import("./instrumentation-client");
    await vi.waitFor(() => expect(init).toHaveBeenCalledTimes(1));
    expect(init.mock.calls[0][0]).toMatchObject({ dsn: DSN, sendDefaultPii: false });
    expect("tracesSampleRate" in init.mock.calls[0][0]).toBe(false);
  });

  // TASK 4 REVIEW (nit 5)
  it("instrumentation-client has no static import of @sentry/nextjs, only a dynamic one", () => {
    const src = readFileSync(resolve(__dirname, "instrumentation-client.ts"), "utf8");
    // (an erased `import type` is fine)
    expect(src).not.toMatch(/^\s*import\s+(?!type\b)[^(;]*["']@sentry\/nextjs["']/m);
    expect(src).not.toMatch(/^\s*export\s+[^;]*from\s+["']@sentry\/nextjs["']/m);
    expect(src).toMatch(/import\(\s*["']@sentry\/nextjs["']\s*\)/);
  });
});
