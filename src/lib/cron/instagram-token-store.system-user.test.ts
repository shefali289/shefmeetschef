// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { readSpy } = vi.hoisted(() => ({ readSpy: vi.fn() }));
vi.mock("@/lib/supabase/service-client", () => ({
  createServiceClient: () => ({
    from: () => {
      readSpy();
      const b = {
        select: () => b,
        eq: () => b,
        maybeSingle: async () => ({
          data: { access_token: "IGQWRold-stored", expires_at: "2027-01-01", refreshed_at: "2026-12-01", env_token_sha256: null },
          error: null,
        }),
      };
      return b;
    },
  }),
}));

import { getInstagramAccessToken } from "./instagram-token-store";

afterEach(() => {
  vi.unstubAllEnvs();
  readSpy.mockClear();
});

describe("getInstagramAccessToken with a system-user token", () => {
  it("returns the EAA env token without reading the stored (refreshable) token", async () => {
    vi.stubEnv("INSTAGRAM_ACCESS_TOKEN", "EAAsystem-user-token");
    await expect(getInstagramAccessToken()).resolves.toBe("EAAsystem-user-token");
    expect(readSpy).not.toHaveBeenCalled();
  });

  it("trims spaces and newlines pasted around the env token", async () => {
    vi.stubEnv("INSTAGRAM_ACCESS_TOKEN", "  EAAsystem-user-token\n");
    await expect(getInstagramAccessToken()).resolves.toBe("EAAsystem-user-token");
    expect(readSpy).not.toHaveBeenCalled();
  });
});
