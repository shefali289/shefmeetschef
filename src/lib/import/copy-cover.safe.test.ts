// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyCoverToStorage, type CoverUpload } from "./copy-cover";

/*
 * Follow-up contract (website-follow-ups, item 2): the publish-time copy (updateDraft intent
 * "publish" -> copyCoverToStorage) downloads through fetchSafeCover in cover-copy.ts:
 * - only https covers on i.ytimg.com, img.youtube.com, *.cdninstagram.com or *.fbcdn.net are
 *   fetched; anything else is null with no fetch and no upload (the draft publishes with no cover);
 * - redirects are never followed (init.redirect "error" or "manual"; a 3xx is null);
 * - 5 second timeout, 5 MB cap while streaming;
 * - the type comes from magic bytes, not the Content-Type header, and only JPEG and PNG are
 *   accepted (WebP is refused: the story card renderer cannot draw it);
 * - the upload is the exact downloaded bytes, to recipe-images at <slug>.<ext> with the sniffed
 *   content type. The injected upload and the public URL it returns are unchanged.
 */

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const HTML = new TextEncoder().encode("<!doctype html><html></html>");

const PUBLIC = "https://abc.supabase.co/storage/v1/object/public/recipe-images/";
const YT = "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg";
const IG = "https://scontent-syd2-1.cdninstagram.com/v/t51/123_n.jpg?oh=SIGNED&oe=6790";

const respond = (bytes: Uint8Array, init: ResponseInit = {}) =>
  new Response(bytes as BodyInit, { status: 200, ...init, headers: { "content-type": "image/jpeg", ...(init.headers ?? {}) } });

function setup(res: Response | ((url: RequestInfo | URL, init?: RequestInit) => Promise<Response>)) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    typeof res === "function" ? res(input, init) : res,
  );
  const upload = vi.fn(async (file: CoverUpload) => `${PUBLIC}${file.path}`);
  return { fetchMock, upload, f: fetchMock as unknown as typeof fetch };
}

let logs: ReturnType<typeof vi.spyOn>[];
beforeEach(() => {
  logs = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => {
  for (const l of logs) l.mockRestore();
});

describe("copyCoverToStorage safe download", () => {
  it("refuses covers off the allow-list without fetching", async () => {
    for (const url of [
      "https://cdn.example/x.jpg",
      "https://cdninstagram.example/t/abc.jpg",
      "https://evil-cdninstagram.com/a.jpg",
      "https://i.ytimg.com.evil.com/a.jpg",
      "https://169.254.169.254/latest/meta-data",
      "https://localhost/x.jpg",
      "https://other-project.supabase.co/storage/v1/object/public/recipe-images/x.jpg",
      "http://i.ytimg.com/vi/x/hqdefault.jpg",
    ]) {
      const { fetchMock, upload, f } = setup(respond(JPEG));
      await expect(copyCoverToStorage({ url, slug: "masala-chai", fetch: f, upload }), url).resolves.toBeNull();
      expect({ url, fetched: fetchMock.mock.calls.length }).toEqual({ url, fetched: 0 });
      expect(upload).not.toHaveBeenCalled();
    }
    // control: each allowed host is copied
    for (const url of [YT, "https://img.youtube.com/vi/x/0.jpg", IG, "https://scontent.xx.fbcdn.net/v/1.jpg"]) {
      const { fetchMock, upload, f } = setup(respond(JPEG));
      await expect(copyCoverToStorage({ url, slug: "masala-chai", fetch: f, upload }), url).resolves.toBe(
        `${PUBLIC}masala-chai.jpg`,
      );
      expect(String(fetchMock.mock.calls[0][0])).toBe(url);
    }
  });

  it("never follows redirects", async () => {
    const ok = setup(respond(JPEG));
    await copyCoverToStorage({ url: YT, slug: "chai", fetch: ok.f, upload: ok.upload });
    expect(ok.fetchMock).toHaveBeenCalledTimes(1);
    expect(["error", "manual"]).toContain(ok.fetchMock.mock.calls[0][1]?.redirect);

    for (const status of [301, 302, 303, 307, 308]) {
      const r = setup(new Response(null, { status, headers: { location: "https://i.ytimg.com/vi/other/hqdefault.jpg" } }));
      await expect(copyCoverToStorage({ url: YT, slug: "chai", fetch: r.f, upload: r.upload }), String(status)).resolves.toBeNull();
      expect(r.fetchMock).toHaveBeenCalledTimes(1);
      expect(r.upload).not.toHaveBeenCalled();
    }
  });

  it("decides the type by magic bytes, not the Content-Type header", async () => {
    for (const [bytes, header, ext, type] of [
      [PNG, "image/jpeg", "png", "image/png"],
      [JPEG, "image/png", "jpg", "image/jpeg"],
      [JPEG, "application/octet-stream", "jpg", "image/jpeg"],
      [PNG, "text/html", "png", "image/png"],
    ] as const) {
      const { upload, f } = setup(respond(bytes, { headers: { "content-type": header } }));
      await expect(copyCoverToStorage({ url: IG, slug: "masala-chai", fetch: f, upload }), header).resolves.toBe(
        `${PUBLIC}masala-chai.${ext}`,
      );
      const file = upload.mock.calls[0][0];
      expect({ header, path: file.path, contentType: file.contentType, bucket: file.bucket }).toEqual({
        header,
        path: `masala-chai.${ext}`,
        contentType: type,
        bucket: "recipe-images",
      });
      // the exact downloaded bytes are uploaded
      expect(Array.from(new Uint8Array(file.body))).toEqual(Array.from(bytes));
    }

    // an HTML error page sent as image/jpeg is refused
    const html = setup(respond(HTML, { headers: { "content-type": "image/jpeg" } }));
    await expect(copyCoverToStorage({ url: IG, slug: "chai", fetch: html.f, upload: html.upload })).resolves.toBeNull();
    expect(html.upload).not.toHaveBeenCalled();
  });

  it("accepts only JPEG and PNG; WebP is refused because the story card cannot draw it", async () => {
    for (const header of ["image/webp", "image/jpeg"]) {
      const { fetchMock, upload, f } = setup(respond(WEBP, { headers: { "content-type": header } }));
      await expect(copyCoverToStorage({ url: YT, slug: "chai", fetch: f, upload }), header).resolves.toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(upload).not.toHaveBeenCalled();
    }
  });

  it("gives up after 5 seconds", async () => {
    let abortedAfter = -1;
    const { upload, f } = setup((_url, init) => {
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
    await expect(copyCoverToStorage({ url: YT, slug: "chai", fetch: f, upload })).resolves.toBeNull();
    expect(abortedAfter).toBeGreaterThanOrEqual(4500);
    expect(abortedAfter).toBeLessThan(7000);
    expect(upload).not.toHaveBeenCalled();
  }, 20000);

  it("stops reading a body that grows past 5 MB with a lying Content-Length", async () => {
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
    const { upload, f } = setup(new Response(stream, { status: 200, headers: { "content-type": "image/jpeg", "content-length": "1000" } }));
    await expect(copyCoverToStorage({ url: YT, slug: "chai", fetch: f, upload })).resolves.toBeNull();
    expect(upload).not.toHaveBeenCalled();
    expect(sent).toBeLessThanOrEqual(5 * 1024 * 1024 + 2 * chunk.length);
    for (const l of logs) expect(l).not.toHaveBeenCalled();
  });
});
