import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Task 4 slice E contract (src/app/admin/actions.ts, "use server"): importNow gets the Instagram
 * token from getInstagramAccessToken() (src/lib/cron/instagram-token-store.ts: the stored,
 * refreshed token, else INSTAGRAM_ACCESS_TOKEN, else null) instead of reading the env directly,
 * so the admin button keeps working after the env token's 60 days are up. Still only after the
 * admin check, and the token never reaches the last-import cookie.
 */

vi.mock("server-only", () => ({}));

const ADMIN = { id: "a0000000-0000-4000-8000-000000000001", email: "shef@example.com" };

const { getInstagramAccessToken, fetchInstagramMedia, runImport, requireAdminClient, cookieSet } = vi.hoisted(() => {
  const client = {
    from: () => {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "insert", "upsert", "in", "is"]) b[m] = () => b;
      b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res);
      return b;
    },
  };
  return {
    getInstagramAccessToken: vi.fn(async (): Promise<string | null> => null),
    fetchInstagramMedia: vi.fn(async (_opts: { accessToken: string }) => []),
    runImport: vi.fn(async (deps: { fetchInstagram: () => Promise<unknown> }) => {
      await deps.fetchInstagram();
      return { imported: 0, skipped: 0, remaining: 0, noRecipe: [], failed: [], sourceErrors: [] };
    }),
    requireAdminClient: vi.fn(async () => ({ user: { id: "a0000000-0000-4000-8000-000000000001", email: "shef@example.com" }, supabase: client })),
    cookieSet: vi.fn(),
  };
});

vi.mock("@/lib/cron/instagram-token-store", () => ({
  getInstagramAccessToken,
  readInstagramToken: vi.fn(async () => null),
  saveInstagramToken: vi.fn(async () => {}),
}));
vi.mock("@/lib/import/instagram", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/import/instagram")>()),
  fetchInstagramMedia,
}));
vi.mock("@/lib/import/run-import", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/import/run-import")>()),
  runImport,
}));
vi.mock("@/lib/auth/session", () => ({
  requireAdminClient,
  adminGate: vi.fn(async () => ({ state: "admin", user: ADMIN, supabase: null })),
}));
vi.mock("@/lib/supabase/service-client", () => ({
  createServiceClient: vi.fn(() => null),
  serviceRoleConfigured: vi.fn(() => false),
}));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn(async () => null) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: cookieSet, delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  }),
  notFound: vi.fn(),
}));

import { importNow } from "./actions";

const ENV_TOKEN = "IGQWRenv-token-1111111111";
const STORED_TOKEN = "IGQWRstored-token-2222222222";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
  vi.stubEnv("GEMINI_API_KEY", "gemini-key");
  vi.stubEnv("INSTAGRAM_ACCESS_TOKEN", ENV_TOKEN);
  vi.stubEnv("YOUTUBE_API_KEY", "");
  vi.stubEnv("YOUTUBE_CHANNEL_ID", "");
});
afterEach(() => vi.unstubAllEnvs());

const usedTokens = () => fetchInstagramMedia.mock.calls.map(([o]) => o.accessToken);
const cookieText = () => JSON.stringify(cookieSet.mock.calls);

describe("importNow and the stored Instagram token", () => {
  it("importNow uses the stored Instagram token when there is one, else the env token", async () => {
    // a refreshed token is stored
    getInstagramAccessToken.mockImplementation(async () => STORED_TOKEN);
    await importNow();
    expect(getInstagramAccessToken).toHaveBeenCalled();
    expect(usedTokens()).toEqual([STORED_TOKEN]);
    expect(cookieText()).not.toContain(STORED_TOKEN);

    // nothing stored: the store falls back to the env token
    fetchInstagramMedia.mockClear();
    getInstagramAccessToken.mockImplementation(async () => process.env.INSTAGRAM_ACCESS_TOKEN || null);
    vi.stubEnv("INSTAGRAM_ACCESS_TOKEN", ENV_TOKEN);
    await importNow();
    expect(usedTokens()).toEqual([ENV_TOKEN]);
    expect(cookieText()).not.toContain(ENV_TOKEN);
  });

  it("reads no token before the admin check passes", async () => {
    requireAdminClient.mockImplementationOnce(async () => {
      throw new Error("Not an admin");
    });
    getInstagramAccessToken.mockImplementation(async () => STORED_TOKEN);
    await expect(importNow()).rejects.toThrow();
    expect(getInstagramAccessToken).not.toHaveBeenCalled();
    expect(fetchInstagramMedia).not.toHaveBeenCalled();
  });
});
