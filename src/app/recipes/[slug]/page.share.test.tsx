import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { makeFakeClient, newFakeDb, type FakeDb } from "@/test/fake-supabase-rls";

/*
 * Contract (task 4 slice B): the recipe page shows <ShareButton> (src/components/share/ShareButton)
 * for Shef recipes only, with storyUrl "/recipes/<slug>/story" and the page's absolute URL.
 * ShareButton renders a "Share" button and a "Download story image" link to the story PNG.
 * A user's private outside recipe has no Share and no story link.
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
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/recipes/masala-chai",
  useSearchParams: () => new URLSearchParams(),
}));

import RecipePage from "./page";

const OWNER = { id: "b0000000-0000-4000-8000-000000000002", email: "owner@example.com" };
const OUTSIDE_SLUG = "reel-nanis-dal-abc123";
const outsideRow = {
  id: "o1",
  slug: OUTSIDE_SLUG,
  title: "Nani's Dal Tadka",
  description: "A weeknight dal.",
  reel_url: "https://www.instagram.com/nani.cooks/reel/ABC123/",
  youtube_url: null,
  cover_image_url: null,
  source: "outside",
  owner_id: OWNER.id,
  ingredients: [{ qty: 1, unit: "cup", item: "toor dal" }],
  steps: [{ text: "Pressure cook the dal." }],
  base_servings: 2,
  prep_minutes: 5,
  cook_minutes: 20,
  cuisine: "indian",
  diet_tags: ["vegan"],
  allergens: [],
  categories: [],
  status: "live",
  published_at: null,
};

afterEach(() => {
  vi.unstubAllEnvs();
  db.current = null as unknown as FakeDb;
});

describe("recipe page Share", () => {
  it("Shef recipe shows Share", async () => {
    // sample recipes (no Supabase env)
    render(await RecipePage({ params: Promise.resolve({ slug: "masala-chai" }) }));
    expect(screen.getByRole("button", { name: /^share/i })).toBeInTheDocument();
    const download = screen.getByRole("link", { name: /download story image/i });
    expect(download).toHaveAttribute("href", "/recipes/masala-chai/story");
  });

  it("outside recipe has no Share", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    db.current = newFakeDb();
    db.current.rows = [outsideRow];
    db.current.user = OWNER; // the owner, who can see their own outside recipe
    db.current.rpcResult.usage_remaining = { data: 10, error: null };

    render(await RecipePage({ params: Promise.resolve({ slug: OUTSIDE_SLUG }) }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Nani's Dal Tadka");
    expect(screen.queryByRole("button", { name: /^share/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /download story image/i })).toBeNull();
    expect(document.querySelector(`a[href*="/story"]`)).toBeNull();
  });
});
