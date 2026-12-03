import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/*
 * Task 4 slice A review (NIT3): deleteAuthUser gets its client from the factory with
 * createServiceClient({ timeoutMs: 5000 }), so a hung Auth call cannot hold the action open.
 */

const USER = "a0000000-0000-4000-8000-000000000001";

const { createServiceClient, deleteUser } = vi.hoisted(() => {
  const deleteUser = vi.fn(async () => ({ data: { user: null }, error: null }));
  return {
    deleteUser,
    createServiceClient: vi.fn((_opts?: { timeoutMs?: number }) => ({ auth: { admin: { deleteUser } } })),
  };
});
vi.mock("./service-client", () => ({ createServiceClient, serviceRoleConfigured: () => true }));

import { deleteAuthUser } from "./service-account";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key");
  createServiceClient.mockClear();
  deleteUser.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("service-account timeout (review NIT3)", () => {
  it("creates the service client with timeoutMs 5000", async () => {
    await expect(deleteAuthUser(USER)).resolves.toEqual({ ok: true });
    expect(createServiceClient).toHaveBeenCalledTimes(1);
    expect(createServiceClient.mock.calls[0][0]).toEqual(expect.objectContaining({ timeoutMs: 5000 }));
    expect(deleteUser).toHaveBeenCalledWith(USER);
  });
});
