import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Task 4 slice D addition (src/app/admin/actions.ts, "use server"):
 *   sendSentryTest() checks admin on the server (requireAdminClient, like the other admin actions:
 *   signed out -> redirect to /sign-in?next=%2Fadmin; signed in but not admin -> throws). Only for
 *   an admin it sends exactly one test event to Sentry (captureMessage or captureException) that
 *   names no person: no email, no user id. Nothing touches the database.
 */

vi.mock("server-only", () => ({}));

const { state } = vi.hoisted(() => ({
  state: {
    user: null as { id: string; email: string } | null,
    profile: null as { id: string; is_admin: boolean } | null,
    tables: [] as string[],
  },
}));

function makeClient() {
  return {
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
    from: vi.fn((table: string) => {
      state.tables.push(table);
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "insert", "update", "delete", "upsert"]) b[m] = () => b;
      b.maybeSingle = async () => ({ data: table === "profiles" ? state.profile : null, error: null });
      b.single = b.maybeSingle;
      b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res);
      return b;
    }),
    rpc: vi.fn(async () => ({ data: null, error: null })),
  };
}

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => (process.env.NEXT_PUBLIC_SUPABASE_URL ? makeClient() : null)),
}));
const { captureMessage, captureException, flush } = vi.hoisted(() => ({
  captureMessage: vi.fn((..._args: unknown[]) => "event-id"),
  captureException: vi.fn((..._args: unknown[]) => "event-id"),
  flush: vi.fn(async () => true),
}));
vi.mock("@sentry/nextjs", () => ({ captureMessage, captureException, flush }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  }),
  notFound: vi.fn(() => {
    throw Object.assign(new Error("NEXT_NOT_FOUND"), { digest: "NEXT_NOT_FOUND" });
  }),
}));

import { sendSentryTest } from "./actions";

const ADMIN = { id: "a0000000-0000-4000-8000-000000000001", email: "shef@example.com" };
const USER = { id: "b0000000-0000-4000-8000-000000000002", email: "cook@example.com" };

const sentToSentry = () => captureMessage.mock.calls.length + captureException.mock.calls.length;

async function settle(p: Promise<unknown>): Promise<{ redirected?: string; error?: unknown; ok?: boolean }> {
  try {
    await p;
    return { ok: true };
  } catch (e) {
    const digest = (e as { digest?: string }).digest;
    if (digest?.startsWith("NEXT_REDIRECT;")) return { redirected: digest.slice("NEXT_REDIRECT;".length) };
    return { error: e };
  }
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("SENTRY_DSN", "https://abc123@o1.ingest.sentry.io/1");
  state.user = null;
  state.profile = null;
  state.tables = [];
  captureMessage.mockClear();
  captureException.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("sendSentryTest", () => {
  it("sendSentryTest checks admin on the server and captures one test message", async () => {
    // signed out: sent to sign-in, nothing reaches Sentry
    const anon = await settle(sendSentryTest());
    expect(anon.redirected).toBe("/sign-in?next=%2Fadmin");
    expect(sentToSentry()).toBe(0);

    // a signed-in cook who is not an admin is refused
    state.user = USER;
    state.profile = { id: USER.id, is_admin: false };
    const cook = await settle(sendSentryTest());
    expect(cook.ok).toBeUndefined();
    expect(sentToSentry()).toBe(0);

    // the admin sends exactly one test event
    state.user = ADMIN;
    state.profile = { id: ADMIN.id, is_admin: true };
    const admin = await settle(sendSentryTest());
    expect(admin.error).toBeUndefined();
    expect(sentToSentry()).toBe(1);
    const payload = JSON.stringify([...captureMessage.mock.calls, ...captureException.mock.calls.map((c) => [String(c[0]), c.slice(1)])]);
    expect(payload).toMatch(/test/i);
    expect(payload).not.toContain(ADMIN.email);
    expect(payload).not.toContain(ADMIN.id);

    // only the admin check read the database; nothing was written
    expect(state.tables.every((t) => t === "profiles")).toBe(true);
  });
});
