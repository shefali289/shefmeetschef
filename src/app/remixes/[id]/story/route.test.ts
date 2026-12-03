// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFakeClient, newFakeDb, type FakeDb } from "@/test/fake-supabase-rls";

/*
 * Contract (task 4 slice B): src/app/remixes/[id]/story/route.tsx
 *   GET(request, { params: Promise<{ id }> })
 * - id must be a uuid; anything else -> 404 with no database call.
 * - Reads the remix with rpc("remix_feed", { p_remix_id: id, ... }) through the cookie-free public
 *   client (createPublicSupabaseClient, the "anon" fake), never the visitor's session or cookies.
 *   remix_feed only returns approved remixes of live Shef recipes by authors who are not banned,
 *   so pending, hidden and banned-author remixes come back empty -> 404. A row with another id,
 *   a feed error, or no Supabase -> 404.
 * - Found -> 200 image/png 1080x1920 ("<first name>'s remix of <title>", wordmark, handle; never
 *   the changes text). The photo is signed with the public client in the "remix-photos" bucket
 *   (storage RLS lets anon sign approved photos only) and fetched only if allowedImageUrl passes.
 * - Cache-Control "public" with "s-maxage=300". No Set-Cookie.
 */

vi.mock("server-only", () => ({}));
const { db, cookies } = vi.hoisted(() => ({
  db: { current: null as unknown as FakeDb },
  cookies: vi.fn(async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} })),
}));
vi.mock("next/headers", () => ({ cookies, headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !db.current) return null;
    db.current.sessionClients++;
    return makeFakeClient(db.current, "session");
  }),
}));
vi.mock("@supabase/supabase-js", async (orig) => ({
  ...(await orig<typeof import("@supabase/supabase-js")>()),
  createClient: vi.fn(() => makeFakeClient(db.current ?? newFakeDb(), "anon")),
}));

import { GET } from "./route";

const ID = "aaaaaaaa-0000-4000-8000-000000000001";
const USER_ID = "b0000000-0000-4000-8000-000000000002";
const PHOTO = `${USER_ID}/0f8fad5b-d9cb-469f-a165-000000000001.jpg`;
const feedRow = (over: Record<string, unknown> = {}) => ({
  id: ID,
  recipe_id: "11111111-1111-4111-8111-111111111111",
  recipe_slug: "masala-chai",
  recipe_title: "Masala Chai",
  challenge_id: null,
  changes: "Used oat milk.",
  photo_path: PHOTO,
  author_name: "Priya",
  like_count: 3,
  created_at: "2026-11-18T01:00:00Z",
  ...over,
});

const call = (id: string) =>
  GET(new Request(`http://localhost:3000/remixes/${encodeURIComponent(id)}/story`), { params: Promise.resolve({ id }) });

function pngSize(buf: Buffer) {
  expect(buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function withSupabase(rows: unknown[] | null, user: { id: string; email: string } | null = null) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://shef.example");
  db.current = newFakeDb();
  db.current.user = user;
  db.current.rpcResult.remix_feed = rows === null ? { data: null, error: { message: "boom" } } : { data: rows, error: null };
}

let fetchSpy: ReturnType<typeof vi.fn>;
const fetchedUrls = () => fetchSpy.mock.calls.map(([input]) => String(input instanceof Request ? input.url : input));

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
  fetchSpy = vi.fn(async () => new Response("not found", { status: 404 }));
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  db.current = null as unknown as FakeDb;
  cookies.mockClear();
});

describe("/remixes/[id]/story", () => {
  it("reads the remix through remix_feed with the cookie-free public client", async () => {
    // even with someone signed in, the session is never used
    withSupabase([feedRow()], { id: USER_ID, email: "priya@example.com" });
    const res = await call(ID);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^image\/png/);
    expect(pngSize(Buffer.from(await res.arrayBuffer()))).toEqual({ width: 1080, height: 1920 });

    const feed = db.current.rpcs.filter((r) => r.fn === "remix_feed");
    expect(feed).toHaveLength(1);
    expect(feed[0].client).toBe("anon");
    expect(feed[0].args).toMatchObject({ p_remix_id: ID });
    expect(db.current.rpcs.every((r) => r.client === "anon")).toBe(true);
    expect(db.current.sessionClients).toBe(0);
    expect(cookies).not.toHaveBeenCalled();
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("404 for pending, hidden, banned-author or non-uuid ids", async () => {
    // remix_feed leaves out pending, hidden and banned-author remixes: an empty result
    withSupabase([]);
    const res = await call(ID);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type") ?? "").not.toMatch(/^image\//);

    // a row for another remix is never drawn under this id
    withSupabase([feedRow({ id: "aaaaaaaa-0000-4000-8000-000000000999" })]);
    expect((await call(ID)).status).toBe(404);

    // a feed error
    withSupabase(null);
    expect((await call(ID)).status).toBe(404);

    // non-uuid ids: 404 with no database call
    withSupabase([feedRow()]);
    for (const id of ["1", "not-a-uuid", `${ID}x`, ` ${ID}`, "../admin", "", "aaaaaaaa00004000800000000000001", `${ID}' or 1=1--`]) {
      const r = await call(id);
      expect({ id, status: r.status }).toEqual({ id, status: 404 });
    }
    expect(db.current.rpcs).toHaveLength(0);
    expect(db.current.storage).toHaveLength(0);

    // without Supabase
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    expect((await call(ID)).status).toBe(404);
  });

  it("signs the photo with the public client (storage RLS allows only approved photos)", async () => {
    withSupabase([feedRow()]);
    const res = await call(ID);
    expect(res.status).toBe(200);
    const signs = db.current.storage.filter((s) => /^createSignedUrl/.test(s.method));
    expect(signs.length).toBeGreaterThan(0);
    for (const s of signs) {
      expect(s.client).toBe("anon");
      expect(s.bucket).toBe("remix-photos");
      expect(JSON.stringify(s.args)).toContain(PHOTO);
    }
    // The fake signs on https://signed.example, which is not the Supabase project host: never fetched.
    expect(fetchedUrls().some((u) => u.includes("signed.example"))).toBe(false);

    // a photo that cannot be signed (not approved) still gives a card without the photo
    withSupabase([feedRow()]);
    db.current.unsignable = [PHOTO];
    const res2 = await call(ID);
    expect(res2.status).toBe(200);
    expect(pngSize(Buffer.from(await res2.arrayBuffer()))).toEqual({ width: 1080, height: 1920 });
  });

  it("Cache-Control s-maxage 300", async () => {
    withSupabase([feedRow()]);
    const res = await call(ID);
    expect(res.status).toBe(200);
    const cc = res.headers.get("cache-control") ?? "";
    expect(cc).toMatch(/(^|,\s*)public(\s*,|$)/);
    expect(cc).toMatch(/(^|,\s*)s-maxage=300(\s*,|$)/);
    expect(cc).not.toMatch(/private|no-store/);
  });
});
