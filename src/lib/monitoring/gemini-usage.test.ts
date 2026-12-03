// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Task 4 slice D contract (src/lib/monitoring/gemini-usage.ts, server-only):
 *   geminiFetch: typeof fetch. Calls the global fetch with the same arguments straight away and
 *   returns its response (or its error) unchanged. When the request's host is exactly
 *   generativelanguage.googleapis.com it also records the call with the service-role client:
 *   rpc("record_gemini_call", { p_budget: GEMINI_DAILY_BUDGET }), default 200 when unset or not a
 *   whole number >= 1. When the rpc's row says alert it logs one Sentry warning
 *   (Sentry.captureMessage, level "warning") with the NZ day, the calls and the budget, and never
 *   the request URL or the key.
 *   CHANGED IN TASK 4 REVIEW (nit 7): record_gemini_call returns table (alert, day, calls), so the
 *   rpc's data is [{ alert, day, calls }] (an array of one row, as PostgREST returns it) instead
 *   of a boolean. The warning uses the row's day and calls (see gemini-usage.review.test.ts). Recording never fails the Gemini call and
 *   never holds it up for more than 1.5 s. Without the service key (createServiceClient() null)
 *   nothing is recorded.
 */

vi.mock("server-only", () => ({}));

const { rpc, createServiceClient, captureMessage, captureException } = vi.hoisted(() => {
  const rpc = vi.fn(async (_fn: string, _args?: Record<string, unknown>): Promise<{ data: unknown; error: unknown }> => ({
    data: [{ alert: false, day: "2026-12-04", calls: 1 }],
    error: null,
  }));
  return {
    rpc,
    createServiceClient: vi.fn((_opts?: unknown): unknown => ({ rpc })),
    captureMessage: vi.fn(),
    captureException: vi.fn(),
  };
});
vi.mock("@/lib/supabase/service-client", () => ({
  createServiceClient,
  serviceRoleConfigured: vi.fn(() => true),
}));
vi.mock("@sentry/nextjs", () => ({ captureMessage, captureException }));

import { geminiFetch } from "./gemini-usage";

const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent";
const okResponse = () => new Response(JSON.stringify({ candidates: [] }), { status: 200 });
let innerFetch: ReturnType<typeof vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>>;

const settle = () => new Promise((r) => setTimeout(r, 30));

