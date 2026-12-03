// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const signOut = vi.fn(async () => ({ error: null }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({ auth: { signOut } })),
}));

import { POST } from "./route";

/*
 * Contract: the same-origin POST /auth/sign-out 303 redirect also sends Clear-Site-Data with the
 * "cache" directive (quoted, as the header requires), so the browser drops cached pages. A refused
 * cross-site POST (403) does not send it.
 */

const ORIGIN = "http://localhost:3000";
const post = (headers: Record<string, string>) => new NextRequest(`${ORIGIN}/auth/sign-out`, { method: "POST", headers });

describe("/auth/sign-out (offline cache)", () => {
  it('the sign-out redirect sends Clear-Site-Data "cache"', async () => {
    const res = await POST(post({ origin: ORIGIN }));
    expect(res.status).toBe(303);
    const header = res.headers.get("clear-site-data") ?? "";
    const directives = header.split(",").map((d) => d.trim());
    expect(directives).toContain('"cache"');

    const refused = await POST(post({ origin: "https://evil.example" }));
    expect(refused.status).toBe(403);
    expect(refused.headers.get("clear-site-data")).toBeNull();
  });
});
