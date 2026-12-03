import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

/*
 * Task 4 review (13): the recipe cover <img> gets crossOrigin="anonymous" ONLY when the cover is a
 * public Supabase recipe-images URL (https://<project>.supabase.co/storage/v1/object/public/recipe-images/...).
 * Instagram and YouTube thumbnail covers (and any other host) have no crossorigin attribute: those
 * hosts send no CORS headers, so a CORS request would break the image.
 * The Supabase case is also covered by page.pwa.test.tsx.
 */

const { cover } = vi.hoisted(() => ({ cover: { url: "" } }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/sample-recipes", async (orig) => {
  const real = await orig<typeof import("@/lib/sample-recipes")>();
  return {
    ...real,
    get sampleRecipes() {
      return real.sampleRecipes.map((r) => (r.slug === "masala-chai" ? { ...r, cover_image_url: cover.url } : r));
    },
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

async function coverImg(url: string) {
  cover.url = url;
  const { container, unmount } = render(await RecipePage({ params: Promise.resolve({ slug: "masala-chai" }) }));
  const img = [...container.querySelectorAll("img")].find((i) => i.getAttribute("src") === url);
  expect(img, `control: the cover ${url} is rendered`).toBeDefined();
  const value = img!.getAttribute("crossorigin");
  unmount();
  return value;
}

describe("recipe cover crossOrigin (review)", () => {
  it("an Instagram or YouTube thumbnail cover has no crossorigin attribute", async () => {
    for (const url of [
      "https://i.ytimg.com/vi/pAnEeRtIkKa/hqdefault.jpg",
      "https://img.youtube.com/vi/pAnEeRtIkKa/maxresdefault.jpg",
      "https://scontent.cdninstagram.com/v/t51.29350-15/cover.jpg",
      "https://instagram.fakl1-1.fna.fbcdn.net/v/t51.29350-15/cover.jpg",
      // a look-alike path on another host is not a Supabase URL
      "https://evil.example/storage/v1/object/public/recipe-images/cover.jpg",
    ]) {
      expect({ url, crossorigin: await coverImg(url) }).toEqual({ url, crossorigin: null });
    }
  });

  it("control: a public Supabase recipe-images cover keeps crossOrigin anonymous", async () => {
    const url = "https://abcdefghijklmnop.supabase.co/storage/v1/object/public/recipe-images/masala-chai/cover.jpg";
    expect(await coverImg(url)).toBe("anonymous");
  });
});
