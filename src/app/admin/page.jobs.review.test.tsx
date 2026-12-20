import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

/*
 * Task 4 slice E review additions to the /admin "Scheduled jobs" part (page.jobs.test.tsx is
 * unchanged):
 * - A run that started after the last success (or with no success at all) and more than 15
 *   minutes ago, with no last_error, never finished (the function timed out). It shows as an
 *   alert saying the job "did not finish". Started within the last 15 minutes: still running,
 *   no alert.
 * - "The daily import has not succeeded for over 3 days" is computed from last_ok_at, treating a
 *   missing last_ok_at as never (0), so an import that has never succeeded warns too.
 * - A token_refresh failure (last_error set on the token_refresh row, started at or after its last
 *   success) is shown as an alert that names the Instagram token refresh and gives the error.
 */

vi.mock("server-only", () => ({}));

type Result = { data: unknown; error: { message: string } | null };
const { jobs, status } = vi.hoisted(() => ({
  jobs: { current: { data: [], error: null } as Result },
  status: { current: { data: [], error: null } as Result },
}));

const client = {
  from: vi.fn((table: string) => {
    const b: Record<string, unknown> = {};
    const result = (single: boolean): Result => {
      if (table !== "job_runs") return { data: single ? null : [], error: null };
      const rows = (jobs.current.data as unknown[]) ?? [];
      return jobs.current.error ? jobs.current : { data: single ? rows[0] ?? null : rows, error: null };
    };
    for (const m of ["select", "order", "limit", "returns", "in", "is", "or", "neq", "filter", "match", "eq"]) b[m] = () => b;
    b.maybeSingle = async () => result(true);
    b.single = async () => result(true);
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result(false)).then(res, rej);
    return b;
  }),
  rpc: vi.fn(async (fn: string) =>
    fn === "instagram_token_status" ? status.current : { data: null, error: { message: "no rpc here" } },
  ),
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

const NOW = Date.parse("2026-12-03T00:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60 * 1000).toISOString();
const HOUR = 60;
const DAY = 24 * HOUR;

type Run = { job: string; last_started_at: string | null; last_ok_at: string | null; last_error: string | null };
const done = (job: string, minutesAgo: number): Run => ({ job, last_started_at: ago(minutesAgo), last_ok_at: ago(minutesAgo), last_error: null });

beforeEach(() => {
  jobs.current = { data: [done("import", 2 * HOUR), done("cleanup", 2 * HOUR), done("token_refresh", 5 * DAY)], error: null };
  status.current = { data: [{ expires_at: "2027-01-25T00:00:00Z", refreshed_at: ago(5 * DAY) }], error: null };
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

async function alerts(runs: Run[]): Promise<string[]> {
  document.body.innerHTML = "";
  jobs.current = { data: runs, error: null };
  render(await AdminPage({ searchParams: Promise.resolve({}) }));
  return screen.queryAllByRole("alert").map((a) => a.textContent ?? "");
}

describe("admin scheduled jobs (task 4 review)", () => {
  it("a run that started after the last success over 15 minutes ago shows as did not finish", async () => {
    // import started an hour ago, last success yesterday, no error recorded
    let a = await alerts([
      { job: "import", last_started_at: ago(HOUR), last_ok_at: ago(DAY), last_error: null },
      done("cleanup", 2 * HOUR),
    ]);
    expect(a.some((t) => /import/i.test(t) && /did not finish/i.test(t))).toBe(true);

    // cleanup has never succeeded and started 2 hours ago
    a = await alerts([done("import", 2 * HOUR), { job: "cleanup", last_started_at: ago(2 * HOUR), last_ok_at: null, last_error: null }]);
    expect(a.some((t) => /clean ?up/i.test(t) && /did not finish/i.test(t))).toBe(true);

    // started 10 minutes ago: still running, no alert
    a = await alerts([
      { job: "import", last_started_at: ago(10), last_ok_at: ago(DAY), last_error: null },
      done("cleanup", 2 * HOUR),
    ]);
    expect(a.filter((t) => /did not finish/i.test(t))).toEqual([]);

    // finished normally: no alert
    a = await alerts([done("import", 2 * HOUR), done("cleanup", 2 * HOUR)]);
    expect(a.filter((t) => /did not finish|failed|not succeeded/i.test(t))).toEqual([]);
  });

  it("an import that has never succeeded counts as stale", async () => {
    // running right now for the first time: not "did not finish", but it has never succeeded
    const a = await alerts([
      { job: "import", last_started_at: ago(5), last_ok_at: null, last_error: null },
      done("cleanup", 2 * HOUR),
    ]);
    expect(a.some((t) => /import/i.test(t) && /not succeeded/i.test(t))).toBe(true);
    expect(document.body.textContent ?? "").not.toMatch(/Invalid Date|NaN|undefined|\bnull\b/);
  });

  it("shows a failed Instagram token refresh", async () => {
    const a = await alerts([
      done("import", 2 * HOUR),
      done("cleanup", 2 * HOUR),
      { job: "token_refresh", last_started_at: ago(2 * HOUR), last_ok_at: ago(30 * DAY), last_error: "Instagram token refresh failed (code 190)" },
    ]);
    expect(a.some((t) => /refresh/i.test(t) && /instagram/i.test(t) && /code 190/.test(t))).toBe(true);

    // an old error that a later success cleared is not shown
    const b = await alerts([
      done("import", 2 * HOUR),
      done("cleanup", 2 * HOUR),
      { job: "token_refresh", last_started_at: ago(2 * HOUR), last_ok_at: ago(HOUR), last_error: "Instagram token refresh failed (code 190)" },
    ]);
    expect(b.filter((t) => /code 190/.test(t))).toEqual([]);
  });
});
