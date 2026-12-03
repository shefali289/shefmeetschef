// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Task 4 slice D contract (src/app/api/health/route.ts), for UptimeRobot:
 *   GET  -> 200, JSON {"status":"ok"}, Cache-Control no-store.
 *   HEAD -> 200, Cache-Control no-store, no body.
 *   It reads no env var, makes no fetch and no Supabase call, and has no write handler
 *   (no POST, PUT, PATCH or DELETE). The middleware already skips /api/health.
 */

const { createServerClient, createClient, createSupabaseServerClient, createServiceClient } = vi.hoisted(() => ({
  createServerClient: vi.fn(),
  createClient: vi.fn(),
  createSupabaseServerClient: vi.fn(),
  createServiceClient: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/ssr", () => ({ createServerClient, createBrowserClient: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient }));
vi.mock("@/lib/supabase/service-client", () => ({ createServiceClient, serviceRoleConfigured: vi.fn() }));

import * as route from "./route";

const SECRETISH = /SUPABASE|GEMINI|SENTRY|TURNSTILE|CRON|INSTAGRAM|YOUTUBE|SECRET|KEY|TOKEN|DSN|DB_URL|BACKUP|CONTACT|PASS/i;

let fetchSpy: ReturnType<typeof vi.fn>;
let envReads: string[];
let realEnv: NodeJS.ProcessEnv;

beforeEach(() => {
  fetchSpy = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetchSpy);
  // tempt it: every secret is set
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key-value");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-secret");
  vi.stubEnv("GEMINI_API_KEY", "gemini-secret");
  vi.stubEnv("SENTRY_DSN", "https://abc@o1.ingest.sentry.io/1");
  vi.stubEnv("TURNSTILE_SECRET_KEY", "turnstile-secret");
  vi.stubEnv("CRON_SECRET", "cron-secret-cron-secret-cron-secret");
  envReads = [];
  realEnv = process.env;
  process.env = new Proxy(realEnv, {
    get(target, key, receiver) {
      if (typeof key === "string") envReads.push(key);
      return Reflect.get(target, key, receiver);
    },
  });
});
afterEach(() => {
  process.env = realEnv;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const call = async (method: "GET" | "HEAD") => {
  const handler = (route as Record<string, unknown>)[method] as ((req: Request) => Response | Promise<Response>) | undefined;
  expect(handler, `${method} is exported`).toBeTypeOf("function");
  return handler!(new Request("https://shefmeetschef.netlify.app/api/health", { method }));
};

describe("/api/health", () => {
  it('GET and HEAD return 200 with {"status":"ok"} and Cache-Control no-store', async () => {
    const get = await call("GET");
    expect(get.status).toBe(200);
    expect(get.headers.get("cache-control") ?? "").toMatch(/\bno-store\b/);
    expect(get.headers.get("content-type") ?? "").toMatch(/^application\/json/);
    expect(await get.json()).toEqual({ status: "ok" });

    const head = await call("HEAD");
    expect(head.status).toBe(200);
    expect(head.headers.get("cache-control") ?? "").toMatch(/\bno-store\b/);
    expect(await head.text()).toBe("");
  });

  it("reads no env var and makes no fetch or Supabase call", async () => {
    const res = await call("GET");
    const body = await res.text();
    await call("HEAD");
    expect(envReads.filter((k) => SECRETISH.test(k))).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    for (const spy of [createServerClient, createClient, createSupabaseServerClient, createServiceClient]) {
      expect(spy).not.toHaveBeenCalled();
    }
    // nothing secret in the answer, and no handler that could write
    for (const secret of ["service-role-secret", "gemini-secret", "turnstile-secret", "cron-secret", "abc.supabase.co", "sentry"]) {
      expect(body).not.toContain(secret);
    }
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect({ method, exported: method in route }).toEqual({ method, exported: false });
    }
  });
});
