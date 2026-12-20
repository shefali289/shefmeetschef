import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

/*
 * Task 4 slice D contract: /admin shows "Gemini today: <calls> of <budget>", read on the server
 * with the admin's own client (RLS: admins read gemini_calls) from today's NZ row
 * (eq("day", <NZ date YYYY-MM-DD>)). No row yet means 0 calls. The budget is GEMINI_DAILY_BUDGET,
 * default 200. When the read fails the line is left out (never "0 of 200" from an error).
 */

vi.mock("server-only", () => ({}));

type Result = { data: unknown; error: { message: string } | null };
const { geminiResult, geminiFilters } = vi.hoisted(() => ({
  geminiResult: { current: { data: null, error: null } as Result },
  geminiFilters: [] as [string, unknown][],
}));

const client = {
  from: vi.fn((table: string) => {
    const b: Record<string, unknown> = {};
    const result = (single: boolean): Result => {
      if (table !== "gemini_calls") return { data: single ? null : [], error: null };
      const r = geminiResult.current;
      if (r.error) return r;
      const row = r.data as Record<string, unknown> | null;
      return { data: single ? row : row ? [row] : [], error: null };
    };
    for (const m of ["select", "order", "limit", "returns", "in", "is", "or", "neq", "filter", "match"]) b[m] = () => b;
    b.eq = (col: string, val: unknown) => {
      if (table === "gemini_calls") geminiFilters.push([col, val]);
      return b;
    };
    b.maybeSingle = async () => result(true);
    b.single = async () => result(true);
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result(false)).then(res, rej);
    return b;
  }),
  rpc: vi.fn(async () => ({ data: null, error: { message: "no rpc here" } })),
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
vi.mock("./actions", () => ({ importNow: vi.fn(), importBatch: vi.fn(), sendSentryTest: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));

import AdminPage from "./page";

beforeEach(() => {
  geminiFilters.length = 0;
  geminiResult.current = { data: null, error: null };
  vi.useFakeTimers({ toFake: ["Date"] });
  // 12:00 UTC on 3 December is 4 December in New Zealand
  vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const page = async () => render(await AdminPage({ searchParams: Promise.resolve({}) }));

describe("admin home: Gemini usage", () => {
  it("shows Gemini today: <calls> of <budget>", async () => {
    vi.stubEnv("GEMINI_DAILY_BUDGET", "200");
    geminiResult.current = { data: { day: "2026-12-04", calls: 120, alerted_at: null }, error: null };
    await page();
    expect(screen.getByText(/Gemini today: 120 of 200/)).toBeInTheDocument();
    expect(client.from).toHaveBeenCalledWith("gemini_calls");
    // today's row in New Zealand, not the UTC date
    expect(geminiFilters).toContainEqual(["day", "2026-12-04"]);
  });

  it("uses the default budget of 200 and 0 calls when there is no row today", async () => {
    vi.stubEnv("GEMINI_DAILY_BUDGET", "");
    geminiResult.current = { data: null, error: null };
    await page();
    expect(screen.getByText(/Gemini today: 0 of 200/)).toBeInTheDocument();
  });

  it("shows nothing when the read fails", async () => {
    vi.stubEnv("GEMINI_DAILY_BUDGET", "200");
    geminiResult.current = { data: null, error: { message: "permission denied for table gemini_calls" } };
    await page();
    expect(screen.queryByText(/Gemini today/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/permission denied|NaN|undefined|null of/);
    // the rest of the page still renders
    expect(screen.getByRole("heading", { name: /^admin$/i })).toBeInTheDocument();
  });
});
