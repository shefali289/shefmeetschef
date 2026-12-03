// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { InstagramError, InstagramTokenError } from "./instagram";
import { REFRESH_WITHIN_DAYS, needsRefresh, refreshInstagramToken } from "./instagram-token";

/*
 * Task 4 slice E contract (src/lib/import/instagram-token.ts, server-only):
 *   needsRefresh({ expires_at, refreshed_at }, now = new Date()): true when expires_at is within
 *     REFRESH_WITHIN_DAYS (10) days of now AND refreshed_at is more than 24 hours before now
 *     (Instagram refuses to refresh a token less than a day old). Bad dates -> false.
 *   refreshInstagramToken({ accessToken, fetch, now? }) -> { access_token, expires_at }
 *     GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=...
 *     (https only, that host only). expires_at = now + expires_in seconds, as an ISO string.
 *     Graph error code 190 -> InstagramTokenError; any other failure (HTTP error, bad JSON, missing
 *     or over-long access_token, missing expires_in, network error) -> InstagramError.
 *     No thrown message, name or stack ever contains the old or the new token.
 */

const NOW = new Date("2026-12-03T00:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const at = (msFromNow: number) => new Date(NOW.getTime() + msFromNow).toISOString();
const OLD = "IGQWRold-token-abcdefghijklmnopqrstuvwxyz0123456789";
const NEW = "IGQWRnew-token-zyxwvutsrqponmlkjihgfedcba9876543210";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function thrown(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error("expected a throw");
}

function expectNoToken(e: Error, ...tokens: string[]) {
  for (const t of tokens) {
    expect(e.message).not.toContain(t);
    expect(String(e)).not.toContain(t);
    expect(e.stack ?? "").not.toContain(t);
    expect(JSON.stringify(e)).not.toContain(t);
  }
}

describe("needsRefresh", () => {
  it("needsRefresh is true within 10 days of expiry and only when the last refresh was over 24 hours ago", () => {
    expect(REFRESH_WITHIN_DAYS).toBe(10);
    const longAgo = at(-50 * DAY);
    // within 10 days, refreshed long ago
    expect(needsRefresh({ expires_at: at(9.9 * DAY), refreshed_at: longAgo }, NOW)).toBe(true);
    expect(needsRefresh({ expires_at: at(3 * DAY), refreshed_at: longAgo }, NOW)).toBe(true);
    expect(needsRefresh({ expires_at: at(1 * 60 * 60 * 1000), refreshed_at: at(-25 * 60 * 60 * 1000) }, NOW)).toBe(true);
    // further than 10 days away
    expect(needsRefresh({ expires_at: at(10.1 * DAY), refreshed_at: longAgo }, NOW)).toBe(false);
    expect(needsRefresh({ expires_at: at(59 * DAY), refreshed_at: longAgo }, NOW)).toBe(false);
    // refreshed within the last 24 hours: never, however close the expiry
    expect(needsRefresh({ expires_at: at(2 * DAY), refreshed_at: at(-23 * 60 * 60 * 1000) }, NOW)).toBe(false);
    expect(needsRefresh({ expires_at: at(2 * DAY), refreshed_at: at(-1000) }, NOW)).toBe(false);
    // bad dates never trigger a refresh
    expect(needsRefresh({ expires_at: "not a date", refreshed_at: longAgo }, NOW)).toBe(false);
    expect(needsRefresh({ expires_at: at(2 * DAY), refreshed_at: "" }, NOW)).toBe(false);
  });
});

describe("refreshInstagramToken", () => {
  it("refreshInstagramToken calls graph.instagram.com/refresh_access_token over https and returns the token and expires_at", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      json({ access_token: NEW, token_type: "bearer", expires_in: 5184000 }),
    );
    const out = await refreshInstagramToken({ accessToken: OLD, fetch: fetchMock as unknown as typeof fetch, now: NOW });
    expect(out).toEqual({ access_token: NEW, expires_at: new Date(NOW.getTime() + 5184000 * 1000).toISOString() });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [input, init] = fetchMock.mock.calls[0];
    const url = new URL(input instanceof Request ? input.url : String(input));
    expect(url.protocol).toBe("https:");
    expect(url.hostname).toBe("graph.instagram.com");
    expect(url.pathname).toBe("/refresh_access_token");
    expect(url.searchParams.get("grant_type")).toBe("ig_refresh_token");
    expect(url.searchParams.get("access_token")).toBe(OLD);
    expect((init?.method ?? "GET").toUpperCase()).toBe("GET");
  });

  it("refuses a response without a usable token or expiry", async () => {
    const bodies: unknown[] = [
      {},
      { access_token: NEW },
      { expires_in: 5184000 },
      { access_token: "", expires_in: 5184000 },
      { access_token: "x".repeat(1001), expires_in: 5184000 },
      { access_token: NEW, expires_in: "soon" },
      { access_token: NEW, expires_in: -5 },
      { access_token: 42, expires_in: 5184000 },
    ];
    for (const body of bodies) {
      const e = await thrown(
        refreshInstagramToken({ accessToken: OLD, fetch: (async () => json(body)) as unknown as typeof fetch, now: NOW }),
      );
      expect({ body, isInstagramError: e instanceof InstagramError }).toEqual({ body, isInstagramError: true });
      expectNoToken(e, OLD, NEW);
    }
    const notJson = await thrown(
      refreshInstagramToken({ accessToken: OLD, fetch: (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch, now: NOW }),
    );
    expect(notJson).toBeInstanceOf(InstagramError);
  });

  it("code 190 throws InstagramTokenError", async () => {
    const e = await thrown(
      refreshInstagramToken({
        accessToken: OLD,
        fetch: (async () =>
          json({ error: { message: "Error validating access token: Session has expired", type: "OAuthException", code: 190 } }, 400)) as unknown as typeof fetch,
        now: NOW,
      }),
    );
    expect(e).toBeInstanceOf(InstagramTokenError);

    // any other Graph error is an InstagramError, but not a token error
    const other = await thrown(
      refreshInstagramToken({
        accessToken: OLD,
        fetch: (async () => json({ error: { message: "Rate limited", code: 4 } }, 400)) as unknown as typeof fetch,
        now: NOW,
      }),
    );
    expect(other).toBeInstanceOf(InstagramError);
    expect(other).not.toBeInstanceOf(InstagramTokenError);
  });

  it("the token never appears in a thrown message", async () => {
    const cases: (() => Promise<Response>)[] = [
      // Graph echoes the token back
      async () => json({ error: { message: `Invalid OAuth access token - Cannot parse access token ${OLD}`, code: 190 } }, 400),
      async () => json({ error: { message: `Bad request for access_token=${OLD}`, code: 100 } }, 400),
      async () => new Response(`upstream failed for ${OLD}`, { status: 502 }),
      // fetch itself fails with the url in the message
      async () => {
        throw new TypeError(`fetch failed: https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${OLD}`);
      },
      // a new token arrives but the expiry is unusable
      async () => json({ access_token: NEW, expires_in: null }),
    ];
    for (const make of cases) {
      const e = await thrown(refreshInstagramToken({ accessToken: OLD, fetch: make as unknown as typeof fetch, now: NOW }));
      expect(e).toBeInstanceOf(InstagramError);
      expectNoToken(e, OLD, NEW);
      const cause = (e as Error & { cause?: unknown }).cause;
      if (cause !== undefined) expect(String((cause as Error)?.message ?? cause)).not.toContain(OLD);
    }
  });
});
