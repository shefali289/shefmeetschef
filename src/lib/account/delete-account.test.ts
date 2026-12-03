import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/*
 * Contract (src/lib/account/delete-account.ts, server-only):
 *   CONFIRM_PHRASE = "delete my account"
 *   deleteAccount(input: { confirmation: unknown }, deps: DeleteAccountDeps): Promise<DeleteAccountResult>
 *     DeleteAccountDeps = {
 *       supabase: the user's OWN client (RLS applies): rpc(), storage.from("remix-photos").remove()/list();
 *       user: { id } from the verified session;
 *       deleteAuthUser: (id: string) => Promise<{ ok: true } | { ok: false; reason: string }>;
 *     }
 *     DeleteAccountResult = { ok: true } | { ok: false; reason: "confirm" | "admin" | "failed"; error: string }
 *   Order, stopping at the first failure (nothing after it runs):
 *     1. confirmation must equal CONFIRM_PHRASE exactly (case-sensitive) -> else reason "confirm",
 *        error mentions the phrase, and nothing is called.
 *     2. rpc("prepare_account_deletion") -> string[] of object names. Error code SMA01 -> reason
 *        "admin" with a friendly "admins can't delete their account here" message; any other error
 *        -> "failed".
 *     3. storage.from("remix-photos").remove(batch) in batches of at most 100, only for names that
 *        start with "<user.id>/" and have no ".." segment.
 *     4. storage.from("remix-photos").list(user.id, ...) must return no objects (else "failed").
 *     5. deps.deleteAuthUser(deps.user.id) - the verified id, never anything from the input.
 *   Any failure (error result or throw) -> { ok: false, reason: "failed", error: "...try again..." },
 *   never the raw error text.
 */

import { CONFIRM_PHRASE, deleteAccount } from "./delete-account";

const USER = { id: "a0000000-0000-4000-8000-000000000001" };
const OTHER = "b0000000-0000-4000-8000-000000000002";

type Fail = "prepare" | "prepare-throws" | "remove" | "remove-throws" | "list" | "list-not-empty" | "delete-auth" | "admin";

function setup(opts: { names?: string[]; fail?: Fail } = {}) {
  const log: string[] = [];
  const removed: string[][] = [];
  const names = opts.names ?? [`${USER.id}/a.jpg`, `${USER.id}/b.jpg`];
  const bucketsUsed: string[] = [];
  const bucket = {
    remove: vi.fn(async (paths: string[]) => {
      log.push("remove");
      removed.push(paths);
      if (opts.fail === "remove-throws") throw new Error("network down");
      if (opts.fail === "remove") return { data: null, error: { message: "storage error" } };
      return { data: paths.map((name) => ({ name })), error: null };
    }),
    list: vi.fn(async (prefix?: string, _o?: unknown) => {
      log.push(`list:${prefix}`);
      if (opts.fail === "list") return { data: null, error: { message: "storage error" } };
      if (opts.fail === "list-not-empty") return { data: [{ name: "left.jpg", id: "x" }], error: null };
      return { data: [], error: null };
    }),
  };
  const supabase = {
    rpc: vi.fn(async (fn: string) => {
      log.push(`rpc:${fn}`);
      if (opts.fail === "prepare-throws") throw new Error("fetch failed");
      if (opts.fail === "admin") return { data: null, error: { code: "SMA01", message: "admins_cannot_self_delete" } };
      if (opts.fail === "prepare") return { data: null, error: { code: "XX000", message: "internal SECRET" } };
      return { data: names, error: null };
    }),
    from: vi.fn(() => {
      throw new Error("deleteAccount must not write tables directly");
    }),
    storage: {
      from: vi.fn((b: string) => {
        bucketsUsed.push(b);
        return bucket;
      }),
    },
    auth: { admin: { deleteUser: vi.fn() } },
  };
  const deleteAuthUser = vi.fn(async (id: string) => {
    log.push(`deleteAuthUser:${id}`);
    return opts.fail === "delete-auth" ? ({ ok: false, reason: "failed" } as const) : ({ ok: true } as const);
  });
  const deps = { supabase: supabase as never, user: USER, deleteAuthUser };
  return { log, removed, supabase, bucket, deleteAuthUser, deps, bucketsUsed };
}

