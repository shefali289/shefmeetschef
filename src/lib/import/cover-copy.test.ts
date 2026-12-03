// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COVER_FETCH_MAX_BYTES, COVER_FETCH_TIMEOUT_MS, fetchSafeCover, isAllowedCoverUrl } from "./cover-copy";

/*
 * Follow-up contract (website-follow-ups, item 2): src/lib/import/cover-copy.ts, the safe download
 * that copy-cover.ts (publish-time copy into recipe-images) uses.
 *   isAllowedCoverUrl(url): true only for https URLs whose hostname is i.ytimg.com,
 *     img.youtube.com, or a subdomain of cdninstagram.com or fbcdn.net, on the default port.
 *     CHANGED IN FOLLOW-UPS REVIEW: any subdomain of ytimg.com (YouTube serves thumbnails from
 *     i9.ytimg.com and others) is allowed too; bare ytimg.com and look-alikes are still refused.
 *     Look-alikes (evil-cdninstagram.com, cdninstagram.com.evil.net, i.ytimg.com.evil.com), the
 *     bare apex domains, http, data:, javascript: and junk are refused.
 *   fetchSafeCover(url, { fetch }) -> Promise<{ bytes, contentType, ext } | null>
 *   - A URL that is not allowed is never fetched.
 *   - fetch(url, { signal: AbortSignal.timeout(5000), redirect: "error" | "manual" }); any status
 *     but 200 is null (so a 3xx or an opaque redirect is null).
 *   - Content-Length over 5 MB is refused, and so is a body that grows past 5 MB while streaming
 *     (reading stops soon after the limit). Exactly 5 MB is fine.
 *   - The type comes from magic bytes only: JPEG (FF D8 FF) -> image/jpeg, jpg; PNG
 *     (89 50 4E 47 0D 0A 1A 0A) -> image/png, png. WebP is refused (the story card renderer cannot
 *     draw it), and so are GIF, SVG, HTML, empty and truncated bodies. The header never decides.
 *   - Never throws and never logs (Instagram thumbnail URLs carry signed query parameters).
 */

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const GIF = new TextEncoder().encode("GIF89a\x01\x00\x01\x00\x00\x00\x00");
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const HTML = new TextEncoder().encode("<!doctype html><html></html>");

const IG_URL = "https://scontent-syd2-1.cdninstagram.com/v/t51.29350-15/123_n.jpg?stp=dst-jpg&oh=SIGNED_SECRET&oe=6790";
const YT_URL = "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg";

function respond(bytes: Uint8Array, init: ResponseInit = {}) {
  return new Response(bytes as BodyInit, {
    status: 200,
    ...init,
    headers: { "content-type": "image/jpeg", ...(init.headers ?? {}) },
  });
}

function fetchReturning(res: Response | (() => Promise<Response>)) {
  return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => (typeof res === "function" ? res() : res));
}

const asFetch = (f: unknown) => f as typeof fetch;

