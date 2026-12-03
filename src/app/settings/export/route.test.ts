// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

/*
 * Contract (src/app/settings/export/route.ts): GET /settings/export downloads the signed-in user's
 * data. No other method is exported.
 * - Not configured (createSupabaseServerClient() is null): 404, no data read.
 * - Signed out (auth.getUser() has no user): redirect (302, 303 or 307) to /sign-in?next=%2Fsettings.
 * - Signed in: buildDataExport({ supabase: <the user's client>, user: { id, email } from getUser() })
 *   from @/lib/account/export, sent as pretty or compact JSON:
 *     200, Content-Type application/json,
 *     Content-Disposition: attachment; filename="shefmeetschef-data-<YYYY-MM-DD NZ date>.json"
 *     Cache-Control containing no-store and private, X-Content-Type-Options: nosniff.
 * - buildDataExport throws: 500, no-store, and the body holds no error text.
 */

const { createSupabaseServerClient, buildDataExport } = vi.hoisted(() => ({
  createSupabaseServerClient: vi.fn(),
  buildDataExport: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient }));
vi.mock("@/lib/account/export", () => ({ buildDataExport }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));

import * as route from "./route";

const ORIGIN = "http://localhost:3000";
const USER = { id: "a0000000-0000-4000-8000-000000000001", email: "cook@example.com" };
let currentUser: typeof USER | null = USER;
const client = { auth: { getUser: vi.fn(async () => ({ data: { user: currentUser }, error: null })) } };

const get = () => new NextRequest(`${ORIGIN}/settings/export`, { method: "GET" });
const GET = () => (route as unknown as { GET: (r: NextRequest) => Promise<Response> }).GET(get());

beforeEach(() => {
  currentUser = USER;
  createSupabaseServerClient.mockReset();
  createSupabaseServerClient.mockImplementation(async () => client);
  buildDataExport.mockReset();
  buildDataExport.mockImplementation(async () => ({
    profile: { name: "Cook" },
    email: USER.email,
    exported_at: "2026-12-03T12:30:00.000Z",
    photo_links: [],
  }));
});
afterEach(() => vi.useRealTimers());

describe("/settings/export", () => {
  it("exports GET only", () => {
    expect(typeof (route as Record<string, unknown>).GET).toBe("function");
    for (const m of ["POST", "PUT", "DELETE", "PATCH"]) expect((route as Record<string, unknown>)[m]).toBeUndefined();
  });

  it("signed-out redirects to sign-in with next /settings", async () => {
    currentUser = null;
    const res = await GET();
    expect([302, 303, 307]).toContain(res.status);
    const loc = new URL(res.headers.get("location")!, ORIGIN);
    expect(loc.origin).toBe(ORIGIN);
    expect(loc.pathname).toBe("/sign-in");
    expect(loc.searchParams.get("next")).toBe("/settings");
    expect(buildDataExport).not.toHaveBeenCalled();
  });

  it("not configured is 404", async () => {
    createSupabaseServerClient.mockImplementation(async () => null);
    const res = await GET();
    expect(res.status).toBe(404);
    expect(buildDataExport).not.toHaveBeenCalled();
  });

  it("returns JSON as an attachment named shefmeetschef-data-<NZ date>.json", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 12:30 UTC on 3 December is already 4 December in New Zealand (NZDT, UTC+13)
    vi.setSystemTime(new Date("2026-12-03T12:30:00Z"));
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="shefmeetschef-data-2026-12-04.json"');
    const body = JSON.parse(await res.text());
    expect(body).toMatchObject({ profile: { name: "Cook" }, email: USER.email });

    expect(buildDataExport).toHaveBeenCalledTimes(1);
    const deps = buildDataExport.mock.calls[0][0] as { supabase: unknown; user: { id: string; email: string | null } };
    expect(deps.supabase).toBe(client);
    expect(deps.user).toMatchObject({ id: USER.id, email: USER.email });
  });

  it("sends Cache-Control no-store, private and X-Content-Type-Options nosniff", async () => {
    const res = await GET();
    const cc = res.headers.get("cache-control") ?? "";
    expect(cc).toMatch(/no-store/);
    expect(cc).toMatch(/private/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("a failed export is 500 with no error details", async () => {
    buildDataExport.mockImplementation(async () => {
      throw new Error("permission denied for function export_my_data SECRET-DETAIL");
    });
    const res = await GET();
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control") ?? "").toMatch(/no-store/);
    const body = await res.text();
    expect(body).not.toMatch(/SECRET-DETAIL|permission denied|export_my_data/);
  });
});
