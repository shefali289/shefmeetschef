import { describe, expect, it } from "vitest";
import { scrubBreadcrumb, scrubEvent, type ScrubBreadcrumb, type ScrubEvent } from "./scrub";

/*
 * Task 4 slice D contract (src/lib/monitoring/scrub.ts, client-safe):
 *   scrubEvent(event) is Sentry's beforeSend. It removes event.user, request cookies, request body
 *   (data), query_string, and every request header except user-agent. It strips query strings and
 *   fragments from URLs, redacts email addresses and access_token= / token= / apikey= values in
 *   messages and exception values, and masks private outside recipe slugs
 *   (/recipes/reel-<slug> -> /recipes/reel-[private]) in URLs and transaction names.
 *   scrubBreadcrumb(breadcrumb) is beforeBreadcrumb. It drops console and ui.* breadcrumbs, strips
 *   query strings from fetch, xhr and navigation URLs, and applies the same redaction.
 */

const SECRET_EMAIL = "nani.cooks@example.com";
const IG_TOKEN = "IGQWRPa1ZAsecretTOKEN123";

const json = (v: unknown) => JSON.stringify(v);

describe("scrubEvent", () => {
  it("scrubEvent removes user, cookies, request body, query strings and every header except user-agent", () => {
    const event: ScrubEvent = {
      message: "Something broke",
      user: { id: "b0000000-0000-4000-8000-000000000002", email: SECRET_EMAIL, ip_address: "203.0.113.9" },
      request: {
        url: "https://shefmeetschef.netlify.app/recipes?q=paneer&next=%2Fcookbook#access_token=abc",
        method: "POST",
        cookies: { "sb-abc-auth-token": "base64-session" },
        data: { email: SECRET_EMAIL, changes: "My secret family recipe" },
        query_string: "q=paneer&email=nani.cooks%40example.com",
        headers: {
          "User-Agent": "Mozilla/5.0 test",
          Cookie: "sb-abc-auth-token=base64-session",
          Authorization: "Bearer eyJhbGciOi",
          Referer: "https://shefmeetschef.netlify.app/sign-in?next=/cookbook",
          "x-nf-client-connection-ip": "203.0.113.9",
          "x-forwarded-for": "203.0.113.9",
        },
      },
    };
    const out = scrubEvent(structuredClone(event));
    expect(out).not.toBeNull();
    expect(out!.user).toBeUndefined();
    expect(out!.request?.cookies).toBeUndefined();
    expect(out!.request?.data).toBeUndefined();
    expect(out!.request?.query_string).toBeUndefined();
    expect(out!.request?.url).toBe("https://shefmeetschef.netlify.app/recipes");
    const headers = Object.fromEntries(
      Object.entries(out!.request?.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
    );
    expect(headers).toEqual({ "user-agent": "Mozilla/5.0 test" });
    // nothing personal is left anywhere in the event
    const text = json(out);
    for (const leak of [SECRET_EMAIL, "203.0.113.9", "base64-session", "eyJhbGciOi", "My secret family recipe", "paneer"]) {
      expect({ leak, found: text.includes(leak) }).toEqual({ leak, found: false });
    }
    // the useful part stays
    expect(out!.message).toBe("Something broke");
  });

  it("redacts email addresses and access_token=, token= and apikey= values in messages and exception values", () => {
    const event: ScrubEvent = {
      message: `Could not send the link to ${SECRET_EMAIL}`,
      logentry: { message: `Sign-in failed for ${SECRET_EMAIL.toUpperCase()}` },
      exception: {
        values: [
          {
            type: "Error",
            value: `fetch failed: https://graph.instagram.com/me/media?fields=id&access_token=${IG_TOKEN}&limit=50`,
          },
          { type: "TypeError", value: "bad response token=tok_abc123def; next" },
          { type: "Error", value: "upstream said APIKEY=AIzaSyFAKEKEY0001 and ApiKey=AIzaSyFAKEKEY0002" },
          { type: "Error", value: "Access_Token=IGQshouty&x=1" },
        ],
      },
    };
    const out = scrubEvent(structuredClone(event))!;
    const text = json(out);
    for (const leak of [SECRET_EMAIL, SECRET_EMAIL.toUpperCase(), IG_TOKEN, "tok_abc123def", "AIzaSyFAKEKEY0001", "AIzaSyFAKEKEY0002", "IGQshouty"]) {
      expect({ leak, found: text.includes(leak) }).toEqual({ leak, found: false });
    }
    // the shape and the non-secret text survive, so the error is still readable
    expect(out.exception?.values?.map((v) => v.type)).toEqual(["Error", "TypeError", "Error", "Error"]);
    expect(out.message).toMatch(/^Could not send the link to /);
    expect(out.exception?.values?.[0].value).toMatch(/^fetch failed: /);
    expect(out.exception?.values?.[0].value).toMatch(/access_token=/i);
  });

  it("leaves an event with nothing personal as it was", () => {
    const event: ScrubEvent = {
      message: "Recipe list failed to load",
      exception: { values: [{ type: "Error", value: "timeout after 3000 ms" }] },
      transaction: "/recipes/[slug]",
      request: { url: "https://shefmeetschef.netlify.app/recipes/masala-chai", headers: { "user-agent": "UA" } },
    };
    expect(scrubEvent(structuredClone(event))).toEqual(event);
    expect(scrubEvent({})).toEqual({});
  });
});

describe("scrubBreadcrumb", () => {
  it("scrubBreadcrumb drops console and ui breadcrumbs", () => {
    expect(scrubBreadcrumb({ category: "console", level: "log", message: `user ${SECRET_EMAIL}` })).toBeNull();
    expect(scrubBreadcrumb({ category: "ui.click", message: "button.save" })).toBeNull();
    expect(scrubBreadcrumb({ category: "ui.input", message: "textarea[name=changes]" })).toBeNull();
    expect(scrubBreadcrumb({ category: "ui.keypress" })).toBeNull();
    // other breadcrumbs are kept
    expect(scrubBreadcrumb({ category: "navigation", data: { from: "/", to: "/recipes" } })).toEqual({
      category: "navigation",
      data: { from: "/", to: "/recipes" },
    });
  });

  it("strips query strings from fetch, xhr and navigation URLs", () => {
    const fetchCrumb: ScrubBreadcrumb = {
      category: "fetch",
      type: "http",
      data: { method: "GET", status_code: 200, url: `https://graph.instagram.com/me/media?access_token=${IG_TOKEN}&fields=id` },
    };
    expect(scrubBreadcrumb(structuredClone(fetchCrumb))!.data).toEqual({
      method: "GET",
      status_code: 200,
      url: "https://graph.instagram.com/me/media",
    });

    const xhr: ScrubBreadcrumb = {
      category: "xhr",
      type: "http",
      data: { method: "POST", url: "https://abc.supabase.co/auth/v1/otp?redirect_to=https%3A%2F%2Fx%2Fauth%2Fcallback%3Fnext%3D%2Fcookbook" },
    };
    expect(scrubBreadcrumb(structuredClone(xhr))!.data!.url).toBe("https://abc.supabase.co/auth/v1/otp");

    const nav: ScrubBreadcrumb = {
      category: "navigation",
      data: { from: "/sign-in?next=%2Fcookbook", to: "/auth/callback?code=secret-code#access_token=abc&refresh_token=def" },
    };
    expect(scrubBreadcrumb(structuredClone(nav))!.data).toEqual({ from: "/sign-in", to: "/auth/callback" });

    // a breadcrumb message carrying an email is redacted too
    const msg = scrubBreadcrumb({ category: "auth", message: `signed in ${SECRET_EMAIL}` });
    expect(json(msg)).not.toContain(SECRET_EMAIL);
  });

  it("replaces /recipes/reel-<slug> with /recipes/reel-[private] in URLs and transaction names", () => {
    const event: ScrubEvent = {
      transaction: "/recipes/reel-nanis-secret-butter-chicken",
      request: { url: "https://shefmeetschef.netlify.app/recipes/reel-nanis-secret-butter-chicken" },
      tags: { transaction: "/recipes/reel-nanis-secret-butter-chicken/remix" },
    };
    const out = scrubEvent(structuredClone(event))!;
    expect(out.transaction).toBe("/recipes/reel-[private]");
    expect(out.request?.url).toBe("https://shefmeetschef.netlify.app/recipes/reel-[private]");
    expect(json(out)).not.toContain("nanis-secret");

    const nav = scrubBreadcrumb({
      category: "navigation",
      data: { from: "/recipes/reel-abc-xyz?x=1", to: "/recipes/reel-abc-xyz/remix" },
    })!;
    expect(nav.data).toEqual({ from: "/recipes/reel-[private]", to: "/recipes/reel-[private]/remix" });

    const f = scrubBreadcrumb({ category: "fetch", data: { url: "https://shefmeetschef.netlify.app/recipes/reel-my-curry?_rsc=1" } })!;
    expect(f.data!.url).toBe("https://shefmeetschef.netlify.app/recipes/reel-[private]");

    // Shef's public recipes and route names are left alone
    const shef = scrubEvent({ transaction: "/recipes/[slug]", request: { url: "https://shefmeetschef.netlify.app/recipes/masala-chai" } })!;
    expect(shef.transaction).toBe("/recipes/[slug]");
    expect(shef.request?.url).toBe("https://shefmeetschef.netlify.app/recipes/masala-chai");
  });

  it("scrubEvent also cleans breadcrumbs already on the event", () => {
    const out = scrubEvent({
      breadcrumbs: [
        { category: "console", message: SECRET_EMAIL },
        { category: "fetch", data: { url: `https://graph.instagram.com/x?access_token=${IG_TOKEN}` } },
      ],
    })!;
    expect(json(out)).not.toContain(SECRET_EMAIL);
    expect(json(out)).not.toContain(IG_TOKEN);
    expect(out.breadcrumbs?.map((b) => b.category)).toEqual(["fetch"]);
  });
});
