// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Task 4 slice E contract (src/lib/cron/instagram-token-store.ts, server-only). The only module
 * that reads or writes public.instagram_token, through createServiceClient() (RLS keeps everyone
 * else out). Exports exactly these functions and never a client:
 *   readInstagramToken() -> { access_token, expires_at, refreshed_at, env_token_sha256 } | null
 *     from("instagram_token").select(...).eq("id", 1).maybeSingle(). Null when there is no row
 *     or the service role is not configured (createServiceClient null).
 *     CHANGED IN TASK 4 REVIEW: a read error (or a throw) now rejects instead of returning null, so
 *     the import job can tell "no row" from "could not read" and never seeds over a good token.
 *   saveInstagramToken({ access_token, expires_at, env_token_sha256 }) upserts
 *     { id: 1, access_token, expires_at, env_token_sha256, refreshed_at: <now ISO> } with
 *     onConflict "id". Throws (a message without the token) when the write fails or there is no
 *     service role.
 *   getInstagramAccessToken() -> the stored token, else INSTAGRAM_ACCESS_TOKEN, else null
 *     (an empty env value counts as unset). Never throws.
 *     CHANGED IN TASK 4 REVIEW: the stored token is only used while its env_token_sha256 matches
 *     sha256(INSTAGRAM_ACCESS_TOKEN) (or the env is unset); see instagram-token-store.review.test.ts.
 */

vi.mock("server-only", () => ({}));

type Result = { data: unknown; error: { message: string } | null };
const { state, createServiceClient } = vi.hoisted(() => {
  const state = {
    configured: true,
    read: { data: null, error: null } as { data: unknown; error: { message: string } | null } | "throw",
    write: { data: null, error: null } as { data: unknown; error: { message: string } | null },
    calls: [] as { table: string; op: string; args: unknown[] }[],
  };
  const client = {
    from: (table: string) => {
      const b: Record<string, unknown> = {};
      const record = (op: string) => (...args: unknown[]) => {
        state.calls.push({ table, op, args });
        return b;
      };
      for (const m of ["select", "eq", "limit", "order"]) b[m] = record(m);
      b.upsert = (...args: unknown[]) => {
        state.calls.push({ table, op: "upsert", args });
        return Promise.resolve(state.write);
      };
      b.update = record("update");
      b.insert = (...args: unknown[]) => {
        state.calls.push({ table, op: "insert", args });
        return Promise.resolve(state.write);
      };
      b.maybeSingle = async () => {
        state.calls.push({ table, op: "maybeSingle", args: [] });
        if (state.read === "throw") throw new Error("fetch failed");
        return state.read;
      };
      b.single = b.maybeSingle;
      return b;
    },
    rpc: async () => ({ data: null, error: { message: "no rpc" } }),
    storage: { from: () => { throw new Error("no storage here"); } },
  };
  return { state, createServiceClient: vi.fn(() => (state.configured ? client : null)) };
});
vi.mock("@/lib/supabase/service-client", () => ({
  createServiceClient,
  serviceRoleConfigured: vi.fn(() => state.configured),
}));

import * as store from "./instagram-token-store";
import { getInstagramAccessToken, readInstagramToken, saveInstagramToken } from "./instagram-token-store";

// CHANGED IN TASK 4 REVIEW: the stored row now carries the sha256 of the env token used in these
// tests, so it still counts as the current token (it was "abc123").
const ROW = {
  access_token: "IGQWRstored-token-0123456789",
  expires_at: "2027-01-25T00:00:00+00:00",
  refreshed_at: "2026-11-26T00:00:00+00:00",
  env_token_sha256: createHash("sha256").update("IGQWRenv-token-9876543210").digest("hex"),
};

beforeEach(() => {
  state.configured = true;
  state.read = { data: ROW, error: null } satisfies Result;
  state.write = { data: null, error: null };
  state.calls = [];
  createServiceClient.mockClear();
  vi.stubEnv("INSTAGRAM_ACCESS_TOKEN", "IGQWRenv-token-9876543210");
});
afterEach(() => vi.unstubAllEnvs());

