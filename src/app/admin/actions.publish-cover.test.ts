import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/*
 * CHANGED IN FOLLOW-UPS REVIEW: when publishing tried to copy a cover and the copy failed (so the
 * cover was cleared), updateDraft redirects to "/admin?published=1&cover=0" instead of
 * "/admin?published=1", so /admin can say the photo was not copied. A successful copy, a cover
 * already on Supabase Storage, or no cover at all keeps "/admin?published=1". Plain save is
 * unchanged ("/admin/recipes/<id>?saved=1").
 *
 * Follow-up contract (website-follow-ups, item 2): publishing a draft copies its social cover into
 * recipe-images through the real copyCoverToStorage (not mocked here), which downloads it with
 * fetchSafeCover (allow-list, no redirects, JPEG/PNG by magic bytes). A cover that cannot be copied
 * safely is cleared (cover_image_url null) rather than kept as an expiring social link.
 */

type Op = { table: string; method: string; payload?: Record<string, unknown>; filters: [string, string, unknown][] };
const state: {
  ops: Op[];
  uploads: { bucket: string; path: string; body: unknown; options: unknown }[];
  recipe: Record<string, unknown>;
} = { ops: [], uploads: [], recipe: {} };

const ADMIN = { id: "a0000000-0000-4000-8000-000000000001", email: "shef@example.com" };
const ID = "11111111-1111-4111-8111-111111111111";
const PUBLIC = "https://abc.supabase.co/storage/v1/object/public/recipe-images/";

function makeClient() {
  const from = (table: string) => {
    const op: Op = { table, method: "select", filters: [] };
    state.ops.push(op);
    const result = () => {
      if (table === "profiles") return { data: { id: ADMIN.id, is_admin: true }, error: null };
      if (table === "recipes" && op.method === "select") return { data: state.recipe, error: null };
      return { data: null, error: null };
    };
    const b: Record<string, unknown> = {};
    for (const m of ["insert", "update", "delete", "upsert"]) {
      b[m] = (payload?: Record<string, unknown>) => {
        op.method = m;
        op.payload = payload;
        return b;
      };
    }
    b.select = () => b;
    for (const f of ["eq", "neq", "is", "in", "match", "filter", "order", "limit", "not"]) {
      b[f] = (col: string, val?: unknown) => {
        op.filters.push([f, col, val]);
        return b;
      };
    }
    b.single = async () => result();
    b.maybeSingle = async () => result();
    b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
    return b;
  };
  return {
    auth: { getUser: async () => ({ data: { user: ADMIN }, error: null }) },
    from: vi.fn(from),
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, body: unknown, options: unknown) => {
          state.uploads.push({ bucket, path, body, options });
          return { data: { path }, error: null };
        },
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://abc.supabase.co/storage/v1/object/public/${bucket}/${path}` } }),
      }),
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn(async () => makeClient()) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  }),
  notFound: vi.fn(() => {
    throw Object.assign(new Error("NEXT_NOT_FOUND"), { digest: "NEXT_NOT_FOUND" });
  }),
}));

import { updateDraft } from "./actions";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 1, 2, 3, 4]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);

function publishForm(): FormData {
  const fields: Record<string, string[]> = {
    id: [ID],
    intent: ["publish"],
    title: ["Paneer Tikka"],
    description: ["Smoky."],
    base_servings: ["2"],
    prep_minutes: ["10"],
    cook_minutes: ["12"],
    cuisine: ["indian"],
    diet_tags: ["vegetarian"],
    allergens: ["milk"],
    categories: ["air-fryer"],
    ingredient_qty: ["200"],
    ingredient_unit: ["g"],
    ingredient_item: ["paneer"],
    ingredient_note: [""],
    step: ["Marinate.", "Air fry."],
  };
  const fd = new FormData();
  for (const [k, vs] of Object.entries(fields)) for (const v of vs) fd.append(k, v);
  return fd;
}

/** Where the last updateDraft call redirected to (CHANGED IN FOLLOW-UPS REVIEW). */
let redirectedTo: string | null = null;

