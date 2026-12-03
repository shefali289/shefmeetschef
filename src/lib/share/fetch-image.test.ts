// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { STORY_IMAGE_MAX_BYTES, STORY_IMAGE_TIMEOUT_MS, fetchStoryImage } from "./fetch-image";

/*
 * Contract (task 4 slice B): src/lib/share/fetch-image.ts
 *   fetchStoryImage(url, { fetch? }) -> Promise<{ type: "image/jpeg" | "image/png"; dataUrl } | null>
 * - Calls fetch(url, init) with an AbortSignal that fires after 5 seconds (STORY_IMAGE_TIMEOUT_MS),
 *   and does not follow redirects (init.redirect "error" or "manual"; a 3xx is null).
 * - Refuses (null) a Content-Length over 5 MB, and a body that turns out bigger than 5 MB while
 *   streaming, whatever the header said.
 * - The type is decided by magic bytes only: JPEG (FF D8 FF) and PNG (89 50 4E 47 0D 0A 1A 0A).
 *   WebP, GIF, SVG, HTML and anything else -> null, so the card is drawn without a photo.
 * - Non-2xx, a network error or a timeout -> null. Never throws.
 */

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const GIF = new TextEncoder().encode("GIF89a\x01\x00\x01\x00\x00\x00\x00");
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const HTML = new TextEncoder().encode("<!doctype html><html></html>");

const URL_OK = "https://abc.supabase.co/storage/v1/object/public/recipe-images/c.jpg";

const respond = (bytes: Uint8Array, init: ResponseInit = {}) =>
  new Response(bytes as BodyInit, { status: 200, ...init, headers: { "content-type": "image/jpeg", ...(init.headers ?? {}) } });

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

describe("fetchStoryImage", () => {
  it("fetches with a 5 second timeout and refuses bodies over 5 MB", async () => {
    expect(STORY_IMAGE_TIMEOUT_MS).toBe(5000);
    expect(STORY_IMAGE_MAX_BYTES).toBe(5 * 1024 * 1024);

    // A server that never answers: the request is aborted after about 5 seconds and gives null.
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
    await expect(fetchStoryImage(URL_OK, { fetch: hang as unknown as typeof fetch })).resolves.toBeNull();
    expect(hang).toHaveBeenCalledTimes(1);
    expect(hang.mock.calls[0][0].toString()).toBe(URL_OK);
    expect(abortedAfter).toBeGreaterThanOrEqual(4500);
    expect(abortedAfter).toBeLessThan(7000);

    // Redirects are never followed (a redirect could point anywhere).
    const init = hang.mock.calls[0][1] as RequestInit;
    expect(["error", "manual"]).toContain(init.redirect);

    // Content-Length over the limit: refused without trusting the body.
    const big = vi.fn(async () =>
      respond(JPEG, { headers: { "content-length": String(STORY_IMAGE_MAX_BYTES + 1) } }),
    );
    await expect(fetchStoryImage(URL_OK, { fetch: big as unknown as typeof fetch })).resolves.toBeNull();

    // A body that is bigger than the limit with no (or a lying) Content-Length: refused while reading.
    const chunk = new Uint8Array(1024 * 1024);
    chunk.set(JPEG);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        // up to 50 MB: reading it all would be a failure below
        if (sent >= 50 * 1024 * 1024) return controller.close();
        sent += chunk.length;
        controller.enqueue(chunk.slice());
      },
    });
    const lying = vi.fn(async () =>
      new Response(stream, { status: 200, headers: { "content-type": "image/jpeg", "content-length": "1000" } }),
    );
    await expect(fetchStoryImage(URL_OK, { fetch: lying as unknown as typeof fetch })).resolves.toBeNull();
    // it stopped reading soon after the limit rather than downloading everything
    expect(sent).toBeLessThanOrEqual(STORY_IMAGE_MAX_BYTES + 2 * chunk.length);

    // Under the limit is fine.
    const small = vi.fn(async () => respond(JPEG));
    await expect(fetchStoryImage(URL_OK, { fetch: small as unknown as typeof fetch })).resolves.toEqual({
      type: "image/jpeg",
      dataUrl: `data:image/jpeg;base64,${b64(JPEG)}`,
    });
  }, 20000);

  it("accepts JPEG and PNG by magic bytes; WebP and anything else returns null so the card is drawn without a photo", async () => {
    const get = (bytes: Uint8Array, contentType: string, status = 200) =>
      fetchStoryImage(URL_OK, {
        fetch: (async () => new Response(bytes as BodyInit, { status, headers: { "content-type": contentType } })) as typeof fetch,
      });

    await expect(get(JPEG, "image/jpeg")).resolves.toEqual({ type: "image/jpeg", dataUrl: `data:image/jpeg;base64,${b64(JPEG)}` });
    await expect(get(PNG, "image/png")).resolves.toEqual({ type: "image/png", dataUrl: `data:image/png;base64,${b64(PNG)}` });
    // the bytes decide, not the header
    await expect(get(PNG, "image/jpeg")).resolves.toMatchObject({ type: "image/png" });
    await expect(get(JPEG, "application/octet-stream")).resolves.toMatchObject({ type: "image/jpeg" });

    // WebP (allowed for remix originals, but next/og cannot draw it), and everything else
    await expect(get(WEBP, "image/webp")).resolves.toBeNull();
    await expect(get(WEBP, "image/jpeg")).resolves.toBeNull();
    await expect(get(GIF, "image/gif")).resolves.toBeNull();
    await expect(get(SVG, "image/png")).resolves.toBeNull();
    await expect(get(HTML, "image/jpeg")).resolves.toBeNull();
    await expect(get(new Uint8Array([0xff, 0xd8]), "image/jpeg")).resolves.toBeNull();
    await expect(get(new Uint8Array(), "image/png")).resolves.toBeNull();

    // failures never throw
    await expect(get(JPEG, "image/jpeg", 404)).resolves.toBeNull();
    await expect(get(JPEG, "image/jpeg", 500)).resolves.toBeNull();
    await expect(
      fetchStoryImage(URL_OK, { fetch: (async () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } })) as typeof fetch }),
    ).resolves.toBeNull();
    await expect(
      fetchStoryImage(URL_OK, {
        fetch: (async () => {
          throw new TypeError("fetch failed");
        }) as typeof fetch,
      }),
    ).resolves.toBeNull();
  });
});
