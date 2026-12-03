import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Task 4 review (nit 4): sendSentryTest(prev, formData) is a useActionState action that returns
 * "sent" after capturing one test message, or "off" when SENTRY_DSN is not set (nothing captured).
 * The admin check comes first either way.
 */

vi.mock("server-only", () => ({}));

const { state } = vi.hoisted(() => ({
  state: { user: null as { id: string; email: string } | null, profile: null as { id: string; is_admin: boolean } | null },
}));
function makeClient() {
  return {
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
    from: vi.fn(() => {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) b[m] = () => b;
      b.maybeSingle = async () => ({ data: state.profile, error: null });
      b.single = b.maybeSingle;
      return b;
    }),
  };
}
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn(async () => makeClient()) }));
const { captureMessage, captureException } = vi.hoisted(() => ({
  captureMessage: vi.fn((..._a: unknown[]) => "id"),
  captureException: vi.fn((..._a: unknown[]) => "id"),
}));
vi.mock("@sentry/nextjs", () => ({ captureMessage, captureException, flush: vi.fn(async () => true) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  }),
  notFound: vi.fn(),
}));

import * as actions from "./actions";

const send = actions.sendSentryTest as unknown as (prev: unknown, fd: FormData) => Promise<unknown>;
const ADMIN = { id: "a0000000-0000-4000-8000-000000000001", email: "shef@example.com" };
const USER = { id: "b0000000-0000-4000-8000-000000000002", email: "cook@example.com" };
const sent = () => captureMessage.mock.calls.length + captureException.mock.calls.length;

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  state.user = ADMIN;
  state.profile = { id: ADMIN.id, is_admin: true };
  captureMessage.mockClear();
  captureException.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("sendSentryTest result (review)", () => {
  it('returns "sent" after one test message when SENTRY_DSN is set', async () => {
    vi.stubEnv("SENTRY_DSN", "https://abc123@o1.ingest.sentry.io/1");
    expect(await send(null, new FormData())).toBe("sent");
    expect(sent()).toBe(1);
  });

  it('returns "off" and sends nothing without SENTRY_DSN', async () => {
    vi.stubEnv("SENTRY_DSN", "");
    expect(await send(null, new FormData())).toBe("off");
    expect(sent()).toBe(0);
  });

  it("still refuses a non-admin before saying anything about Sentry", async () => {
    vi.stubEnv("SENTRY_DSN", "");
    state.user = USER;
    state.profile = { id: USER.id, is_admin: false };
    await expect(send(null, new FormData())).rejects.toBeDefined();
    expect(sent()).toBe(0);
  });
});
