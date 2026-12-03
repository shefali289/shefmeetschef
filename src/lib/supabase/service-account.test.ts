import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/*
 * Contract (src/lib/supabase/service-account.ts, server-only). Gets its client from the
 * service-role factory (./service-client: createServiceClient() -> client | null when
 * NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing; createClient from
 * @supabase/supabase-js with no session persistence). Exports functions only:
 *   accountDeletionConfigured(): boolean - true when both the URL and the service key are set.
 *   deleteAuthUser(userId: string): Promise<{ ok: true } | { ok: false; reason: "not-configured" | "invalid" | "failed" }>
 *     - not configured -> "not-configured", no client made.
 *     - userId not a uuid -> "invalid", no client call.
 *     - otherwise calls ONLY auth.admin.deleteUser(userId) (a hard delete: no second argument or a
 *       falsy one). An error or a throw -> "failed" (never throws, never returns error text).
 */

const USER = "a0000000-0000-4000-8000-000000000001";
const URL_ = "https://abc.supabase.co";
const SERVICE_KEY = "test-service-role-key";

const { createClient, client } = vi.hoisted(() => {
  const client = {
    rpc: vi.fn(() => {
      throw new Error("account deletion must not call rpc with the service role");
    }),
    from: vi.fn(() => {
      throw new Error("service client must not touch tables here");
    }),
    storage: { from: vi.fn(() => { throw new Error("service client must not touch storage here"); }) },
    auth: {
      admin: {
        deleteUser: vi.fn(async (_id: string, _soft?: boolean) => ({ data: { user: null }, error: null as unknown })),
        listUsers: vi.fn(),
        updateUserById: vi.fn(),
      },
      getUser: vi.fn(),
    },
  };
  return { client, createClient: vi.fn((_url: string, _key: string, _opts?: unknown) => client) };
});
vi.mock("@supabase/supabase-js", () => ({ createClient }));

import * as serviceAccount from "./service-account";
import { accountDeletionConfigured, deleteAuthUser } from "./service-account";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", URL_);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", SERVICE_KEY);
  createClient.mockClear();
  client.auth.admin.deleteUser.mockReset();
  client.auth.admin.deleteUser.mockImplementation(async () => ({ data: { user: null }, error: null }));
  client.rpc.mockClear();
  client.from.mockClear();
  client.storage.from.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("service-account", () => {
  it("returns not-configured without SUPABASE_SERVICE_ROLE_KEY", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(accountDeletionConfigured()).toBe(false);
    await expect(deleteAuthUser(USER)).resolves.toEqual({ ok: false, reason: "not-configured" });
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", SERVICE_KEY);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect(accountDeletionConfigured()).toBe(false);
    await expect(deleteAuthUser(USER)).resolves.toEqual({ ok: false, reason: "not-configured" });
    expect(createClient).not.toHaveBeenCalled();
    expect(client.auth.admin.deleteUser).not.toHaveBeenCalled();

    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", URL_);
    expect(accountDeletionConfigured()).toBe(true);
  });

  it("deleteAuthUser validates the uuid and calls only auth.admin.deleteUser", async () => {
    for (const bad of ["", "not-a-uuid", `${USER}' or 1=1`, `${USER}/`, "../admin"]) {
      await expect(deleteAuthUser(bad)).resolves.toEqual({ ok: false, reason: "invalid" });
    }
    expect(client.auth.admin.deleteUser).not.toHaveBeenCalled();

    await expect(deleteAuthUser(USER)).resolves.toEqual({ ok: true });
    expect(createClient).toHaveBeenCalled();
    const [url, key, opts] = createClient.mock.calls[0];
    expect(url).toBe(URL_);
    expect(key).toBe(SERVICE_KEY);
    expect((opts as { auth?: { persistSession?: boolean } } | undefined)?.auth?.persistSession).toBe(false);
    expect(client.auth.admin.deleteUser).toHaveBeenCalledTimes(1);
    const [id, soft] = client.auth.admin.deleteUser.mock.calls[0];
    expect(id).toBe(USER);
    expect(Boolean(soft)).toBe(false);
    expect(client.rpc).not.toHaveBeenCalled();
    expect(client.from).not.toHaveBeenCalled();
    expect(client.storage.from).not.toHaveBeenCalled();
    expect(client.auth.admin.listUsers).not.toHaveBeenCalled();
    expect(client.auth.admin.updateUserById).not.toHaveBeenCalled();
  });

  it("a failed delete is reported, never thrown", async () => {
    client.auth.admin.deleteUser.mockImplementation(async () => ({ data: { user: null }, error: { message: "User not allowed" } }));
    await expect(deleteAuthUser(USER)).resolves.toEqual({ ok: false, reason: "failed" });
    client.auth.admin.deleteUser.mockImplementation(async () => {
      throw new Error("fetch failed");
    });
    await expect(deleteAuthUser(USER)).resolves.toEqual({ ok: false, reason: "failed" });
  });

  it("exports no raw client", () => {
    expect(Object.keys(serviceAccount).sort()).toEqual(["accountDeletionConfigured", "deleteAuthUser"]);
    for (const v of Object.values(serviceAccount)) expect(typeof v).toBe("function");
  });
});