describe("deleteAccount", () => {
  it("the phrase is 'delete my account'", () => {
    expect(CONFIRM_PHRASE).toBe("delete my account");
  });

  it("refuses without the exact confirmation phrase and calls nothing", async () => {
    for (const confirmation of ["", "delete", "Delete my account", "DELETE MY ACCOUNT", "delete my acount", null, undefined, 42, ["delete my account"]]) {
      const s = setup();
      const res = await deleteAccount({ confirmation }, s.deps);
      expect({ confirmation, ok: res.ok }).toEqual({ confirmation, ok: false });
      if (!res.ok) {
        expect(res.reason).toBe("confirm");
        expect(res.error).toMatch(/delete my account/);
      }
      expect(s.log).toEqual([]);
      expect(s.supabase.rpc).not.toHaveBeenCalled();
      expect(s.deleteAuthUser).not.toHaveBeenCalled();
    }
  });

  it("runs prepare, removes photos, checks the folder is empty, then deletes the auth user, in that order", async () => {
    const s = setup();
    const res = await deleteAccount({ confirmation: "delete my account" }, s.deps);
    expect(res).toEqual({ ok: true });
    expect(s.log).toEqual(["rpc:prepare_account_deletion", "remove", `list:${USER.id}`, `deleteAuthUser:${USER.id}`]);
    expect(s.removed).toEqual([[`${USER.id}/a.jpg`, `${USER.id}/b.jpg`]]);
    expect(new Set(s.bucketsUsed)).toEqual(new Set(["remix-photos"]));
    expect(s.supabase.from).not.toHaveBeenCalled();
    // the user's own client never deletes the auth user itself
    expect(s.supabase.auth.admin.deleteUser).not.toHaveBeenCalled();
  });

  it("with no photos it skips remove but still checks the folder", async () => {
    const s = setup({ names: [] });
    const res = await deleteAccount({ confirmation: "delete my account" }, s.deps);
    expect(res).toEqual({ ok: true });
    expect(s.bucket.remove).not.toHaveBeenCalled();
    expect(s.log).toEqual(["rpc:prepare_account_deletion", `list:${USER.id}`, `deleteAuthUser:${USER.id}`]);
  });

  it("removes photos in batches of 100 and only names inside the user's folder", async () => {
    const mine = Array.from({ length: 250 }, (_, i) => `${USER.id}/${String(i).padStart(3, "0")}.jpg`);
    const foreign = [
      `${OTHER}/theirs.jpg`,
      `${USER.id}/../${OTHER}/x.jpg`,
      `${USER.id}x/lookalike.jpg`,
      `/${USER.id}/abs.jpg`,
      USER.id,
    ];
    const s = setup({ names: [...mine.slice(0, 120), ...foreign, ...mine.slice(120)] });
    const res = await deleteAccount({ confirmation: "delete my account" }, s.deps);
    expect(res).toEqual({ ok: true });
    expect(s.removed.length).toBe(3);
    for (const batch of s.removed) expect(batch.length).toBeLessThanOrEqual(100);
    const all = s.removed.flat();
    expect([...all].sort()).toEqual([...mine].sort());
    for (const f of foreign) expect(all).not.toContain(f);
  });

  it("stops before deleting the auth user when any step fails and says try again", async () => {
    const cases: Fail[] = ["prepare", "prepare-throws", "remove", "remove-throws", "list", "list-not-empty"];
    for (const fail of cases) {
      const s = setup({ fail });
      const res = await deleteAccount({ confirmation: "delete my account" }, s.deps);
      expect({ fail, ok: res.ok }).toEqual({ fail, ok: false });
      if (!res.ok) {
        expect({ fail, reason: res.reason }).toEqual({ fail, reason: "failed" });
        expect(res.error).toMatch(/try again/i);
        expect(res.error).not.toMatch(/SECRET|storage error|network down|fetch failed/);
      }
      expect({ fail, deleted: s.deleteAuthUser.mock.calls.length }).toEqual({ fail, deleted: 0 });
    }
    // later steps never run after an earlier failure
    const p = setup({ fail: "prepare" });
    await deleteAccount({ confirmation: "delete my account" }, p.deps);
    expect(p.log).toEqual(["rpc:prepare_account_deletion"]);
    const r = setup({ fail: "remove" });
    await deleteAccount({ confirmation: "delete my account" }, r.deps);
    expect(r.log).toEqual(["rpc:prepare_account_deletion", "remove"]);

    // the auth delete itself failing is reported the same way
    const d = setup({ fail: "delete-auth" });
    const res = await deleteAccount({ confirmation: "delete my account" }, d.deps);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/try again/i);
  });

  it("admins get the friendly can't-delete message", async () => {
    const s = setup({ fail: "admin" });
    const res = await deleteAccount({ confirmation: "delete my account" }, s.deps);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("admin");
      expect(res.error).toMatch(/admin/i);
      expect(res.error).not.toMatch(/admins_cannot_self_delete|SMA01/);
    }
    expect(s.bucket.remove).not.toHaveBeenCalled();
    expect(s.deleteAuthUser).not.toHaveBeenCalled();
  });

  it("deletes the auth user with the verified session id, never a form value", async () => {
    const s = setup();
    const input = { confirmation: "delete my account", user_id: OTHER, id: OTHER, userId: OTHER } as { confirmation: unknown };
    const res = await deleteAccount(input, s.deps);
    expect(res).toEqual({ ok: true });
    expect(s.deleteAuthUser).toHaveBeenCalledTimes(1);
    expect(s.deleteAuthUser).toHaveBeenCalledWith(USER.id);
    expect(s.log).toContain(`list:${USER.id}`);
    expect(s.log.join(" ")).not.toContain(OTHER);
    // prepare takes no user id at all
    const args = (s.supabase.rpc.mock.calls[0] as unknown[])[1];
    expect(args === undefined || (typeof args === "object" && args !== null && Object.keys(args).length === 0)).toBe(true);
  });
});
