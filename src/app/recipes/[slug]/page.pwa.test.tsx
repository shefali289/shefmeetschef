import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

/*
 * Review follow-up (task 4 slice C): the service worker caches a cross-origin recipe image only when
 * it is a CORS 200 response (never opaque), so the recipe cover <img> on /recipes/[slug] is
 * requested with crossOrigin="anonymous".
 */

const { COVER } = vi.hoisted(() => ({
  COVER: "https://abcdefghijklmnop.supabase.co/storage/v1/object/public/recipe-images/masala-chai/cover.jpg",
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/sample-recipes", async (orig) => {
  const real = await orig<typeof import("@/lib/sample-recipes")>();
  return {
    ...real,
    sampleRecipes: real.sampleRecipes.map((r) => (r.slug === "masala-chai" ? { ...r, cover_image_url: COVER } : r)),
  };
});
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn(async () => null) }));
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

describe("recipe page (PWA review follow-ups)", () => {
  it('the recipe cover image has crossOrigin="anonymous"', async () => {
    // Runs on sample recipes (no Supabase env vars), with a public cover image on masala-chai.
    const { container } = render(await RecipePage({ params: Promise.resolve({ slug: "masala-chai" }) }));
    const cover = [...container.querySelectorAll("img")].find((img) => img.getAttribute("src") === COVER);
    expect(cover, "control: the cover image is rendered").toBeDefined();
    expect(cover!.getAttribute("crossorigin")).toBe("anonymous");
  });
});
