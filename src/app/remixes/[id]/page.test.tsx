import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { makeFakeClient, newFakeDb, type FakeDb } from "@/test/fake-supabase-rls";

/*
 * Contract (task 4 slice B): /remixes/[id] (src/app/remixes/[id]/page.tsx), async server component
 *   RemixPage({ params: Promise<{ id }> }), plus generateMetadata (or a static metadata export).
 * - id must be a uuid, else notFound() with no database call.
 * - Reads one remix with rpc("remix_feed", { p_remix_id: id, ... }). Only approved remixes of live
 *   Shef recipes by authors who are not banned come back, so anything not public -> notFound().
 *   A row with another id or a feed error -> notFound().
 * - Shows one h1, the photo (signed, alt "<first name>'s remix of <title>"), the first name, a
 *   link to /recipes/<slug>, and Share (ShareButton: storyUrl /remixes/<id>/story).
 * - Always noindex (robots index: false), and not in the sitemap.
 * - Without Supabase: "Remixes are not set up yet" (REMIX_NOT_CONFIGURED), not a 404.
 */

vi.mock("server-only", () => ({}));
const { db } = vi.hoisted(() => ({ db: { current: null as unknown as FakeDb } }));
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
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/image", () => import("@/test/next-image-mock"));
vi.mock("@/lib/supabase/client", () => ({ createSupabaseBrowserClient: vi.fn(() => null) }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  }),
  notFound: vi.fn(() => {
    throw Object.assign(new Error("NEXT_NOT_FOUND"), { digest: "NEXT_NOT_FOUND" });
  }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/remixes",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/remixes/actions", () => ({ toggleLike: vi.fn(async () => ({})), deleteRemix: vi.fn(async () => ({})) }));
vi.mock("@/app/remixes/report-actions", () => ({ reportRemix: vi.fn(async () => ({ ok: true })) }));

import * as pageModule from "./page";
import RemixPage from "./page";

const ID = "aaaaaaaa-0000-4000-8000-000000000001";
const USER_ID = "b0000000-0000-4000-8000-000000000002";
const PHOTO = `${USER_ID}/0f8fad5b-d9cb-469f-a165-000000000001.jpg`;
const feedRow = (over: Record<string, unknown> = {}) => ({
  id: ID,
  recipe_id: "11111111-1111-4111-8111-111111111111",
  recipe_slug: "masala-chai",
  recipe_title: "Masala Chai",
  challenge_id: null,
  changes: "Used oat milk and a little jaggery.",
  photo_path: PHOTO,
  author_name: "Priya",
  like_count: 3,
  created_at: "2026-11-18T01:00:00Z",
  ...over,
});

const props = (id = ID) => ({ params: Promise.resolve({ id }) });

function withSupabase(rows: unknown[] | null, user: { id: string; email: string } | null = null) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://shef.example");
  db.current = newFakeDb();
  db.current.user = user;
  db.current.rpcResult.remix_feed = rows === null ? { data: null, error: { message: "boom" } } : { data: rows, error: null };
}

async function renderOrNotFound(id = ID): Promise<"not-found" | "rendered"> {
  try {
    render(await RemixPage(props(id)));
    return "rendered";
  } catch (e) {
    if (String((e as Error).message).includes("NEXT_NOT_FOUND")) return "not-found";
    throw e;
  }
}

async function metadataFor(id = ID) {
  const mod = pageModule as unknown as {
    generateMetadata?: (p: ReturnType<typeof props>) => Promise<{ robots?: unknown; title?: unknown }>;
    metadata?: { robots?: unknown; title?: unknown };
  };
  if (mod.generateMetadata) {
    try {
      return await mod.generateMetadata(props(id));
    } catch (e) {
      // generateMetadata may call notFound() too; then the page's own noindex applies
      if (String((e as Error).message).includes("NEXT_NOT_FOUND")) return mod.metadata ?? { robots: { index: false } };
      throw e;
    }
  }
  return mod.metadata;
}

afterEach(() => {
  vi.unstubAllEnvs();
  db.current = null as unknown as FakeDb;
});

describe("/remixes/[id]", () => {
  it("shows an approved remix with its photo alt, first name, recipe link and Share", async () => {
    withSupabase([feedRow()]);
    expect(await renderOrNotFound()).toBe("rendered");

    const feed = db.current.rpcs.filter((r) => r.fn === "remix_feed");
    expect(feed.length).toBeGreaterThan(0);
    expect(feed[0].args).toMatchObject({ p_remix_id: ID });

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const img = screen.getAllByRole("img", { name: "Priya's remix of Masala Chai" })[0];
    expect(img.getAttribute("src")).toMatch(/^https:\/\/signed\.example\/remix-photos\//);
    expect(screen.getAllByText(/Priya/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link").some((a) => a.getAttribute("href") === "/recipes/masala-chai")).toBe(true);
    expect(screen.getAllByRole("button", { name: /^share/i }).length).toBeGreaterThan(0);
    const stories = screen.getAllByRole("link", { name: /download story image/i }).map((a) => a.getAttribute("href"));
    expect(stories).toContain(`/remixes/${ID}/story`);
  });

  it("404 for anything not public", async () => {
    // pending, hidden or banned-author remixes: remix_feed returns nothing
    withSupabase([]);
    expect(await renderOrNotFound()).toBe("not-found");

    // signed in as the author of a pending remix: still not shown here
    withSupabase([], { id: USER_ID, email: "priya@example.com" });
    db.current.remixes = [{ id: ID, user_id: USER_ID, recipe_id: "11111111-1111-4111-8111-111111111111", status: "pending", changes: "secret pending text", photo_path: PHOTO }];
    expect(await renderOrNotFound()).toBe("not-found");

    // a row for another remix
    withSupabase([feedRow({ id: "aaaaaaaa-0000-4000-8000-000000000999" })]);
    expect(await renderOrNotFound()).toBe("not-found");

    // a feed error
    withSupabase(null);
    expect(await renderOrNotFound()).toBe("not-found");

    // non-uuid ids: no database call
    withSupabase([feedRow()]);
    for (const id of ["1", "not-a-uuid", `${ID}x`, "../admin", `${ID}' or 1=1--`]) {
      expect({ id, result: await renderOrNotFound(id) }).toEqual({ id, result: "not-found" });
    }
    expect(db.current.rpcs).toHaveLength(0);
  });

  it("page is noindex", async () => {
    withSupabase([feedRow()]);
    const meta = await metadataFor();
    expect(meta?.robots).toMatchObject({ index: false });

    withSupabase([]);
    const missing = await metadataFor();
    expect(missing?.robots).toMatchObject({ index: false });
    expect(JSON.stringify(missing ?? {})).not.toContain("oat milk");

    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    const off = await metadataFor();
    expect(off?.robots).toMatchObject({ index: false });
  });

  it("not configured shows not set up yet", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    expect(await renderOrNotFound()).toBe("rendered");
    expect(screen.getByText(/Remixes are not set up yet/)).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^share/i })).toBeNull();
  });
});
