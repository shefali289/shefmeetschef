import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

/*
 * Task 4 slice E contract: /admin has a "Scheduled jobs" part, read on the server with the admin's
 * own client (RLS: admins read job_runs; instagram_token_status() is admin-only and never returns
 * the token):
 *   - from("job_runs").select(...) -> rows { job, last_started_at, last_ok_at, last_error }
 *   - rpc("instagram_token_status") -> [{ expires_at, refreshed_at }] (empty when nothing stored)
 * It shows when the daily import and the cleanup last ran (en-NZ date, e.g. "2 Dec 2026") and
 * when the Instagram token expires. It warns (role="alert") when the token expires within 7 days
 * or a job's last run failed (last_error set). Nothing is invented: a job that never ran says so,
 * and a failed read leaves that line out (no "Invalid Date", "NaN" or "null"). It never reads the
 * instagram_token table and never uses the service role.
 */

vi.mock("server-only", () => ({}));

type Result = { data: unknown; error: { message: string } | null };
const { jobs, status, tables } = vi.hoisted(() => ({
  jobs: { current: { data: [], error: null } as Result },
  status: { current: { data: [], error: null } as Result },
  tables: [] as string[],
}));

const client = {
  from: vi.fn((table: string) => {
    tables.push(table);
    const b: Record<string, unknown> = {};
    const result = (single: boolean): Result => {
      if (table !== "job_runs") return { data: single ? null : [], error: null };
      const r = jobs.current;
      if (r.error) return r;
      const rows = (r.data as unknown[]) ?? [];
      return { data: single ? rows[0] ?? null : rows, error: null };
    };
    for (const m of ["select", "order", "limit", "returns", "in", "is", "or", "neq", "filter", "match", "eq"]) b[m] = () => b;
    b.maybeSingle = async () => result(true);
    b.single = async () => result(true);
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result(false)).then(res, rej);
    return b;
  }),
  rpc: vi.fn(async (fn: string) => {
    if (fn === "instagram_token_status") return status.current;
    return { data: null, error: { message: "no rpc here" } };
  }),
};
vi.mock("@/lib/auth/session", () => ({
  adminGate: vi.fn(async () => ({ state: "admin", user: { id: "a1", email: "shef@example.com" }, supabase: client })),
}));
vi.mock("@/lib/moderation/queue", () => ({
  countWaitingRemixes: vi.fn(async () => 0),
  loadModerationQueue: vi.fn(async () => ({ items: [], failed: false })),
  loadBannedUsers: vi.fn(async () => []),
}));
vi.mock("@/lib/supabase/service-client", () => ({
  createServiceClient: vi.fn(() => {
    throw new Error("the admin page must use the admin's own client, not the service role");
  }),
  serviceRoleConfigured: vi.fn(() => true),
}));
vi.mock("@/lib/cron/instagram-token-store", () => ({
  getInstagramAccessToken: vi.fn(async () => {
    throw new Error("the admin page never reads the token");
  }),
  readInstagramToken: vi.fn(async () => {
    throw new Error("the admin page never reads the token");
  }),
  saveInstagramToken: vi.fn(),
}));
vi.mock("./actions", () => ({ importNow: vi.fn(), importBatch: vi.fn(), sendSentryTest: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));

import AdminPage from "./page";

// "now" is 3 December 2026, 1pm in New Zealand
const NOW = "2026-12-03T00:00:00Z";
const IMPORT_RAN = "2026-12-02T00:00:00Z"; // 2 Dec 2026
const CLEANUP_RAN = "2026-11-30T00:00:00Z"; // 30 Nov 2026
const TOKEN_EXPIRES = "2027-01-25T00:00:00Z"; // 25 Jan 2027

function ok(over: Partial<Record<"import" | "cleanup", Record<string, unknown>>> = {}) {
  return [
    { job: "import", last_started_at: IMPORT_RAN, last_ok_at: IMPORT_RAN, last_error: null, ...over.import },
    { job: "cleanup", last_started_at: CLEANUP_RAN, last_ok_at: CLEANUP_RAN, last_error: null, ...over.cleanup },
    { job: "token_refresh", last_started_at: "2026-11-26T00:00:00Z", last_ok_at: "2026-11-26T00:00:00Z", last_error: null },
  ];
}

beforeEach(() => {
  tables.length = 0;
  client.from.mockClear();
  client.rpc.mockClear();
  jobs.current = { data: ok(), error: null };
  status.current = { data: [{ expires_at: TOKEN_EXPIRES, refreshed_at: "2026-11-26T00:00:00Z" }], error: null };
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const page = async () => render(await AdminPage({ searchParams: Promise.resolve({}) }));
const text = () => document.body.textContent ?? "";
const alerts = () => screen.queryAllByRole("alert").map((a) => a.textContent ?? "");

describe("admin home: scheduled jobs", () => {
  it("shows when the daily import and cleanup last ran and the token expiry date", async () => {
    await page();
    expect(client.from).toHaveBeenCalledWith("job_runs");
    expect(client.rpc).toHaveBeenCalledWith("instagram_token_status");
    expect(tables).not.toContain("instagram_token");

    expect(text()).toMatch(/daily import/i);
    expect(text()).toMatch(/2 Dec 2026/);
    expect(text()).toMatch(/clean ?up/i);
    expect(text()).toMatch(/30 Nov 2026/);
    expect(text()).toMatch(/instagram token/i);
    expect(text()).toMatch(/25 Jan 2027/);
    // all is well: no warnings
    expect(alerts().filter((a) => /token|import|clean ?up|job/i.test(a))).toEqual([]);
  });

  it("warns when the token expires within 7 days or a job's last run failed", async () => {
    // the token expires in 5 days
    status.current = { data: [{ expires_at: "2026-12-08T00:00:00Z", refreshed_at: "2026-11-01T00:00:00Z" }], error: null };
    await page();
    expect(alerts().some((a) => /instagram token/i.test(a))).toBe(true);
    document.body.innerHTML = "";

    // the cleanup's last run failed
    status.current = { data: [{ expires_at: TOKEN_EXPIRES, refreshed_at: "2026-11-26T00:00:00Z" }], error: null };
    jobs.current = { data: ok({ cleanup: { last_started_at: "2026-12-02T00:00:00Z", last_error: "storage remove failed" } }), error: null };
    await page();
    expect(alerts().some((a) => /clean ?up/i.test(a))).toBe(true);
    expect(alerts().some((a) => /instagram token/i.test(a))).toBe(false);
    document.body.innerHTML = "";

    // the import's last run failed
    jobs.current = { data: ok({ import: { last_started_at: "2026-12-02T20:00:00Z", last_error: "Gemini quota" } }), error: null };
    await page();
    expect(alerts().some((a) => /import/i.test(a))).toBe(true);
    document.body.innerHTML = "";

    // 8 days left and both jobs fine: no warning
    status.current = { data: [{ expires_at: "2026-12-11T00:00:00Z", refreshed_at: "2026-11-01T00:00:00Z" }], error: null };
    jobs.current = { data: ok(), error: null };
    await page();
    expect(alerts().filter((a) => /token|import|clean ?up|job/i.test(a))).toEqual([]);
  });

  it("says when a job has never run and leaves out what it cannot read", async () => {
    jobs.current = { data: [], error: null };
    status.current = { data: [], error: null };
    await page();
    expect(text()).toMatch(/daily import/i);
    expect(text()).toMatch(/not run yet|never run|has not run/i);
    expect(text()).not.toMatch(/Invalid Date|NaN|undefined|\bnull\b/);
    document.body.innerHTML = "";

    jobs.current = { data: null, error: { message: "permission denied for table job_runs" } };
    status.current = { data: null, error: { message: "permission denied for function instagram_token_status" } };
    await page();
    expect(text()).not.toMatch(/permission denied|Invalid Date|NaN|undefined|\bnull\b/);
    // the rest of the page still renders
    expect(screen.getByRole("heading", { name: /^admin$/i })).toBeInTheDocument();
  });
});
