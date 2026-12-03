// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Task 4 slice E contract (src/app/api/cron/import/route.ts), called by .github/workflows/daily.yml:
 *   POST only. Every response is JSON with Cache-Control no-store. In this order:
 *   1. CRON_SECRET unset or under 32 characters -> 503 (the route is off), nothing runs.
 *   2. Authorization is not exactly "Bearer <CRON_SECRET>" (isCronAuthorized) -> 401, nothing runs.
 *   3. The service role is not configured (cronServiceConfigured) -> 503, nothing runs.
 *   4. runDailyImport() -> 200 with only the numeric counts { imported, skipped, remaining, failed }.
 *      A thrown error -> 500 with no error text.
 *   GET (if exported at all) is 405 and runs nothing. No response ever holds a token, the secret or
 *   an error message.
 */

const { runDailyImport } = vi.hoisted(() => ({ runDailyImport: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/cron/import-job", () => ({ runDailyImport, runImportJob: vi.fn(), CRON_MAX_PARSES: 2 }));
vi.mock("@/lib/supabase/service-client", () => ({
  serviceRoleConfigured: vi.fn(() => Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY)),
  createServiceClient: vi.fn(() => {
    throw new Error("the route never makes a service client itself");
  }),
}));

import * as route from "./route";

type Handler = (req: Request) => Promise<Response> | Response;
const handlers = route as unknown as { POST: Handler; GET?: Handler };

const SECRET = "c0ffee-cron-secret-0123456789abcdefXYZ";
const URL_ = "https://shefmeetschef.netlify.app/api/cron/import";
const COUNTS = { imported: 2, skipped: 5, remaining: 1, failed: 0 };

const post = (headers: Record<string, string> = { authorization: `Bearer ${SECRET}` }) =>
  handlers.POST(new Request(URL_, { method: "POST", headers }));

function expectNoStore(res: Response) {
  expect(res.headers.get("cache-control") ?? "").toMatch(/no-store/);
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");
  runDailyImport.mockReset();
  runDailyImport.mockResolvedValue(COUNTS);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/cron/import", () => {
  it("POST with the right bearer runs the job and returns JSON counts with Cache-Control no-store", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expectNoStore(res);
    expect(res.headers.get("content-type") ?? "").toMatch(/application\/json/);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject(COUNTS);
    for (const v of Object.values(body)) expect(["number", "boolean"]).toContain(typeof v);
    expect(runDailyImport).toHaveBeenCalledTimes(1);
  });

  it("a wrong or missing bearer is 401 and runs nothing", async () => {
    for (const headers of [
      {},
      { authorization: "" },
      { authorization: "Bearer wrong" },
      { authorization: `Basic ${SECRET}` },
      { authorization: `Bearer ${SECRET} ${SECRET}` },
      { authorization: `Bearer  ${SECRET}` },
      { "x-cron-secret": SECRET },
    ] as Record<string, string>[]) {
      const res = await post(headers);
      expect({ headers, status: res.status }).toEqual({ headers, status: 401 });
      expectNoStore(res);
    }
    // the secret in the query string is not accepted either
    const res = await handlers.POST(new Request(`${URL_}?secret=${SECRET}&token=${SECRET}`, { method: "POST" }));
    expect(res.status).toBe(401);
    expect(runDailyImport).not.toHaveBeenCalled();
  });

  it("CRON_SECRET unset is 503 and runs nothing", async () => {
    for (const secret of ["", "too-short-secret"]) {
      vi.stubEnv("CRON_SECRET", secret);
      for (const headers of [{ authorization: `Bearer ${secret}` }, { authorization: "Bearer " }, {}] as Record<string, string>[]) {
        const res = await post(headers);
        expect({ secret, headers, status: res.status }).toEqual({ secret, headers, status: 503 });
        expectNoStore(res);
      }
    }
    expect(runDailyImport).not.toHaveBeenCalled();
  });

  it("without the service key is 503", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const res = await post();
    expect(res.status).toBe(503);
    expectNoStore(res);
    expect(runDailyImport).not.toHaveBeenCalled();
  });

  it("GET is 405", async () => {
    // Next answers 405 by itself when GET is not exported; if it is exported it must be 405 too
    if (handlers.GET) {
      const res = await handlers.GET(new Request(URL_, { headers: { authorization: `Bearer ${SECRET}` } }));
      expect(res.status).toBe(405);
    }
    for (const m of ["PUT", "PATCH", "DELETE"]) expect((route as unknown as Record<string, unknown>)[m]).toBeUndefined();
    expect(runDailyImport).not.toHaveBeenCalled();
  });

  it("the response never contains the token or an error message", async () => {
    // the job fails with secrets in its message
    runDailyImport.mockRejectedValue(new Error("Graph said: Invalid OAuth access_token=IGQWRleaked-token (code 190)"));
    const failed = await post();
    expect(failed.status).toBe(500);
    expectNoStore(failed);
    const failedText = await failed.text();
    for (const leak of ["IGQWRleaked-token", "access_token", "Graph said", "OAuth", SECRET]) expect(failedText).not.toContain(leak);

    // the job hands back more than counts: only the counts go out
    runDailyImport.mockResolvedValue({ ...COUNTS, access_token: "IGQWRleaked-token", failedPosts: [{ error: "Gemini quota" }] });
    const ok = await post();
    expect(ok.status).toBe(200);
    const okText = await ok.text();
    for (const leak of ["IGQWRleaked-token", "access_token", "Gemini quota", SECRET]) expect(okText).not.toContain(leak);
    expect(JSON.parse(okText)).toMatchObject(COUNTS);
  });
});