beforeEach(() => {
  innerFetch = vi.fn(async () => okResponse());
  vi.stubGlobal("fetch", innerFetch);
  rpc.mockReset();
  rpc.mockResolvedValue({ data: [{ alert: false, day: "2026-12-04", calls: 1 }], error: null }); // CHANGED IN TASK 4 REVIEW
  createServiceClient.mockReset();
  createServiceClient.mockImplementation(() => ({ rpc }));
  captureMessage.mockClear();
  captureException.mockClear();
  vi.stubEnv("GEMINI_DAILY_BUDGET", "");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("geminiFetch", () => {
  it("geminiFetch records only requests to generativelanguage.googleapis.com", async () => {
    const init = { method: "POST", headers: { "x-goog-api-key": "server-gemini-key" }, body: "{}" };
    const res = await geminiFetch(GEMINI_URL, init);
    expect(res.status).toBe(200);
    expect(innerFetch).toHaveBeenCalledWith(GEMINI_URL, init);
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    expect(rpc.mock.calls[0][0]).toBe("record_gemini_call");

    // URL objects and Request objects count too
    await geminiFetch(new URL(GEMINI_URL), init);
    await geminiFetch(new Request(GEMINI_URL, { method: "POST", body: "{}" }));
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(3));

    // other hosts, and look-alikes, are never counted
    rpc.mockClear();
    for (const url of [
      "https://graph.instagram.com/me/media?fields=id",
      "https://www.googleapis.com/youtube/v3/search",
      "https://generativelanguage.googleapis.com.evil.example/v1beta/models",
      "https://evil.example/?next=https://generativelanguage.googleapis.com/",
      "https://evil.example/generativelanguage.googleapis.com/x",
      "http://notgenerativelanguage.googleapis.com/x",
    ]) {
      await geminiFetch(url);
    }
    await settle();
    expect(rpc).not.toHaveBeenCalled();
    expect(innerFetch).toHaveBeenCalledTimes(9);
  });

  it("records through record_gemini_call with GEMINI_DAILY_BUDGET, default 200 when unset or invalid", async () => {
    const budgetFor = async (value: string | undefined) => {
      rpc.mockClear();
      vi.stubEnv("GEMINI_DAILY_BUDGET", value as string);
      await geminiFetch(GEMINI_URL, { method: "POST" });
      await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
      return rpc.mock.calls[0];
    };
    expect(await budgetFor("50")).toEqual(["record_gemini_call", { p_budget: 50 }]);
    expect(await budgetFor("1000")).toEqual(["record_gemini_call", { p_budget: 1000 }]);
    for (const bad of [undefined, "", "abc", "0", "-5", "12.5", "1e3", "200abc", "Infinity"]) {
      const [fn, args] = await budgetFor(bad);
      expect({ bad, fn, args }).toEqual({ bad, fn: "record_gemini_call", args: { p_budget: 200 } });
    }
  });

  it("logs one Sentry warning with day, calls and budget when the record returns true", async () => {
    // 12:00 UTC on 3 December is already 4 December in New Zealand (NZDT, UTC+13)
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    vi.stubEnv("GEMINI_DAILY_BUDGET", "200");

    rpc.mockResolvedValue({ data: [{ alert: false, day: "2026-12-04", calls: 1 }], error: null }); // CHANGED IN TASK 4 REVIEW
    await geminiFetch(GEMINI_URL, { headers: { "x-goog-api-key": "server-gemini-key" } });
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    await settle();
    expect(captureMessage).not.toHaveBeenCalled();

    rpc.mockResolvedValue({ data: [{ alert: true, day: "2026-12-04", calls: 160 }], error: null }); // CHANGED IN TASK 4 REVIEW
    await geminiFetch(`${GEMINI_URL}?key=server-gemini-key`, { headers: { "x-goog-api-key": "server-gemini-key" } });
    await vi.waitFor(() => expect(captureMessage).toHaveBeenCalledTimes(1));
    const [message, context] = captureMessage.mock.calls[0] as [string, unknown];
    const level = typeof context === "string" ? context : (context as { level?: string } | undefined)?.level;
    expect(level).toBe("warning");
    const everything = JSON.stringify([message, context]);
    expect(everything).toContain("2026-12-04");
    expect(everything).toMatch(/\b160\b/);
    expect(everything).toMatch(/\b200\b/);
    expect(everything).not.toContain("server-gemini-key");
    expect(everything).not.toContain("generativelanguage");

    // an rpc error or a null answer never logs
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    await geminiFetch(GEMINI_URL);
    await settle();
    expect(captureMessage).toHaveBeenCalledTimes(1);
  });

  it("a failed or slow record (over 1.5 s) never fails or delays the Gemini call", async () => {
    // the record throws
    rpc.mockRejectedValueOnce(new Error("network down"));
    await expect(geminiFetch(GEMINI_URL)).resolves.toHaveProperty("status", 200);

    // the service client cannot even be made
    createServiceClient.mockImplementationOnce(() => {
      throw new Error("bad config");
    });
    await expect(geminiFetch(GEMINI_URL)).resolves.toHaveProperty("status", 200);

    // the record never answers: Gemini is called at once and the answer comes back within 1.5 s
    rpc.mockImplementation(() => new Promise(() => {}));
    const started = Date.now();
    const pending = geminiFetch(GEMINI_URL);
    await Promise.resolve();
    await Promise.resolve();
    expect(innerFetch).toHaveBeenCalledTimes(3);
    const res = await pending;
    expect(res.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(1700);

    // the Gemini call's own failure is passed through unchanged, not swallowed
    rpc.mockResolvedValue({ data: [{ alert: false, day: "2026-12-04", calls: 1 }], error: null }); // CHANGED IN TASK 4 REVIEW
    const failure = new TypeError("fetch failed");
    innerFetch.mockRejectedValueOnce(failure);
    await expect(geminiFetch(GEMINI_URL)).rejects.toBe(failure);
  });

  it("without the service key nothing is recorded and the call still runs", async () => {
    createServiceClient.mockImplementation(() => null);
    const res = await geminiFetch(GEMINI_URL, { method: "POST", body: "{}" });
    expect(res.status).toBe(200);
    expect(innerFetch).toHaveBeenCalledTimes(1);
    await settle();
    expect(rpc).not.toHaveBeenCalled();
    expect(captureMessage).not.toHaveBeenCalled();
    // and the guard is real: with the key, the same call is recorded
    createServiceClient.mockImplementation(() => ({ rpc }));
    await geminiFetch(GEMINI_URL, { method: "POST", body: "{}" });
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
  });
});
