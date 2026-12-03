// @vitest-environment node
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Task 4 slice E review additions to src/lib/cron/instagram-token-store.ts:
 * - getInstagramAccessToken() returns INSTAGRAM_ACCESS_TOKEN when it is set and sha256(env) differs
 *   from the stored env_token_sha256 (Shefali pasted a new token; the stored one came from the old
 *   one). The stored token is used when the hashes match or the env is unset.
 * - readInstagramToken() rejects on a database error or a throw; it is null only when there is no
 *   row (or no service role). getInstagramAccessToken() still never throws: a read error falls
 *   back to the env token.
 */

vi.mock("server-only", () => ({}));

const { state, createServiceClient } = vi.hoisted(() => {
  const state = {
    read: { data: null, error: null } as { data: unknown; error: { message: string } | null } | "throw",
  };
  const client = {
    from: () => {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "limit", "order"]) b[m] = () => b;
      b.maybeSingle = async () => {
        if (state.read === "throw") throw new Error("fetch failed");
        return state.read;
      };
      b.single = b.maybeSingle;
      return b;
    },
  };
  return { state, createServiceClient: vi.fn(() => client) };
});
vi.mock("@/lib/supabase/service-client", () => ({ createServiceClient, serviceRoleConfigured: vi.fn(() => true) }));

import { getInstagramAccessToken, readInstagramToken } from "./instagram-token-store";

const ENV = "IGQWRenv-token-new-1111111111";
const STORED = "IGQWRstored-token-2222222222";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const row = (envSha: string | null) => ({
  access_token: STORED,
  expires_at: "2027-01-25T00:00:00+00:00",
  refreshed_at: "2026-11-26T00:00:00+00:00",
  env_token_sha256: envSha,
});

beforeEach(() => {
  vi.stubEnv("INSTAGRAM_ACCESS_TOKEN", ENV);
});
afterEach(() => vi.unstubAllEnvs());

describe("instagram token store (task 4 review)", () => {
  it("getInstagramAccessToken returns the env token when its sha256 differs from the stored one", async () => {
    state.read = { data: row(sha("IGQWRenv-token-old-0000000000")), error: null };
    await expect(getInstagramAccessToken()).resolves.toBe(ENV);
    state.read = { data: row(null), error: null };
    await expect(getInstagramAccessToken()).resolves.toBe(ENV);

    // the same env token: the stored (refreshed) one
    state.read = { data: row(sha(ENV)), error: null };
    await expect(getInstagramAccessToken()).resolves.toBe(STORED);
    // no env token: the stored one
    vi.stubEnv("INSTAGRAM_ACCESS_TOKEN", "");
    state.read = { data: row(sha("IGQWRenv-token-old-0000000000")), error: null };
    await expect(getInstagramAccessToken()).resolves.toBe(STORED);
  });

  it("readInstagramToken throws on a database error and is null only when there is no row", async () => {
    state.read = { data: null, error: null };
    await expect(readInstagramToken()).resolves.toBeNull();
    state.read = { data: null, error: { message: "permission denied for table instagram_token" } };
    const err = await readInstagramToken().then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    state.read = "throw";
    await expect(readInstagramToken()).rejects.toBeInstanceOf(Error);

    // getInstagramAccessToken still never throws: it falls back to the env token
    state.read = { data: null, error: { message: "boom" } };
    await expect(getInstagramAccessToken()).resolves.toBe(ENV);
    state.read = "throw";
    await expect(getInstagramAccessToken()).resolves.toBe(ENV);
  });
});