let logs: ReturnType<typeof vi.spyOn>[];
beforeEach(() => {
  logs = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => {
  for (const l of logs) l.mockRestore();
});

describe("isAllowedCoverUrl", () => {
  it("accepts only https URLs on i.ytimg.com, img.youtube.com, *.cdninstagram.com and *.fbcdn.net", () => {
    for (const url of [
      YT_URL,
      "https://img.youtube.com/vi/dQw4w9WgXcQ/0.jpg",
      IG_URL,
      "https://instagram.fakl1-1.fna.fbcdn.net/v/t51/123.jpg?oh=x",
      "https://scontent.cdninstagram.com/a.jpg",
      "https://I.YTIMG.COM/vi/x/hqdefault.jpg",
    ]) {
      expect({ url, ok: isAllowedCoverUrl(url) }).toEqual({ url, ok: true });
    }
    for (const url of [
      "http://i.ytimg.com/vi/x/hqdefault.jpg",
      "http://scontent.cdninstagram.com/a.jpg",
      "https://evil-cdninstagram.com/a.jpg",
      "https://cdninstagram.com.evil.net/a.jpg",
      "https://i.ytimg.com.evil.com/a.jpg",
      "https://evilfbcdn.net/a.jpg",
      "https://cdninstagram.com/a.jpg",
      "https://fbcdn.net/a.jpg",
      "https://ytimg.com/a.jpg",
      "https://youtube.com/a.jpg",
      "https://www.instagram.com/p/abc/",
      "https://abc.supabase.co/storage/v1/object/public/recipe-images/x.jpg",
      "https://169.254.169.254/latest/meta-data",
      "https://i.ytimg.com:8443/vi/x/hqdefault.jpg",
      "ftp://i.ytimg.com/a.jpg",
      "data:image/png;base64,AAAA",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "//i.ytimg.com/a.jpg",
      "not a url",
      "",
    ]) {
      expect({ url, ok: isAllowedCoverUrl(url) }).toEqual({ url, ok: false });
    }
  });
});

describe("fetchSafeCover", () => {
  it("never fetches a URL outside the allow-list", async () => {
    for (const url of [
      "http://i.ytimg.com/vi/x/hqdefault.jpg",
      "https://evil-cdninstagram.com/a.jpg",
      "https://169.254.169.254/latest/meta-data",
      "https://cdn.example/x.jpg",
      "javascript:alert(1)",
      "",
    ]) {
      const f = fetchReturning(respond(JPEG));
      await expect(fetchSafeCover(url, { fetch: asFetch(f) }), url).resolves.toBeNull();
      expect(f).not.toHaveBeenCalled();
    }
    // control: an allowed URL is fetched
    const f = fetchReturning(respond(JPEG));
    await expect(fetchSafeCover(IG_URL, { fetch: asFetch(f) })).resolves.not.toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0][0])).toBe(IG_URL);
  });

  it("accepts JPEG and PNG by magic bytes; the header does not decide; WebP and anything else is null", async () => {
    const get = (bytes: Uint8Array, contentType: string) =>
      fetchSafeCover(YT_URL, { fetch: asFetch(fetchReturning(respond(bytes, { headers: { "content-type": contentType } }))) });

    for (const [bytes, header, ext, type] of [
      [JPEG, "image/jpeg", "jpg", "image/jpeg"],
      [PNG, "image/png", "png", "image/png"],
      // the bytes decide, not the header
      [PNG, "image/jpeg", "png", "image/png"],
      [JPEG, "application/octet-stream", "jpg", "image/jpeg"],
      [JPEG, "text/html", "jpg", "image/jpeg"],
    ] as const) {
      const got = await get(bytes, header);
      expect({ header, ext: got?.ext, type: got?.contentType }).toEqual({ header, ext, type });
      expect(Array.from(got!.bytes)).toEqual(Array.from(bytes));
    }

    for (const [bytes, header] of [
      [WEBP, "image/webp"],
      [WEBP, "image/jpeg"],
      [GIF, "image/gif"],
      [SVG, "image/png"],
      [HTML, "image/jpeg"],
      [new Uint8Array([0xff, 0xd8]), "image/jpeg"],
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47]), "image/png"],
      [new Uint8Array(), "image/png"],
    ] as const) {
      await expect(get(bytes, header), `${header} ${bytes.length}`).resolves.toBeNull();
    }
  });

  it("fetches with a 5 second timeout and never follows redirects", async () => {
    expect(COVER_FETCH_TIMEOUT_MS).toBe(5000);

    let abortedAfter = -1;
    const hang = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      const started = Date.now();
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        expect(signal).toBeInstanceOf(AbortSignal);
        signal!.addEventListener("abort", () => {
          abortedAfter = Date.now() - started;
          reject(signal!.reason ?? new DOMException("aborted", "AbortError"));
        });
      });
    });
    await expect(fetchSafeCover(YT_URL, { fetch: asFetch(hang) })).resolves.toBeNull();
    expect(hang).toHaveBeenCalledTimes(1);
    expect(abortedAfter).toBeGreaterThanOrEqual(4500);
    expect(abortedAfter).toBeLessThan(7000);

    const init = hang.mock.calls[0][1] as RequestInit;
    expect(["error", "manual"]).toContain(init.redirect);

    // A redirect response (as with redirect: "manual") is a failure, wherever it points.
    for (const status of [301, 302, 307, 308]) {
      const f = fetchReturning(new Response(null, { status, headers: { location: "http://169.254.169.254/" } }));
      await expect(fetchSafeCover(YT_URL, { fetch: asFetch(f) }), String(status)).resolves.toBeNull();
      expect(f).toHaveBeenCalledTimes(1);
    }
    // An opaque redirect (redirect: "manual" in browsers and undici) is a failure too.
    const opaque = { status: 0, ok: false, type: "opaqueredirect", headers: new Headers(), body: null } as unknown as Response;
    await expect(fetchSafeCover(YT_URL, { fetch: asFetch(fetchReturning(opaque)) })).resolves.toBeNull();
  }, 20000);

  it("refuses bodies over 5 MB, by Content-Length or while streaming", async () => {
    expect(COVER_FETCH_MAX_BYTES).toBe(5 * 1024 * 1024);

    await expect(
      fetchSafeCover(YT_URL, {
        fetch: asFetch(fetchReturning(respond(JPEG, { headers: { "content-length": String(COVER_FETCH_MAX_BYTES + 1) } }))),
      }),
    ).resolves.toBeNull();

    const chunk = new Uint8Array(1024 * 1024);
    chunk.set(JPEG);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 50 * 1024 * 1024) return controller.close();
        sent += chunk.length;
        controller.enqueue(chunk.slice());
      },
    });
    await expect(
      fetchSafeCover(YT_URL, {
        fetch: asFetch(
          fetchReturning(new Response(stream, { status: 200, headers: { "content-type": "image/jpeg", "content-length": "1000" } })),
        ),
      }),
    ).resolves.toBeNull();
    expect(sent).toBeLessThanOrEqual(COVER_FETCH_MAX_BYTES + 2 * chunk.length);

    // exactly 5 MB is fine
    const exact = new Uint8Array(COVER_FETCH_MAX_BYTES);
    exact.set(JPEG);
    const got = await fetchSafeCover(YT_URL, { fetch: asFetch(fetchReturning(respond(exact))) });
    expect(got?.bytes.byteLength).toBe(COVER_FETCH_MAX_BYTES);
  });

  it("returns null and never throws or logs on non-200 or network failures", async () => {
    const cases: [string, () => Promise<unknown>][] = [
      ["404", () => fetchSafeCover(IG_URL, { fetch: asFetch(fetchReturning(respond(JPEG, { status: 404 }))) })],
      ["500", () => fetchSafeCover(IG_URL, { fetch: asFetch(fetchReturning(respond(JPEG, { status: 500 }))) })],
      ["204", () => fetchSafeCover(IG_URL, { fetch: asFetch(fetchReturning(new Response(null, { status: 204 }))) })],
      [
        "network",
        () => fetchSafeCover(IG_URL, { fetch: asFetch(fetchReturning(() => Promise.reject(new TypeError(`fetch failed ${IG_URL}`)))) }),
      ],
      [
        "fetch throws synchronously",
        () =>
          fetchSafeCover(IG_URL, {
            fetch: asFetch(() => {
              throw new Error("boom");
            }),
          }),
      ],
    ];
    for (const [name, run] of cases) {
      await expect(run(), name).resolves.toBeNull();
    }
    // control: the same cover downloads fine when nothing fails
    await expect(fetchSafeCover(IG_URL, { fetch: asFetch(fetchReturning(respond(JPEG))) })).resolves.toMatchObject({
      contentType: "image/jpeg",
      ext: "jpg",
    });
    for (const l of logs) expect(l).not.toHaveBeenCalled();
  });
});

