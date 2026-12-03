// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFakeClient, newFakeDb, type FakeDb } from "@/test/fake-supabase-rls";

/*
 * Task 4 review (nits 3 and 4) for /recipes/[slug]/story:
 * - Cache-Control stale-while-revalidate is at most 3600 (or absent).
 * - A request with any query string is answered 308 with Location the bare path (no query), before
 *   any recipe lookup, so a query cannot create new CDN cache entries.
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

const shefRow = {
  id: "id-masala-chai",
  slug: "masala-chai",
  title: "Masala Chai",
  description: null,
  reel_url: null,
  youtube_url: null,
  cover_image_url: null,
  owner_id: null,
  source: "shef",
  status: "live",
  ingredients: [{ qty: 1, unit: "cup", item: "milk" }],
  steps: [{ text: "Boil." }],
  base_servings: 2,
  prep_minutes: 2,
  cook_minutes: 8,
  cuisine: "indian",
  diet_tags: [],
  allergens: [],
  categories: [],
  published_at: "2026-11-01T00:00:00Z",
};

const call = (url: string, slug = "masala-chai") => GET(new Request(url), { params: Promise.resolve({ slug }) });

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://shef.example");
  db.current = newFakeDb();
  db.current.rows = [shefRow] as FakeDb["rows"];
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

describe("/recipes/[slug]/story (review)", () => {
  it("stale-while-revalidate is at most 3600", async () => {
    const res = await call("http://localhost:3000/recipes/masala-chai/story");
    expect(res.status).toBe(200);
    const value = swr(res.headers.get("cache-control") ?? "");
    if (value !== null) expect(value).toBeLessThanOrEqual(3600);
  });

  it("any query string is redirected 308 to the bare path before any lookup", async () => {
    for (const query of ["?v=2", "?utm_source=instagram&x=1", "?slug=other", "?a"]) {
      const res = await call(`http://localhost:3000/recipes/masala-chai/story${query}`);
      expect({ query, status: res.status }).toEqual({ query, status: 308 });
      const location = new URL(res.headers.get("location") ?? "", "http://localhost:3000");
      expect(location.pathname).toBe("/recipes/masala-chai/story");
      expect(location.search).toBe("");
    }
    // nothing was looked up
    expect(db.current.reads).toHaveLength(0);
  });
});
