import { describe, expect, it } from "vitest";
import { scrubEvent, type ScrubEvent } from "./scrub";

/*
 * Task 4 review (blocking 1): scrubEvent also cleans event.contexts and event.extra, at any depth.
 * Next.js puts the request path in contexts.nextjs.request_path, and code can put anything in
 * extra. URL-ish strings (starting with "/", "http://" or "https://") go through the same URL clean
 * as request.url (query and fragment removed, /recipes/reel-<slug> masked); every other string is
 * redacted (emails, access_token= / token= / apikey= values, reel slugs). Other values are kept.
 */

const PATH = "/recipes/reel-secret-dal/remix?next=/x&code=abc";

describe("scrubEvent contexts and extra (review)", () => {
  it("cleans contexts.nextjs.request_path like a URL", () => {
    const out = scrubEvent({
      contexts: { nextjs: { request_path: PATH, router_kind: "App Router", route_type: "render" } },
    } as ScrubEvent)!;
    const nextjs = (out.contexts as Record<string, Record<string, unknown>>).nextjs;
    expect(nextjs.request_path).toBe("/recipes/reel-[private]/remix");
    expect(nextjs.router_kind).toBe("App Router");
    expect(nextjs.route_type).toBe("render");
  });

  it("cleans URL-ish strings in extra and redacts the other strings, at any depth", () => {
    const out = scrubEvent({
      extra: {
        url: "https://shefmeetschef.netlify.app/recipes/reel-secret-dal?code=abc#access_token=xyz",
        path: PATH,
        note: "Could not email cook@example.com about /recipes/reel-secret-dal",
        nested: { from: "/sign-in?next=%2Fcookbook", deeper: { to: PATH }, list: [PATH, "token=tok_123 here"] },
        count: 3,
        ok: true,
        nothing: null,
      },
    } as ScrubEvent)!;
    const extra = out.extra as Record<string, unknown>;
    expect(extra.url).toBe("https://shefmeetschef.netlify.app/recipes/reel-[private]");
    expect(extra.path).toBe("/recipes/reel-[private]/remix");
    expect(extra.note).toMatch(/^Could not email /);
    expect(extra.nested).toEqual({
      from: "/sign-in",
      deeper: { to: "/recipes/reel-[private]/remix" },
      list: ["/recipes/reel-[private]/remix", expect.not.stringContaining("tok_123")],
    });
    expect(extra.count).toBe(3);
    expect(extra.ok).toBe(true);
    expect(extra.nothing).toBeNull();
    const text = JSON.stringify(out);
    for (const leak of ["secret-dal", "code=abc", "cook@example.com", "xyz", "tok_123", "next=/x", "%2Fcookbook"]) {
      expect({ leak, found: text.includes(leak) }).toEqual({ leak, found: false });
    }
  });

  it("cleans every context, not only nextjs", () => {
    const out = scrubEvent({
      contexts: {
        response: { url: "https://abc.supabase.co/auth/v1/otp?redirect_to=x" },
        custom: { who: "nani.cooks@example.com", page: "/recipes/reel-nanis-curry?x=1" },
      },
    } as ScrubEvent)!;
    const text = JSON.stringify(out);
    expect(text).not.toContain("redirect_to");
    expect(text).not.toContain("nani.cooks@example.com");
    expect(text).not.toContain("nanis-curry");
  });
});
