// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Task 4 review:
 * - Nit 7: the Sentry warning uses the day and calls that record_gemini_call returned
 *   (rpc data [{ alert, day, calls }]), not the app's own clock or ceil(0.8 * budget).
 * - Nit 10: geminiCountingEnabled() (exported from this server-only module) is true exactly when
 *   the service-role key is configured (serviceRoleConfigured()), so /admin can say counting is
 *   off without importing service-client itself.
 */

vi.mock("server-only", () => ({}));

const { rpc, serviceRoleConfigured, captureMessage } = vi.hoisted(() => ({
  rpc: vi.fn(async (_fn: string, _args?: Record<string, unknown>): Promise<{ data: unknown; error: unknown }> => ({
    data: [{ alert: false, day: "2026-12-04", calls: 1 }],
    error: null,
  })),
  serviceRoleConfigured: vi.fn(() => true),
  captureMessage: vi.fn(),
}));
vi.mock("@/lib/supabase/service-client", () => ({
  createServiceClient: vi.fn(() => (serviceRoleConfigured() ? { rpc } : null)),
  serviceRoleConfigured,
}));
vi.mock("@sentry/nextjs", () => ({ captureMessage, captureException: vi.fn() }));

import * as usage from "./gemini-usage";

const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  vi.stubEnv("GEMINI_DAILY_BUDGET", "200");
  rpc.mockClear();
  captureMessage.mockClear();
  serviceRoleConfigured.mockReturnValue(true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("gemini usage (review)", () => {
  it("the warning uses the day and count the database returned", async () => {
    // the app's clock says 4 December in NZ, but the database counted the call on 5 December
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    rpc.mockResolvedValueOnce({ data: [{ alert: true, day: "2026-12-05", calls: 163 }], error: null });
    await usage.geminiFetch(GEMINI_URL);
    await vi.waitFor(() => expect(captureMessage).toHaveBeenCalledTimes(1));
    const everything = JSON.stringify(captureMessage.mock.calls[0]);
    expect(everything).toContain("2026-12-05");
    expect(everything).not.toContain("2026-12-04");
    expect(everything).toMatch(/\b163\b/);
    expect(everything).not.toMatch(/\b160\b/);
    expect(everything).toMatch(/\b200\b/);
  });

  it("a row without the alert logs nothing", async () => {
    rpc.mockResolvedValueOnce({ data: [{ alert: false, day: "2026-12-05", calls: 170 }], error: null });
    await usage.geminiFetch(GEMINI_URL);
    await new Promise((r) => setTimeout(r, 30));
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it("geminiCountingEnabled follows the service-role key", () => {
    const enabled = (usage as Record<string, unknown>).geminiCountingEnabled as (() => boolean) | undefined;
    expect(enabled, "geminiCountingEnabled is exported").toBeTypeOf("function");
    serviceRoleConfigured.mockReturnValue(true);
    expect(enabled!()).toBe(true);
    serviceRoleConfigured.mockReturnValue(false);
    expect(enabled!()).toBe(false);
  });
});
