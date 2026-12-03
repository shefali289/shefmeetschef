import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";

vi.mock("server-only", () => ({}));
vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Contract: /cookbook (signed in) renders a small client helper that calls keepOffline(slug) from
 * @/lib/pwa/register once per saved Shef recipe: book.all items with recipe.source "shef", in the
 * order loadCookbook returns them (newest save first), at most 30. Outside recipes (reel-*, the
 * user's own reels in "My reels" or saved ones) are never sent. Nothing is sent when Supabase is not
 * set up or the visitor is signed out.
 */

const { createSupabaseServerClient, loadCookbook, redirect, keepOffline } = vi.hoisted(() => ({
  createSupabaseServerClient: vi.fn(),
  loadCookbook: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  }),
  keepOffline: vi.fn(async () => undefined),
}));
vi.mock("@/lib/pwa/register", () => ({
  keepOffline,
  clearOfflineCache: vi.fn(async () => undefined),
  registerServiceWorker: vi.fn(async () => undefined),
}));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient }));
vi.mock("@/lib/cookbook/cookbook", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/cookbook/cookbook")>()),
  loadCookbook,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));
vi.mock("next/navigation", () => ({
  redirect,
  notFound: vi.fn(() => {
    throw Object.assign(new Error("NEXT_NOT_FOUND"), { digest: "NEXT_NOT_FOUND" });
  }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/cookbook",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./actions", () => ({
  toggleSave: vi.fn(async () => ({})),
  createFolder: vi.fn(async () => ({})),
  renameFolder: vi.fn(async () => ({})),
  deleteFolder: vi.fn(async () => ({})),
  moveSave: vi.fn(async () => ({})),
  removeSave: vi.fn(async () => ({})),
}));
vi.mock("./reel-actions", () => ({ deleteReel: vi.fn(async () => ({})) }));

import CookbookPage from "./page";
import type { Cookbook, CookbookItem } from "@/lib/cookbook/cookbook";

const USER = { id: "b0000000-0000-4000-8000-000000000002", email: "cook@example.com" };
let currentUser: typeof USER | null = USER;
const client = { auth: { getUser: async () => ({ data: { user: currentUser }, error: null }) }, from: vi.fn() };

function item(n: number, outside = false): CookbookItem {
  return {
    saveId: `s0000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    folderId: null,
    savedAt: `2026-11-01T00:${String(n).padStart(2, "0")}:00Z`,
    recipe: {
      id: `r0000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
      slug: outside ? `reel-reel-dish-${n}-abc123` : `dish-${n}`,
      title: outside ? `Reel Dish ${n}` : `Dish ${n}`,
      cover_image_url: null,
      source: outside ? "outside" : "shef",
    },
  };
}

/** 33 saved Shef recipes (newest first) with two saved outside reels mixed in, plus two own reels. */
function bigCookbook(): Cookbook {
  const all: CookbookItem[] = [];
  for (let n = 33; n >= 1; n--) {
    all.push(item(n));
    if (n === 30) all.push(item(50, true));
    if (n === 10) all.push(item(51, true));
  }
  return { all, myReels: [item(60, true), item(61, true)], folders: [], unavailable: [], used: 33, limit: 30 };
}

async function renderPage() {
  const ui = await CookbookPage({ searchParams: Promise.resolve({}) });
  return render(ui as unknown as React.ReactElement);
}

beforeEach(() => {
  currentUser = USER;
  createSupabaseServerClient.mockReset();
  createSupabaseServerClient.mockImplementation(async () => client);
  loadCookbook.mockReset();
  loadCookbook.mockImplementation(async () => bigCookbook());
  keepOffline.mockClear();
  redirect.mockClear();
});

describe("/cookbook page (offline)", () => {
  it("the cookbook asks to keep the user's saved Shef recipes offline (at most 30)", async () => {
    await renderPage();
    const expected = Array.from({ length: 30 }, (_, i) => `dish-${33 - i}`);
    await waitFor(() => expect(keepOffline).toHaveBeenCalledTimes(30));
    await new Promise((r) => setTimeout(r, 20));
    expect(keepOffline).toHaveBeenCalledTimes(30);
    const slugs = keepOffline.mock.calls.map((c) => (c as unknown[])[0]);
    expect(new Set(slugs)).toEqual(new Set(expected));
    expect(slugs.some((s) => String(s).startsWith("reel-"))).toBe(false);

    // Not set up: nothing is sent.
    keepOffline.mockClear();
    createSupabaseServerClient.mockImplementation(async () => null);
    await renderPage();
    await new Promise((r) => setTimeout(r, 20));
    expect(keepOffline).not.toHaveBeenCalled();

    // Signed out: redirected, nothing is sent.
    currentUser = null;
    createSupabaseServerClient.mockImplementation(async () => client);
    await expect(renderPage()).rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_REDIRECT;/) });
    expect(keepOffline).not.toHaveBeenCalled();
  });
});
