import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFakeClient, newFakeDb, type FakeDb } from "@/test/fake-supabase-rls";

/*
 * Task 4 slice D contract (postRemixAction, src/app/recipes/[slug]/remix/actions.ts):
 *   After the signed-in user is known, and before anything else (recipe read, download, usage,
 *   ban check, insert, Gemini), it calls verifyTurnstile(formData "cf-turnstile-response",
 *   { action: "remix", remoteIp: clientIp(headers()) }). A failed check returns
 *   { status: "error", message: "...try again..." } and removes the photo the browser already
 *   uploaded (with the user's own client), but only when photo_path is in the user's own folder
 *   (isOwnPhotoPath). A passing check carries on as before.
 */

vi.mock("server-only", () => ({}));

const { db, verifyTurnstile } = vi.hoisted(() => ({
  db: { current: null as unknown as FakeDb },
  verifyTurnstile: vi.fn(async (_token: unknown, _opts: { action: string; remoteIp?: string | null }) => false),
}));
vi.mock("@/lib/turnstile/verify", () => ({ verifyTurnstile, turnstileEnabled: vi.fn(() => true) }));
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
  headers: vi.fn(async () => new Headers({ "x-nf-client-connection-ip": "203.0.113.7" })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  }),
  notFound: vi.fn(() => {
    throw Object.assign(new Error("NEXT_NOT_FOUND"), { digest: "NEXT_NOT_FOUND" });
  }),
}));

import { postRemixAction } from "./actions";

const USER = { id: "b0000000-0000-4000-8000-000000000002", email: "cook@example.com" };
const OTHER = "c0000000-0000-4000-8000-000000000003";
const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const PATH = `${USER.id}/${UUID}.jpg`;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);
const fetchSpy = vi.fn(async () => new Response("{}"));

const shefRow = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "masala-chai",
  title: "Masala Chai",
  description: null,
  reel_url: null,
  youtube_url: null,
  cover_image_url: null,
  source: "shef",
  owner_id: null,
  ingredients: [{ qty: 1, unit: "cup", item: "milk" }],
  steps: [{ text: "Boil." }],
  base_servings: 2,
  prep_minutes: 2,
  cook_minutes: 8,
  cuisine: "indian",
  diet_tags: ["vegetarian"],
  allergens: ["milk"],
  categories: ["drinks"],
  status: "live",
  published_at: "2026-11-01T00:00:00Z",
};

function form(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}
const goodForm = (over: Record<string, string> = {}) =>
  form({ slug: "masala-chai", photo_path: PATH, changes: "Oat milk and less sugar.", "cf-turnstile-response": "turnstile-token", ...over });

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("GEMINI_API_KEY", "server-gemini-key");
  db.current = newFakeDb();
  db.current.rows = [shefRow];
  db.current.user = USER;
  db.current.objects[`remix-photos/${PATH}`] = JPEG;
  db.current.objects[`remix-photos/${OTHER}/${UUID}.jpg`] = JPEG;
  db.current.rpcResult.usage_remaining = { data: 4, error: null };
  db.current.rpcResult.is_banned = { data: false, error: null };
  verifyTurnstile.mockReset();
  verifyTurnstile.mockResolvedValue(false);
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  db.current = null as unknown as FakeDb;
});

describe("postRemixAction bot check", () => {
  it("a failed bot check returns an error and removes the uploaded photo before any insert", async () => {
    const res = await postRemixAction(null, goodForm());
    expect(res).toMatchObject({ status: "error" });
    expect((res as { message: string }).message).toMatch(/try again/i);
    expect(verifyTurnstile).toHaveBeenCalledWith("turnstile-token", expect.objectContaining({ action: "remix", remoteIp: "203.0.113.7" }));

    // the photo is gone, with the user's own client, and nothing else happened
    const removes = db.current.storage.filter((s) => s.method === "remove");
    expect(removes).toEqual([{ client: "session", bucket: "remix-photos", method: "remove", args: [[PATH]] }]);
    expect(db.current.objects[`remix-photos/${PATH}`]).toBeUndefined();
    expect(db.current.writes).toEqual([]);
    expect(db.current.rpcs).toEqual([]);
    expect(db.current.storage.filter((s) => s.method === "download")).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a failed bot check never removes a photo outside the user's own folder", async () => {
    for (const photo_path of [`${OTHER}/${UUID}.jpg`, `${USER.id}/../${OTHER}/${UUID}.jpg`, "", "x".repeat(300)]) {
      db.current.storage = [];
      const res = await postRemixAction(null, goodForm({ photo_path }));
      expect(res).toMatchObject({ status: "error" });
      const removed = db.current.storage.filter((s) => s.method === "remove");
      expect({ photo_path: photo_path.slice(0, 60), removed }).toEqual({ photo_path: photo_path.slice(0, 60), removed: [] });
    }
    expect(db.current.objects[`remix-photos/${OTHER}/${UUID}.jpg`]).toBeDefined();
    expect(db.current.writes).toEqual([]);
  });

  it("a passing bot check posts the remix as before", async () => {
    verifyTurnstile.mockResolvedValue(true);
    vi.stubEnv("GEMINI_API_KEY", "");
    const res = await postRemixAction(null, goodForm());
    expect(res).toMatchObject({ status: "pending" });
    expect(db.current.writes.filter((w) => w.table === "remixes")).toHaveLength(1);
    expect(db.current.storage.filter((s) => s.method === "remove")).toEqual([]);
    expect(verifyTurnstile).toHaveBeenCalledTimes(1);
  });
});