async function publish(cover: string | null, opts: { status?: string; intent?: string } = {}) {
  state.recipe = {
    slug: "paneer-tikka",
    status: opts.status ?? "draft",
    published_at: opts.status === "live" ? "2026-01-02T03:04:05.000Z" : null,
    cover_image_url: cover,
  };
  redirectedTo = null;
  const fd = publishForm();
  if (opts.intent) fd.set("intent", opts.intent);
  try {
    await updateDraft({}, fd);
  } catch (e) {
    const digest = (e as { digest?: string }).digest;
    if (!digest?.startsWith("NEXT_REDIRECT")) throw e;
    redirectedTo = digest.slice("NEXT_REDIRECT;".length);
  }
  const withCover = state.ops.filter((o) => o.table === "recipes" && o.method === "update" && o.payload && "cover_image_url" in o.payload);
  return withCover.at(-1)?.payload?.cover_image_url;
}

const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(JPEG as BodyInit, { status: 200 }));

beforeEach(() => {
  state.ops = [];
  state.uploads = [];
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JPEG as BodyInit, { status: 200, headers: { "content-type": "image/jpeg" } }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("updateDraft publish: safe cover copy", () => {
  it("publishing a draft whose cover is an i.ytimg.com URL stores the Supabase public URL", async () => {
    const cover = "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg";
    await expect(publish(cover)).resolves.toBe(`${PUBLIC}paneer-tikka.jpg`);
    expect(String(fetchMock.mock.calls[0][0])).toBe(cover);
    expect(state.uploads).toHaveLength(1);
    expect(state.uploads[0]).toMatchObject({ bucket: "recipe-images", path: "paneer-tikka.jpg" });
  });

  it("downloads the cover without following redirects", async () => {
    await publish("https://scontent.cdninstagram.com/v/abc.jpg?oh=x");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(["error", "manual"]).toContain(fetchMock.mock.calls[0][1]?.redirect);
  });

  it("a cover off the allow-list is never fetched and the recipe publishes with no cover", async () => {
    await expect(publish("https://evil.example/tracker.jpg")).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.uploads).toEqual([]);
    // it still went live
    expect(state.ops.some((o) => o.table === "recipes" && o.payload?.status === "live")).toBe(true);
  });

  it("a WebP cover is not copied (the story card cannot draw it) and is cleared", async () => {
    fetchMock.mockImplementation(async () => new Response(WEBP as BodyInit, { status: 200, headers: { "content-type": "image/webp" } }));
    await expect(publish("https://i.ytimg.com/vi/x/hqdefault.webp")).resolves.toBeNull();
    expect(state.uploads).toEqual([]);
  });
});

// CHANGED IN FOLLOW-UPS REVIEW
describe("updateDraft publish: tells /admin when the cover was not copied", () => {
  it("a failed copy redirects to /admin?published=1&cover=0", async () => {
    await expect(publish("https://evil.example/tracker.jpg")).resolves.toBeNull();
    expect(redirectedTo).toBe("/admin?published=1&cover=0");

    // a download that fails on an allowed host, too
    fetchMock.mockImplementation(async () => new Response("nope", { status: 404 }));
    await expect(publish("https://i.ytimg.com/vi/x/hqdefault.jpg")).resolves.toBeNull();
    expect(redirectedTo).toBe("/admin?published=1&cover=0");
  });

  it("re-publishing a live recipe whose copy fails also says so", async () => {
    await publish("https://evil.example/tracker.jpg", { status: "live" });
    expect(redirectedTo).toBe("/admin?published=1&cover=0");
  });

  it("a copied, already stored, or missing cover redirects to plain /admin?published=1", async () => {
    await expect(publish("https://i.ytimg.com/vi/x/hqdefault.jpg")).resolves.toBe(`${PUBLIC}paneer-tikka.jpg`);
    expect(redirectedTo).toBe("/admin?published=1");

    await publish(`${PUBLIC}paneer-tikka.jpg`);
    expect(fetchMock).toHaveBeenCalledTimes(1); // only the first publish fetched
    expect(redirectedTo).toBe("/admin?published=1");

    await publish(null);
    expect(redirectedTo).toBe("/admin?published=1");
  });

  it("plain save is unchanged and never copies", async () => {
    await publish("https://evil.example/tracker.jpg", { intent: "save" });
    expect(redirectedTo).toBe(`/admin/recipes/${ID}?saved=1`);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
