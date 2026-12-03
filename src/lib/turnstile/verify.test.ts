// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Task 4 slice D contract (src/lib/turnstile/verify.ts, server-only):
 *   turnstileEnabled() is true only when NEXT_PUBLIC_TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY
 *   are both set (read on every call).
 *   verifyTurnstile(token, { action, remoteIp? }) -> Promise<boolean>
 *   - Turned off: true, and Cloudflare is never called.
 *   - On: refuses (false, no network call) a token that is not a non-empty string of at most
 *     2048 characters. Otherwise POSTs secret, response and remoteip (when known) to
 *     https://challenges.cloudflare.com/turnstile/v0/siteverify (form-encoded or JSON) with a
 *     5 second timeout, and is true only when the answer is HTTP 200 with success === true,
 *     action === the expected action and hostname === the hostname of NEXT_PUBLIC_SITE_URL.
 *     Anything else, including a network error, a timeout or a bad body, is false (fail closed).
 */

vi.mock("server-only", () => ({}));

import { turnstileEnabled, verifyTurnstile } from "./verify";

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const SECRET = "0x4AAAAAAAsecret-for-tests";
const HOST = "shefmeetschef.netlify.app";
const TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
let fetchSpy: ReturnType<typeof vi.fn<FetchFn>>;

const answer = (body: unknown, status = 200) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const pass = (over: Record<string, unknown> = {}) =>
  answer({ success: true, action: "remix", hostname: HOST, "error-codes": [], challenge_ts: "2026-12-03T00:00:00Z", ...over });

function on() {
  vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "0x4AAAAAAAsite-key");
  vi.stubEnv("TURNSTILE_SECRET_KEY", SECRET);
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", `https://${HOST}`);
}

/** The fields sent to siteverify, whatever the encoding. */
async function sentFields(init: RequestInit | undefined): Promise<Record<string, string>> {
  const body = init?.body;
  if (body instanceof URLSearchParams) return Object.fromEntries(body);
  if (body instanceof FormData) return Object.fromEntries([...body].map(([k, v]) => [k, String(v)]));
  if (typeof body === "string") {
    try {
      return JSON.parse(body) as Record<string, string>;
    } catch {
      return Object.fromEntries(new URLSearchParams(body));
    }
  }
  throw new Error(`unexpected body ${String(body)}`);
}

beforeEach(() => {
  fetchSpy = vi.fn<FetchFn>(async () => pass());
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
  vi.stubEnv("TURNSTILE_SECRET_KEY", "");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", `https://${HOST}`);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("verifyTurnstile", () => {
  it("turned off (allowed) unless both keys are set", async () => {
    expect(turnstileEnabled()).toBe(false);
    expect(await verifyTurnstile(undefined, { action: "remix" })).toBe(true);

    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "0x4AAAAAAAsite-key");
    expect(turnstileEnabled()).toBe(false);
    expect(await verifyTurnstile(null, { action: "sign-in" })).toBe(true);

    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
    vi.stubEnv("TURNSTILE_SECRET_KEY", SECRET);
    expect(turnstileEnabled()).toBe(false);
    expect(await verifyTurnstile("", { action: "add-reel" })).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();

    // both set: on, and a missing token is now refused
    on();
    expect(turnstileEnabled()).toBe(true);
    expect(await verifyTurnstile(undefined, { action: "remix" })).toBe(false);
  });

  it("posts secret, response and remoteip to siteverify with a 5 second timeout", async () => {
    on();
    expect(await verifyTurnstile(TOKEN, { action: "remix", remoteIp: "203.0.113.9" })).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url instanceof Request ? url.url : url)).toBe(SITEVERIFY);
    expect(init?.method).toBe("POST");
    expect(await sentFields(init)).toMatchObject({ secret: SECRET, response: TOKEN, remoteip: "203.0.113.9" });
    // the secret is only in the body, never in the URL
    expect(String(url)).not.toContain(SECRET);
    expect(init?.signal).toBeInstanceOf(AbortSignal);

    // a hanging Cloudflare is given up on after about 5 seconds
    fetchSpy.mockImplementationOnce(
      (_u, i) =>
        new Promise((_resolve, reject) => {
          i?.signal?.addEventListener("abort", () => reject(i.signal?.reason ?? new Error("aborted")));
        }),
    );
    const started = Date.now();
    expect(await verifyTurnstile(TOKEN, { action: "remix" })).toBe(false);
    const took = Date.now() - started;
    expect(took).toBeGreaterThanOrEqual(4500);
    expect(took).toBeLessThan(7000);
  }, 15000);

  it("accepts success with the expected action and the site hostname", async () => {
    on();
    for (const action of ["sign-in", "remix", "add-reel"] as const) {
      fetchSpy.mockResolvedValueOnce(pass({ action }));
      expect({ action, ok: await verifyTurnstile(TOKEN, { action }) }).toEqual({ action, ok: true });
    }
    // the longest allowed token is still checked
    fetchSpy.mockResolvedValueOnce(pass());
    expect(await verifyTurnstile("a".repeat(2048), { action: "remix" })).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it("refuses a missing or over-2048-character token, a failed check, the wrong action or the wrong hostname", async () => {
    on();
    for (const bad of [undefined, null, "", "a".repeat(2049), 42, new File(["x"], "token.txt"), ["a", "b"]]) {
      expect(await verifyTurnstile(bad, { action: "remix" })).toBe(false);
    }
    // none of those reached Cloudflare
    expect(fetchSpy).not.toHaveBeenCalled();

    const refusals: [string, Response][] = [
      ["failed check", answer({ success: false, "error-codes": ["invalid-input-response"] })],
      ["success as a string", answer({ success: "true", action: "remix", hostname: HOST })],
      ["wrong action", pass({ action: "add-reel" })],
      ["no action", pass({ action: undefined })],
      ["wrong hostname", pass({ hostname: "evil.example" })],
      ["look-alike hostname", pass({ hostname: `${HOST}.evil.example` })],
      ["no hostname", pass({ hostname: undefined })],
      ["HTTP 500", answer({ success: true, action: "remix", hostname: HOST }, 500)],
      ["not JSON", answer("<html>oops</html>")],
    ];
    for (const [why, res] of refusals) {
      fetchSpy.mockResolvedValueOnce(res);
      expect({ why, ok: await verifyTurnstile(TOKEN, { action: "remix" }) }).toEqual({ why, ok: false });
    }
  });

  it("a network error or timeout refuses", async () => {
    on();
    fetchSpy.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await verifyTurnstile(TOKEN, { action: "remix" })).toBe(false);
    fetchSpy.mockRejectedValueOnce(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }));
    expect(await verifyTurnstile(TOKEN, { action: "remix" })).toBe(false);
    fetchSpy.mockRejectedValueOnce(Object.assign(new Error("aborted"), { name: "AbortError" }));
    expect(await verifyTurnstile(TOKEN, { action: "remix" })).toBe(false);
    // and the happy path still works after the errors (no stuck state)
    expect(await verifyTurnstile(TOKEN, { action: "remix" })).toBe(true);
  });
});
