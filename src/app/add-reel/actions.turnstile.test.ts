import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { geminiJson, makeFakeClient, newFakeDb, type FakeDb } from "@/test/fake-supabase-rls";

/*
 * Task 4 slice D contract (addReelAction, src/app/add-reel/actions.ts):
 *   Once the signed-in user is known, and before usage, Gemini or any write, it calls
 *   verifyTurnstile(formData "cf-turnstile-response", { action: "add-reel",
 *   remoteIp: clientIp(headers()) }). A failed check returns { status: "error",
 *   message: "...try again..." }: no usage_remaining / consume_usage rpc, no Gemini fetch, no
 *   recipe or save insert. A passing check carries on as before.
 */

const { db, verifyTurnstile } = vi.hoisted(() => ({
  db: { current: null as unknown as FakeDb },
  verifyTurnstile: vi.fn(async (_token: unknown, _opts: { action: string; remoteIp?: string | null }) => false),
}));
vi.mock("@/lib/turnstile/verify", () => ({ verifyTurnstile, turnstileEnabled: vi.fn(() => true) }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
    db.current.sessionClients++;
    return makeFakeClient(db.current, "session");
  }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => makeFakeClient(db.current, "anon")),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers({ "x-forwarded-for": "198.51.100.5, 10.0.0.1" })),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  }),
  notFound: vi.fn(() => {
    throw Object.assign(new Error("NEXT_NOT_FOUND"), { digest: "NEXT_NOT_FOUND" });
  }),
}));

import { addReelAction } from "./actions";

const USER = { id: "b0000000-0000-4000-8000-000000000002", email: "cook@example.com" };
const REEL = "https://www.instagram.com/reel/C5mAsalaCh1/";
const CAPTION = "Masala chai. 1 cup water, 1 cup milk, 2 tsp tea. Boil and strain.";
const MODEL_OUTPUT = {
  has_recipe: true,
  title: "Masala Chai",
  description: "Spiced tea.",
  ingredients: [{ qty: 1, unit: "cup", item: "water", note: null }],
  steps: [{ text: "Boil." }],
  base_servings: 2,
  prep_minutes: 2,
  cook_minutes: 8,
  cuisine: "indian",
  diet_tags: ["vegetarian"],
  allergens: ["milk"],
  categories: ["drinks"],
};
const fetchSpy = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => geminiJson(MODEL_OUTPUT));

function form(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
}
const goodForm = () => form({ url: REEL, caption: CAPTION, "cf-turnstile-response": "turnstile-token" });

async function settle<T>(p: Promise<T>): Promise<{ value?: T; redirected?: string; error?: unknown }> {
  try {
    return { value: await p };
  } catch (e) {
    const digest = (e as { digest?: string }).digest;
    if (digest?.startsWith("NEXT_REDIRECT;")) return { redirected: digest.slice("NEXT_REDIRECT;".length) };
    return { error: e };
  }
}

beforeEach(() => {
  db.current = newFakeDb();
  db.current.user = USER;
  db.current.rpcResult.usage_remaining = { data: 3, error: null };
  db.current.rpcResult.consume_usage = { data: 2, error: null };
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("GEMINI_API_KEY", "server-gemini-key");
  verifyTurnstile.mockReset();
  verifyTurnstile.mockResolvedValue(false);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("addReelAction bot check", () => {
  it("a failed bot check returns an error before usage or Gemini", async () => {
    const r = await settle(addReelAction(null, goodForm()));
    expect(r.error).toBeUndefined();
    expect(r.redirected).toBeUndefined();
    expect(r.value).toMatchObject({ status: "error" });
    expect((r.value as { message: string }).message).toMatch(/try again/i);
    expect(verifyTurnstile).toHaveBeenCalledWith("turnstile-token", expect.objectContaining({ action: "add-reel", remoteIp: "198.51.100.5" }));

    expect(db.current.rpcs).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(db.current.writes).toEqual([]);
  });

  it("a signed-out visitor is sent to sign in before the bot check", async () => {
    db.current.user = null;
    const r = await settle(addReelAction(null, goodForm()));
    expect(r.redirected).toMatch(/^\/sign-in\?next=/);
    expect(verifyTurnstile).not.toHaveBeenCalled();
  });

  it("a passing bot check adds the reel as before", async () => {
    verifyTurnstile.mockResolvedValue(true);
    const r = await settle(addReelAction(null, goodForm()));
    expect(r.redirected).toMatch(/^\/recipes\/reel-/);
    expect(verifyTurnstile).toHaveBeenCalledTimes(1);
    expect(db.current.writes.filter((w) => w.table === "recipes")).toHaveLength(1);
  });
});
