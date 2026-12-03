import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/*
 * Task 4 slice A review (NIT1): after a successful deletion, deleteAccountAction calls
 * supabase.auth.signOut({ scope: "local" }) (the auth user is already gone, so only this session's
 * cookies are cleared) and redirects to /goodbye even when signOut throws or returns an error.
 */

const USER = { id: "a0000000-0000-4000-8000-000000000001", email: "cook@example.com" };

const signOut = vi.fn(async (_opts?: unknown) => ({ error: null as unknown }));
const client = {
  auth: { getUser: vi.fn(async () => ({ data: { user: USER }, error: null })), signOut },
  rpc: vi.fn(),
  from: vi.fn(),
  storage: { from: vi.fn() },
};

const { createSupabaseServerClient, redirect, deleteAccount } = vi.hoisted(() => ({
  createSupabaseServerClient: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  }),
  deleteAccount: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient }));
vi.mock("@/lib/account/delete-account", () => ({ deleteAccount, CONFIRM_PHRASE: "delete my account" }));
vi.mock("@/lib/supabase/service-account", () => ({
  deleteAuthUser: vi.fn(async () => ({ ok: true })),
  accountDeletionConfigured: vi.fn(() => true),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));
vi.mock("next/navigation", () => ({ redirect, notFound: vi.fn() }));

import { deleteAccountAction } from "./actions";

function form() {
  const fd = new FormData();
  fd.set("confirmation", "delete my account");
  return fd;
}

async function redirectOf(p: Promise<unknown>): Promise<string> {
  const err = (await p.then(
    () => {
      throw new Error("expected a redirect");
    },
    (e: unknown) => e,
  )) as { digest?: string };
  expect(err.digest).toMatch(/^NEXT_REDIRECT;/);
  return err.digest!.slice("NEXT_REDIRECT;".length);
}

beforeEach(() => {
  createSupabaseServerClient.mockReset();
  createSupabaseServerClient.mockImplementation(async () => client);
  signOut.mockReset();
  signOut.mockImplementation(async () => ({ error: null }));
  redirect.mockClear();
});

describe("deleteAccountAction sign-out (review NIT1)", () => {
  it("signs out with scope local", async () => {
    expect(await redirectOf(deleteAccountAction({}, form()))).toBe("/goodbye");
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("still redirects to /goodbye when signOut returns an error", async () => {
    signOut.mockImplementation(async () => ({ error: { message: "User not found" } }));
    expect(await redirectOf(deleteAccountAction({}, form()))).toBe("/goodbye");
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("still redirects to /goodbye when signOut throws", async () => {
    signOut.mockImplementation(async () => {
      throw new Error("fetch failed");
    });
    expect(await redirectOf(deleteAccountAction({}, form()))).toBe("/goodbye");
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});
