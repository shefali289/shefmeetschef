import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { InstagramError, InstagramTokenError, fetchInstagramMedia, isSystemUserToken } from "./instagram";

const SUAT = "EAAtest-system-user-token-xyz";
const IG_USER = "17841480748544701";

const reel = {
  id: "1790001",
  caption: "Paneer tikka\n200 g paneer",
  permalink: "https://www.instagram.com/reel/ABC123/",
  media_type: "VIDEO",
  thumbnail_url: "https://cdninstagram.example/t/abc.jpg",
  timestamp: "2026-10-01T10:00:00+0000",
};
const image = { ...reel, id: "1790002", media_type: "IMAGE", permalink: "https://www.instagram.com/p/DEF/" };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const urlOf = (input: RequestInfo | URL) =>
  new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
function pagedFetch(pages: unknown[]) {
  let i = 0;
  return vi.fn(async (_input: RequestInfo | URL) => json(pages[i++] ?? { data: [] }));
}

describe("isSystemUserToken", () => {
  it("is true for EAA tokens and false for Instagram Login tokens", () => {
    expect(isSystemUserToken(SUAT)).toBe(true);
    expect(isSystemUserToken("IGAAabc")).toBe(false);
    expect(isSystemUserToken("IGQWRabc")).toBe(false);
    expect(isSystemUserToken("")).toBe(false);
  });
});

describe("fetchInstagramMedia with a system-user token", () => {
  it("requests /<igUserId>/media on graph.facebook.com with the same fields", async () => {
    const fetchMock = pagedFetch([{ data: [reel] }]);
    const posts = await fetchInstagramMedia({
      accessToken: SUAT,
      igUserId: IG_USER,
      fetch: fetchMock as unknown as typeof fetch,
    });
    const u = urlOf(fetchMock.mock.calls[0][0]);
    expect(u.protocol).toBe("https:");
    expect(u.hostname).toBe("graph.facebook.com");
    expect(u.pathname).toMatch(new RegExp(`^/v\\d+\\.\\d+/${IG_USER}/media$`));
    expect(u.searchParams.get("access_token")).toBe(SUAT);
    const fields = (u.searchParams.get("fields") ?? "").split(",");
    for (const f of ["id", "caption", "permalink", "media_type", "thumbnail_url", "media_url", "timestamp"]) {
      expect(fields).toContain(f);
    }
    expect(posts.map((p) => p.instagram_id)).toEqual(["1790001"]);
  });

  it("follows paging.next only on graph.facebook.com", async () => {
    const next = `https://graph.facebook.com/v23.0/${IG_USER}/media?access_token=${SUAT}&after=C2`;
    const fetchMock = pagedFetch([{ data: [reel], paging: { next } }, { data: [image] }]);
    const posts = await fetchInstagramMedia({ accessToken: SUAT, igUserId: IG_USER, fetch: fetchMock as unknown as typeof fetch });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(posts).toHaveLength(2);

    for (const bad of [
      "https://graph.instagram.com.evil.example/x",
      `https://graph.instagram.com/v23.0/${IG_USER}/media?after=C2`,
      `http://graph.facebook.com/v23.0/${IG_USER}/media?after=C2`,
    ]) {
      const evil = pagedFetch([{ data: [reel], paging: { next: bad } }, { data: [image] }]);
      await fetchInstagramMedia({ accessToken: SUAT, igUserId: IG_USER, fetch: evil as unknown as typeof fetch });
      expect(evil).toHaveBeenCalledTimes(1);
    }
  });

  it("throws an InstagramError naming INSTAGRAM_USER_ID when the id is missing or not numeric", async () => {
    for (const igUserId of [undefined, "", "me", "123/../me", "1784?x=1"]) {
      const fetchMock = pagedFetch([{ data: [reel] }]);
      const err = await fetchInstagramMedia({ accessToken: SUAT, igUserId, fetch: fetchMock as unknown as typeof fetch }).catch(
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(InstagramError);
      expect((err as Error).message).toContain("INSTAGRAM_USER_ID");
      expect((err as Error).message).not.toContain(SUAT);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it("maps Graph error 190 to InstagramTokenError", async () => {
    const fetchMock = vi.fn(async () => json({ error: { message: "bad", code: 190 } }, 400));
    await expect(
      fetchInstagramMedia({ accessToken: SUAT, igUserId: IG_USER, fetch: fetchMock as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(InstagramTokenError);
  });

  it("ignores igUserId for Instagram Login tokens", async () => {
    const fetchMock = pagedFetch([{ data: [reel] }]);
    await fetchInstagramMedia({ accessToken: "IGAAtoken", igUserId: IG_USER, fetch: fetchMock as unknown as typeof fetch });
    const u = urlOf(fetchMock.mock.calls[0][0]);
    expect(u.hostname).toBe("graph.instagram.com");
    expect(u.pathname).toMatch(/\/me\/media$/);
  });
});