// CHANGED IN FOLLOW-UPS REVIEW
describe("isAllowedCoverUrl: ytimg.com subdomains", () => {
  it("accepts any https host ending in .ytimg.com, and still refuses bare ytimg.com and look-alikes", () => {
    for (const url of [
      "https://i9.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      "https://i1.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg",
      "https://s.ytimg.com/yts/img/x.png",
      "https://I9.YTIMG.COM/vi/x/hqdefault.jpg",
      // unchanged
      "https://i.ytimg.com/vi/x/hqdefault.jpg",
      "https://img.youtube.com/vi/x/0.jpg",
    ]) {
      expect({ url, ok: isAllowedCoverUrl(url) }).toEqual({ url, ok: true });
    }
    for (const url of [
      "https://ytimg.com/vi/x/hqdefault.jpg",
      "https://evilytimg.com/a.jpg",
      "https://i9-ytimg.com/a.jpg",
      "https://i9.ytimg.com.evil.net/a.jpg",
      "https://ytimg.com.evil.net/a.jpg",
      "https://i9.ytimg.co/a.jpg",
      "https://i9.ytimg.com.:443/a.jpg",
      "https://i9.ytimg.com:8443/a.jpg",
      "http://i9.ytimg.com/vi/x/hqdefault.jpg",
      "https://user:pass@i9.ytimg.com/a.jpg",
      "https://youtube.com/a.jpg",
      "https://www.youtube.com/a.jpg",
    ]) {
      expect({ url, ok: isAllowedCoverUrl(url) }).toEqual({ url, ok: false });
    }
  });

  it("fetchSafeCover downloads a JPEG from i9.ytimg.com", async () => {
    const url = "https://i9.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg";
    const f = fetchReturning(respond(JPEG));
    await expect(fetchSafeCover(url, { fetch: asFetch(f) })).resolves.toMatchObject({ contentType: "image/jpeg", ext: "jpg" });
    expect(String(f.mock.calls[0][0])).toBe(url);
  });
});
