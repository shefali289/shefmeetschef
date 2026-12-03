// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFakeClient, newFakeDb, type FakeDb } from "@/test/fake-supabase-rls";

/*
 * Contract (task 4 slice B): src/app/recipes/[slug]/story/route.tsx
 *   GET(request, { params: Promise<{ slug }> })
 * - A live Shef recipe (getRecipeBySlug: the cookie-free public loader, samples without Supabase)
 *   -> 200 image/png, 1080x1920, drawn with next/og: cover photo (if allowed), title, wordmark,
 *   @shefmeetschef. Cache-Control "public" with "s-maxage=3600". No Set-Cookie.
 * - Outside, draft, unknown or invalid (not SLUG_RE) slugs -> 404. An invalid slug reads nothing.
 *   The visitor's session is never read (no cookies, no session client), so the image is the same
 *   for everyone, even the owner of an outside recipe.
 * - The cover is fetched only when allowedImageUrl passes (https on the Supabase project host or
 *   the site origin), through fetchStoryImage. A cover on any other host is never fetched.
 */

vi.mock("server-only", () => ({}));
const { db, cookies, sessionClient } = vi.hoisted(() => ({
  db: { current: null as unknown as FakeDb },
  cookies: vi.fn(async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} })),
  sessionClient: vi.fn(),
}));
vi.mock("next/headers", () => ({ cookies, headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: sessionClient.mockImplementation(async () => {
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

// 1x1 PNG, a picture next/og can draw
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

const OWNER = { id: "b0000000-0000-4000-8000-000000000002", email: "owner@example.com" };

const base = {
  description: null,
  reel_url: null,
  youtube_url: null,
  cover_image_url: null as string | null,
  owner_id: null as string | null,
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
const shef = (slug: string, over: Record<string, unknown> = {}) => ({ ...base, id: `id-${slug}`, slug, title: `Title ${slug}`, source: "shef", status: "live", ...over });

const call = (slug: string) =>
  GET(new Request(`http://localhost:3000/recipes/${encodeURIComponent(slug)}/story`), { params: Promise.resolve({ slug }) });

function pngSize(buf: Buffer) {
  expect(buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true);
  expect(buf.toString("ascii", 12, 16)).toBe("IHDR");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function withSupabase(rows: Record<string, unknown>[], user: typeof OWNER | null = null) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://shef.example");
  db.current = newFakeDb();
  db.current.rows = rows as FakeDb["rows"];
  db.current.user = user;
}

let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
  // Pictures: a tiny PNG from the Supabase host; anything else would be a test failure below.
  fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://abc.supabase.co/")) {
      return new Response(TINY_PNG, { status: 200, headers: { "content-type": "image/png", "content-length": String(TINY_PNG.length) } });
    }
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  db.current = null as unknown as FakeDb;
  cookies.mockClear();
  sessionClient.mockClear();
});

const fetchedUrls = () => fetchSpy.mock.calls.map(([input]) => String(input instanceof Request ? input.url : input));

describe("/recipes/[slug]/story", () => {
  it("returns a 1080x1920 PNG for a live Shef recipe", async () => {
    // sample recipes (no Supabase)
    const res = await call("masala-chai");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^image\/png/);
    expect(pngSize(Buffer.from(await res.arrayBuffer()))).toEqual({ width: 1080, height: 1920 });

    // with Supabase, and an allowed cover on the project's public bucket, which is fetched
    const cover = "https://abc.supabase.co/storage/v1/object/public/recipe-images/chai.png";
    withSupabase([shef("masala-chai", { title: "Masala Chai", cover_image_url: cover })]);
    const res2 = await call("masala-chai");
    expect(res2.status).toBe(200);
    expect(pngSize(Buffer.from(await res2.arrayBuffer()))).toEqual({ width: 1080, height: 1920 });
    expect(fetchedUrls()).toContain(cover);
    // never personalised: no session, no cookies read
    expect(cookies).not.toHaveBeenCalled();
    expect(db.current.sessionClients).toBe(0);
    expect(res2.headers.get("set-cookie")).toBeNull();
  });

  it("404 for outside, draft, unknown or invalid slugs", async () => {
    // the owner is signed in and could see their outside recipe through their session
    withSupabase(
      [
        shef("masala-chai"),
        { ...shef("reel-nanis-dal-abc123"), source: "outside", owner_id: OWNER.id },
        shef("secret-draft-cake", { status: "draft", published_at: null }),
      ],
      OWNER,
    );
    for (const slug of ["reel-nanis-dal-abc123", "secret-draft-cake", "no-such-recipe"]) {
      const res = await call(slug);
      expect({ slug, status: res.status }).toEqual({ slug, status: 404 });
      expect(res.headers.get("content-type") ?? "").not.toMatch(/^image\//);
    }
    expect(db.current.sessionClients).toBe(0);
    expect(cookies).not.toHaveBeenCalled();

    const readsBefore = db.current.reads.length;
    for (const slug of ["../admin", "Masala-Chai", "masala chai", "masala--chai", "-chai", "chai-", "", "%2e%2e", "a/b", "x".repeat(10) + "?"]) {
      const res = await call(slug);
      expect({ slug, status: res.status }).toEqual({ slug, status: 404 });
    }
    // invalid slugs never reach the database
    expect(db.current.reads.length).toBe(readsBefore);

    // without Supabase, a slug that is not a sample is 404 too
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    expect((await call("reel-nanis-dal-abc123")).status).toBe(404);
  });

  it("a cover on another host is not fetched", async () => {
    const covers = [
      "https://evil.example/cover.jpg",
      "https://abc.supabase.co.evil.example/cover.jpg",
      "https://instagram.fakl1-1.fna.fbcdn.net/v/cover.jpg",
      "https://169.254.169.254/latest/meta-data/cover.jpg",
    ];
    withSupabase(covers.map((cover, i) => shef(`recipe-${i}`, { cover_image_url: cover })));
    for (let i = 0; i < covers.length; i++) {
      const res = await call(`recipe-${i}`);
      // still a card, drawn without the photo
      expect({ i, status: res.status }).toEqual({ i, status: 200 });
      expect(pngSize(Buffer.from(await res.arrayBuffer()))).toEqual({ width: 1080, height: 1920 });
    }
    const fetched = fetchedUrls();
    for (const cover of covers) expect(fetched).not.toContain(cover);
    expect(fetched.some((u) => /evil\.example|fbcdn|169\.254/.test(u))).toBe(false);
  });

  it("Cache-Control public with s-maxage 3600", async () => {
    const res = await call("masala-chai");
    expect(res.status).toBe(200);
    const cc = res.headers.get("cache-control") ?? "";
    expect(cc).toMatch(/(^|,\s*)public(\s*,|$)/);
    expect(cc).toMatch(/(^|,\s*)s-maxage=3600(\s*,|$)/);
    expect(cc).not.toMatch(/private|no-store/);
  });
});
