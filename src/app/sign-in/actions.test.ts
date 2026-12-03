import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Task 4 slice D contract (src/app/sign-in/actions.ts, "use server"):
 *   sendMagicLink(prev, formData{ email, next, cf-turnstile-response }) -> MagicLinkState
 *   - Supabase not set up (createSupabaseServerClient() null): { status: "not-configured",
 *     message: "...not set up yet..." }, and no email.
 *   - The email is trimmed; it must look like an address and be at most 254 characters, else
 *     { status: "invalid", message } and no email.
 *   - verifyTurnstile(token, { action: "sign-in", remoteIp: clientIp(headers()) }) runs before
 *     signInWithOtp. A failed check returns { status: "error", message: "...try again..." } and
 *     sends no email.
 *   - signInWithOtp({ email, options: { emailRedirectTo: siteUrl() + "/auth/callback?next=" +
 *     safeNext(next) } }). Success: { status: "sent" }. A Supabase error: { status: "error" } with
 *     a friendly message that never echoes Supabase's own text.
 */

vi.mock("server-only", () => ({}));

const { signInWithOtp, order, verifyTurnstile, serverClient } = vi.hoisted(() => {
  const order: string[] = [];
  const signInWithOtp = vi.fn(async (_args: { email: string; options?: { emailRedirectTo?: string } }) => {
    order.push("signInWithOtp");
    return { data: {}, error: null as { message: string; status?: number } | null };
  });
  return {
    order,
    signInWithOtp,
    verifyTurnstile: vi.fn(async (_token: unknown, _opts: { action: string; remoteIp?: string | null }) => {
      order.push("verify");
      return true;
    }),
    serverClient: { current: null as unknown },
  };
});
vi.mock("@/lib/turnstile/verify", () => ({ verifyTurnstile, turnstileEnabled: vi.fn(() => true) }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn(async () => serverClient.current) }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers({ "x-nf-client-connection-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1" })),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  }),
}));

import { sendMagicLink, type MagicLinkState } from "./actions";

const SITE = "https://shefmeetschef.netlify.app";

function form(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}
const good = (over: Record<string, string> = {}) =>
  form({ email: "cook@example.com", next: "/cookbook", "cf-turnstile-response": "turnstile-token", ...over });

const status = (s: MagicLinkState) => s?.status;
const message = (s: MagicLinkState) => (s && "message" in s ? s.message : "");

beforeEach(() => {
  order.length = 0;
  signInWithOtp.mockClear();
  verifyTurnstile.mockClear();
  verifyTurnstile.mockImplementation(async () => {
    order.push("verify");
    return true;
  });
  serverClient.current = { auth: { signInWithOtp } };
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
});
afterEach(() => vi.unstubAllEnvs());

describe("sendMagicLink", () => {
  it("sendMagicLink checks Turnstile before signInWithOtp", async () => {
    const res = await sendMagicLink(null, good());
    expect(status(res)).toBe("sent");
    expect(verifyTurnstile).toHaveBeenCalledTimes(1);
    expect(verifyTurnstile).toHaveBeenCalledWith("turnstile-token", expect.objectContaining({ action: "sign-in", remoteIp: "203.0.113.7" }));
    expect(signInWithOtp).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["verify", "signInWithOtp"]);
  });

  it("a failed check returns the try-again message and sends no email", async () => {
    verifyTurnstile.mockImplementation(async () => {
      order.push("verify");
      return false;
    });
    const res = await sendMagicLink(null, good());
    expect(status(res)).toBe("error");
    expect(message(res)).toMatch(/try again/i);
    expect(signInWithOtp).not.toHaveBeenCalled();

    // no token at all is passed on for checking too (the check decides), and still no email
    const none = await sendMagicLink(null, good({ "cf-turnstile-response": "" }));
    expect(status(none)).not.toBe("sent");
    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it("emailRedirectTo is siteUrl + /auth/callback with a safeNext next", async () => {
    const redirectFor = async (next: string | undefined) => {
      signInWithOtp.mockClear();
      const fields: Record<string, string> = { email: "  cook@example.com  ", "cf-turnstile-response": "t" };
      if (next !== undefined) fields.next = next;
      expect(status(await sendMagicLink(null, form(fields)))).toBe("sent");
      const args = signInWithOtp.mock.calls[0][0];
      expect(args.email).toBe("cook@example.com");
      const url = new URL(args.options!.emailRedirectTo!);
      expect(`${url.origin}${url.pathname}`).toBe(`${SITE}/auth/callback`);
      return url.searchParams.get("next");
    };
    expect(await redirectFor("/cookbook")).toBe("/cookbook");
    expect(await redirectFor("/recipes/masala-chai/remix")).toBe("/recipes/masala-chai/remix");
    // open redirects are refused
    for (const bad of ["//evil.example", "https://evil.example/", "/\\evil.example", "javascript:alert(1)", ""]) {
      expect({ bad, next: await redirectFor(bad) }).toEqual({ bad, next: "/" });
    }
    expect(await redirectFor(undefined)).toBe("/");

    // the site address comes from NEXT_PUBLIC_SITE_URL, never from request headers
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://preview--shefmeetschef.netlify.app");
    signInWithOtp.mockClear();
    await sendMagicLink(null, good());
    expect(signInWithOtp.mock.calls[0][0].options!.emailRedirectTo).toMatch(/^https:\/\/preview--shefmeetschef\.netlify\.app\/auth\/callback\?/);
  });

  it("an invalid email is refused", async () => {
    for (const email of ["", "   ", "not-an-email", "cook@", "@example.com", "a b@example.com", `${"a".repeat(250)}@example.com`]) {
      const res = await sendMagicLink(null, good({ email }));
      expect({ email: email.slice(0, 20), status: status(res) }).toEqual({ email: email.slice(0, 20), status: "invalid" });
    }
    const missing = new FormData();
    missing.set("cf-turnstile-response", "t");
    expect(status(await sendMagicLink(null, missing))).toBe("invalid");
    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it("a Supabase error gives a friendly message without Supabase's own text", async () => {
    signInWithOtp.mockResolvedValueOnce({ data: {}, error: { message: "Email rate limit exceeded for cook@example.com", status: 429 } });
    const res = await sendMagicLink(null, good());
    expect(status(res)).toBe("error");
    expect(message(res)).not.toMatch(/rate limit|cook@example\.com/i);
    expect(message(res).length).toBeGreaterThan(0);
  });

  it("not configured says not set up yet", async () => {
    serverClient.current = null;
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    const res = await sendMagicLink(null, good());
    expect(status(res)).toBe("not-configured");
    expect(message(res)).toMatch(/not set up yet/i);
    expect(signInWithOtp).not.toHaveBeenCalled();
  });
});
