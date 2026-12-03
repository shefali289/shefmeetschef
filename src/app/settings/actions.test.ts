import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/*
 * Contract (src/app/settings/actions.ts, "use server"):
 *   deleteAccountAction(prev: DeleteAccountState, formData{ confirmation }) -> Promise<DeleteAccountState>
 *     DeleteAccountState = { error?: string; contact?: boolean }
 * - Gets the user's own client and verified user with requireUserClient() (@/lib/auth/session).
 *   NotSignedInError (signed out, or sign-in not set up) -> redirect("/sign-in?next=%2Fsettings").
 * - accountDeletionConfigured() false (no service key) -> { error: "...not set up yet...",
 *   contact: true } (the form then links to /contact). Nothing is deleted or prepared.
 * - Otherwise deleteAccount({ confirmation }, { supabase, user: { id: <verified id> },
 *   deleteAuthUser }) from @/lib/account/delete-account, with deleteAuthUser from
 *   @/lib/supabase/service-account. Any user id in the form is ignored.
 * - { ok: false, error } -> { error } (admins also get contact: true). No sign-out, no redirect.
 * - { ok: true } -> supabase.auth.signOut(), then redirect("/goodbye").
 */

const USER = { id: "a0000000-0000-4000-8000-000000000001", email: "cook@example.com" };
const OTHER = "b0000000-0000-4000-8000-000000000002";

const state: { user: typeof USER | null } = { user: USER };
const signOut = vi.fn(async () => ({ error: null }));
const client = {
  auth: { getUser: vi.fn(async () => ({ data: { user: state.user }, error: null })), signOut },
  rpc: vi.fn(),
  from: vi.fn(),
  storage: { from: vi.fn() },
};

const { createSupabaseServerClient, redirect, deleteAccount, deleteAuthUser, accountDeletionConfigured, sessionSpy } = vi.hoisted(() => ({
  createSupabaseServerClient: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  }),
  deleteAccount: vi.fn(),
  deleteAuthUser: vi.fn(async (_id: string) => ({ ok: true }) as const),
  accountDeletionConfigured: vi.fn(() => true),
  sessionSpy: { requireUserClient: null as null | ReturnType<typeof vi.fn> },
}));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient }));
vi.mock("@/lib/account/delete-account", () => ({ deleteAccount, CONFIRM_PHRASE: "delete my account" }));
vi.mock("@/lib/supabase/service-account", () => ({ deleteAuthUser, accountDeletionConfigured }));
vi.mock("@/lib/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/session")>();
  const requireUserClient = vi.fn(actual.requireUserClient);
  sessionSpy.requireUserClient = requireUserClient;
  return { ...actual, requireUserClient };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));
vi.mock("next/navigation", () => ({
  redirect,
  notFound: vi.fn(() => {
    throw Object.assign(new Error("NEXT_NOT_FOUND"), { digest: "NEXT_NOT_FOUND" });
  }),
}));

import { deleteAccountAction } from "./actions";

function form(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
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
  state.user = USER;
  createSupabaseServerClient.mockReset();
  createSupabaseServerClient.mockImplementation(async () => client);
  redirect.mockClear();
  signOut.mockClear();
  deleteAccount.mockReset();
  // like the real one: calls deleteAuthUser with the id it was given in deps
  deleteAccount.mockImplementation(async (_input: unknown, deps: { user: { id: string }; deleteAuthUser: (id: string) => Promise<unknown> }) => {
    await deps.deleteAuthUser(deps.user.id);
    return { ok: true };
  });
  deleteAuthUser.mockClear();
  accountDeletionConfigured.mockReset();
  accountDeletionConfigured.mockImplementation(() => true);
  sessionSpy.requireUserClient?.mockClear();
});

describe("deleteAccountAction", () => {
  it("deleteAccountAction uses requireUserClient and the verified user id", async () => {
    await redirectOf(deleteAccountAction({}, form({ confirmation: "delete my account", user_id: OTHER, id: OTHER })));
    expect(sessionSpy.requireUserClient).toHaveBeenCalled();
    expect(deleteAccount).toHaveBeenCalledTimes(1);
    const [input, deps] = deleteAccount.mock.calls[0] as [{ confirmation: unknown }, { supabase: unknown; user: { id: string } }];
    expect(input.confirmation).toBe("delete my account");
    expect(deps.supabase).toBe(client);
    expect(deps.user.id).toBe(USER.id);
    expect(deleteAuthUser).toHaveBeenCalledTimes(1);
    expect(deleteAuthUser).toHaveBeenCalledWith(USER.id);
    expect(JSON.stringify(deleteAccount.mock.calls[0][1] ?? {})).not.toContain(OTHER);
  });

  it("signed-out redirects to sign-in", async () => {
    state.user = null;
    expect(await redirectOf(deleteAccountAction({}, form({ confirmation: "delete my account" })))).toBe("/sign-in?next=%2Fsettings");
    expect(deleteAccount).not.toHaveBeenCalled();
    expect(deleteAuthUser).not.toHaveBeenCalled();

    // sign-in not set up at all: also sent to sign-in (which says it is not set up), nothing deleted
    createSupabaseServerClient.mockImplementation(async () => null);
    expect(await redirectOf(deleteAccountAction({}, form({ confirmation: "delete my account" })))).toBe("/sign-in?next=%2Fsettings");
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it("without the service key says deletion is not set up yet and links to /contact", async () => {
    accountDeletionConfigured.mockImplementation(() => false);
    const res = await deleteAccountAction({}, form({ confirmation: "delete my account" }));
    expect(res.error).toMatch(/not set up yet/i);
    expect(res.contact).toBe(true);
    // nothing is prepared or deleted when the last step could not run
    expect(deleteAccount).not.toHaveBeenCalled();
    expect(client.rpc).not.toHaveBeenCalled();
    expect(deleteAuthUser).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("a failure returns the friendly error and keeps the user signed in", async () => {
    deleteAccount.mockImplementation(async () => ({ ok: false, reason: "failed", error: "Something went wrong. Please try again." }));
    const res = await deleteAccountAction({}, form({ confirmation: "delete my account" }));
    expect(res.error).toBe("Something went wrong. Please try again.");
    expect(signOut).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();

    deleteAccount.mockImplementation(async () => ({ ok: false, reason: "admin", error: "Admins can't delete their account here." }));
    const admin = await deleteAccountAction({}, form({ confirmation: "delete my account" }));
    expect(admin.error).toMatch(/admin/i);
    expect(admin.contact).toBe(true);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("on success signs out and redirects to /goodbye", async () => {
    expect(await redirectOf(deleteAccountAction({}, form({ confirmation: "delete my account" })))).toBe("/goodbye");
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});
