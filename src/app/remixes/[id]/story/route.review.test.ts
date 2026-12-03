// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFakeClient, newFakeDb, type FakeDb } from "@/test/fake-supabase-rls";

/*
 * Task 4 review (nits 3, 4 and 10) for /remixes/[id]/story:
 * - Cache-Control stale-while-revalidate is at most 60 (or absent): a remix that is hidden must
 *   stop being served soon.
 * - A request with any query string is answered 308 with Location the bare path (no query), before
 *   any remix lookup.
 * - An uppercase uuid resolves the same as lowercase: remix_feed is called with the lowercased id.
 */

vi.mock("server-only", () => ({}));
const { db } = vi.hoisted(() => ({ db: { current: null as unknown as FakeDb } }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ getAll: () => [] })), headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn(async () => null) }));
vi.mock("@supabase/supabase-js", async (orig) => ({
  ...(await orig<typeof import("@supabase/supabase-js")>()),
  createClient: vi.fn(() => makeFakeClient(db.current ?? newFakeDb(), "anon")),
}));

import { GET } from "./route";

const ID = "aaaaaaaa-0000-4000-8000-00000000000b";
const feedRow = {
  id: ID,
  recipe_id: "11111111-1111-4111-8111-111111111111",
  recipe_slug: "masala-chai",
  recipe_title: "Masala Chai",
  challenge_id: null,
  changes: "Used oat milk.",
  photo_path: "b0000000-0000-4000-8000-000000000002/p.jpg",
  author_name: "Priya",
  like_count: 1,
  created_at: "2026-11-18T01:00:00Z",
};

const call = (url: string, id = ID) => GET(new Request(url), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://shef.example");
  db.current = newFakeDb();
  db.current.rpcResult.remix_feed = { data: [feedRow], error: null };
  vi.stubGlobal("fetch", vi.fn(async () => new Response("nf", { status: 404 })));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  db.current = null as unknown as FakeDb;
});

function swr(cc: string): number | null {
  const m = /(?:^|,\s*)stale-while-revalidate=(\d+)/.exec(cc);
  return m ? Number(m[1]) : null;
}

describe("/remixes/[id]/story (review)", () => {
  it("stale-while-revalidate is at most 60", async () => {
    const res = await call(`http://localhost:3000/remixes/${ID}/story`);
    expect(res.status).toBe(200);
    const value = swr(res.headers.get("cache-control") ?? "");
    if (value !== null) expect(value).toBeLessThanOrEqual(60);
  });

  it("any query string is redirected 308 to the bare path before any lookup", async () => {
    for (const query of ["?v=2", "?utm_source=instagram&x=1", "?id=other", "?a"]) {
      const res = await call(`http://localhost:3000/remixes/${ID}/story${query}`);
      expect({ query, status: res.status }).toEqual({ query, status: 308 });
      const location = new URL(res.headers.get("location") ?? "", "http://localhost:3000");
      expect(location.pathname).toBe(`/remixes/${ID}/story`);
      expect(location.search).toBe("");
    }
    expect(db.current.rpcs).toHaveLength(0);
    expect(db.current.storage).toHaveLength(0);
  });

  it("an uppercase id resolves the same as lowercase", async () => {
    const upper = ID.toUpperCase();
    const res = await call(`http://localhost:3000/remixes/${upper}/story`, upper);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^image\/png/);
    const feed = db.current.rpcs.filter((r) => r.fn === "remix_feed");
    expect(feed[0]?.args).toMatchObject({ p_remix_id: ID });
  });
});