describe("instagram token store", () => {
  it("getInstagramAccessToken returns the stored token, else the env token, else null", async () => {
    await expect(getInstagramAccessToken()).resolves.toBe(ROW.access_token);
    // it read the single row of instagram_token
    expect(state.calls.every((c) => c.table === "instagram_token")).toBe(true);
    expect(state.calls).toContainEqual({ table: "instagram_token", op: "eq", args: ["id", 1] });

    // no row stored
    state.read = { data: null, error: null };
    await expect(getInstagramAccessToken()).resolves.toBe("IGQWRenv-token-9876543210");
    // the read fails or throws
    state.read = { data: null, error: { message: "permission denied" } };
    await expect(getInstagramAccessToken()).resolves.toBe("IGQWRenv-token-9876543210");
    state.read = "throw";
    await expect(getInstagramAccessToken()).resolves.toBe("IGQWRenv-token-9876543210");
    // no service role at all
    state.read = { data: ROW, error: null };
    state.configured = false;
    await expect(getInstagramAccessToken()).resolves.toBe("IGQWRenv-token-9876543210");
    // and nothing anywhere
    vi.stubEnv("INSTAGRAM_ACCESS_TOKEN", "");
    await expect(getInstagramAccessToken()).resolves.toBeNull();
    state.configured = true;
    state.read = { data: null, error: null };
    await expect(getInstagramAccessToken()).resolves.toBeNull();
  });

  it("readInstagramToken returns the row or null", async () => {
    await expect(readInstagramToken()).resolves.toMatchObject(ROW);
    state.read = { data: null, error: null };
    await expect(readInstagramToken()).resolves.toBeNull();
    // CHANGED IN TASK 4 REVIEW: a read error or a throw now rejects (it was null)
    state.read = { data: null, error: { message: "boom" } };
    await expect(readInstagramToken()).rejects.toBeInstanceOf(Error);
    state.read = "throw";
    await expect(readInstagramToken()).rejects.toBeInstanceOf(Error);
    state.configured = false;
    await expect(readInstagramToken()).resolves.toBeNull();
  });

  it("saveInstagramToken upserts the single row (id 1)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T00:00:00Z"));
    try {
      await saveInstagramToken({ access_token: "IGQWRnew", expires_at: "2027-02-01T00:00:00.000Z", env_token_sha256: "abc123" });
    } finally {
      vi.useRealTimers();
    }
    const upserts = state.calls.filter((c) => c.op === "upsert");
    expect(upserts).toHaveLength(1);
    expect(upserts[0].table).toBe("instagram_token");
    const [row, opts] = upserts[0].args as [Record<string, unknown>, { onConflict?: string } | undefined];
    expect(row).toEqual({
      id: 1,
      access_token: "IGQWRnew",
      expires_at: "2027-02-01T00:00:00.000Z",
      env_token_sha256: "abc123",
      refreshed_at: "2026-12-03T00:00:00.000Z",
    });
    expect(opts?.onConflict).toBe("id");

    // a failed write throws, without the token in the message
    state.write = { data: null, error: { message: "permission denied" } };
    const err = await saveInstagramToken({ access_token: "IGQWRnew", expires_at: "2027-02-01T00:00:00.000Z", env_token_sha256: null }).then(
      () => null,
      (e: Error) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(err?.message).not.toContain("IGQWRnew");
    // no service role: refuses rather than pretending
    state.write = { data: null, error: null };
    state.configured = false;
    await expect(
      saveInstagramToken({ access_token: "IGQWRnew", expires_at: "2027-02-01T00:00:00.000Z", env_token_sha256: null }),
    ).rejects.toBeInstanceOf(Error);
  });

  it("exports no raw client", () => {
    expect(Object.keys(store).sort()).toEqual(["getInstagramAccessToken", "readInstagramToken", "saveInstagramToken"]);
    for (const v of Object.values(store)) expect(typeof v).toBe("function");
    const src = readFileSync(join(__dirname, "instagram-token-store.ts"), "utf8");
    expect(src).toMatch(/^\s*import\s+["']server-only["'];?\s*$/m);
    expect(src).toMatch(/createServiceClient/);
    // the key is read only by the factory
    expect(src).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
  });
});
