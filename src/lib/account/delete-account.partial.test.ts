import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/*
 * Task 4 slice A review (NIT2): once prepare_account_deletion has run, a later failure (removing
 * photos, the folder check or deleting the auth user) must not say the account "was not deleted".
 * It says the account was not fully deleted, that some remixes or reels may already be removed,
 * and to try again. reason stays "failed". A failure before prepare ran keeps saying nothing was
 * deleted (no "may already" wording).
 */

import { deleteAccount } from "./delete-account";

const USER = { id: "a0000000-0000-4000-8000-000000000001" };
type Fail = "prepare" | "remove" | "remove-throws" | "list" | "list-not-empty" | "delete-auth";

function deps(fail: Fail) {
  const bucket = {
    remove: vi.fn(async (paths: string[]) => {
      if (fail === "remove-throws") throw new Error("network down");
      return fail === "remove" ? { data: null, error: { message: "x" } } : { data: paths.map((name) => ({ name })), error: null };
    }),
    list: vi.fn(async () =>
      fail === "list"
        ? { data: null, error: { message: "x" } }
        : { data: fail === "list-not-empty" ? [{ name: "left.jpg" }] : [], error: null },
    ),
  };
  const supabase = {
    rpc: vi.fn(async () =>
      fail === "prepare" ? { data: null, error: { code: "XX000", message: "x" } } : { data: [`${USER.id}/a.jpg`], error: null },
    ),
    storage: { from: vi.fn(() => bucket) },
  };
  const deleteAuthUser = vi.fn(async () => (fail === "delete-auth" ? ({ ok: false, reason: "failed" } as const) : ({ ok: true } as const)));
  return { supabase: supabase as never, user: USER, deleteAuthUser };
}

const PARTIAL = [/not fully deleted/i, /(some|a few) (of your )?remixes or reels may (already )?(be|have been) (removed|deleted)/i, /try again/i];

describe("deleteAccount partial failure (review NIT2)", () => {
  it("after prepare ran, a later failure says the account was not fully deleted and some remixes or reels may already be removed", async () => {
    for (const fail of ["remove", "remove-throws", "list", "list-not-empty", "delete-auth"] as const) {
      const res = await deleteAccount({ confirmation: "delete my account" }, deps(fail));
      expect({ fail, ok: res.ok }).toEqual({ fail, ok: false });
      if (res.ok) continue;
      expect({ fail, reason: res.reason }).toEqual({ fail, reason: "failed" });
      for (const re of PARTIAL) expect({ fail, re: String(re), match: re.test(res.error) }).toEqual({ fail, re: String(re), match: true });
    }
  });

  it("a failure before prepare ran still says nothing was deleted", async () => {
    const res = await deleteAccount({ confirmation: "delete my account" }, deps("prepare"));
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/try again/i);
    expect(res.error).not.toMatch(/may (already )?(be|have been) (removed|deleted)|not fully deleted/i);
  });
});
