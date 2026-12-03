import { describe, expect, it, vi } from "vitest";
import { copyCoverToStorage, type CoverUpload } from "./copy-cover";

const PUBLIC = "https://abc.supabase.co/storage/v1/object/public/recipe-images/";

/*
 * CHANGED IN FOLLOW-UPS: copyCoverToStorage downloads through fetchSafeCover (cover-copy.ts), so
 * only allow-listed hosts are fetched and the type comes from magic bytes (JPEG or PNG only). The
 * tests below use an allowed host and real magic bytes; see copy-cover.safe.test.ts for the rest.
 */
const COVER = "https://scontent.cdninstagram.com/t/abc.jpg?sig=1";
const JPEG_MAGIC = [0xff, 0xd8, 0xff, 0xe0];
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** `bytes` long, starting with the magic bytes for `type` (zeros for anything else). */
function body(type: string, bytes: number): Uint8Array {
  const out = new Uint8Array(bytes);
  if (type.startsWith("image/jpeg")) out.set(JPEG_MAGIC);
  if (type.startsWith("image/png")) out.set(PNG_MAGIC);
  return out;
}

function imageResponse(type: string, bytes = 1024, headers: Record<string, string> = {}) {
  return new Response(body(type, bytes) as BodyInit, {
    status: 200,
    headers: { "content-type": type, "content-length": String(bytes), ...headers },
  });
}

function setup(res: Response | (() => Promise<Response>)) {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    typeof res === "function" ? res() : res,
  );
  const upload = vi.fn(async (file: CoverUpload) => `${PUBLIC}${file.path}`);
  return { fetchMock, upload, f: fetchMock as unknown as typeof fetch };
}

describe("copyCoverToStorage", () => {
  it("only fetches https URLs", async () => {
    for (const url of [
      "http://cdninstagram.example/t.jpg",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:image/png;base64,AAAA",
      "not a url",
      "",
    ]) {
      const { fetchMock, upload, f } = setup(imageResponse("image/jpeg"));
      await expect(copyCoverToStorage({ url, slug: "masala-chai", fetch: f, upload }), url).resolves.toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(upload).not.toHaveBeenCalled();
    }
  });

  // CHANGED IN FOLLOW-UPS: jpg and png only (WebP is refused: the story card cannot draw it), on an allowed host.
  it("uploads jpg and png to recipe-images at <slug>.<ext> and returns the public URL", async () => {
    for (const [type, ext] of [
      ["image/jpeg", "jpg"],
      ["image/png", "png"],
      ["image/jpeg; charset=binary", "jpg"],
    ] as const) {
      const { fetchMock, upload, f } = setup(imageResponse(type, 2048));
      const url = await copyCoverToStorage({
        url: COVER,
        slug: "masala-chai",
        fetch: f,
        upload,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(upload).toHaveBeenCalledTimes(1);
      const file = upload.mock.calls[0][0];
      expect(file.bucket).toBe("recipe-images");
      expect(file.path).toBe(`masala-chai.${ext}`);
      expect(file.contentType).toBe(type.split(";")[0]);
      expect(file.body.byteLength).toBe(2048);
      expect(url).toBe(`${PUBLIC}masala-chai.${ext}`);
    }
  });

  // CHANGED IN FOLLOW-UPS: the bytes decide, so a body that is not JPEG or PNG is refused whatever the header.
  it("rejects bodies that are not JPEG or PNG, whatever the content-type", async () => {
    for (const type of ["text/html", "image/svg+xml", "image/gif", "application/octet-stream", "image/webp"]) {
      const { fetchMock, upload, f } = setup(imageResponse(type));
      await expect(copyCoverToStorage({ url: COVER, slug: "chai", fetch: f, upload }), type).resolves.toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(upload).not.toHaveBeenCalled();
    }
  });

  // CHANGED IN FOLLOW-UPS: an allowed host and JPEG/PNG magic bytes, so the size check is what refuses.
  it("rejects images over 5 MB, by header or by actual size", async () => {
    const big = 5 * 1024 * 1024 + 1;
    const byHeader = setup(imageResponse("image/jpeg", 10, { "content-length": String(big) }));
    await expect(
      copyCoverToStorage({ url: COVER, slug: "chai", fetch: byHeader.f, upload: byHeader.upload }),
    ).resolves.toBeNull();
    expect(byHeader.upload).not.toHaveBeenCalled();

    const lying = setup(
      () =>
        Promise.resolve(
          new Response(body("image/png", big) as BodyInit, { status: 200, headers: { "content-type": "image/png" } }),
        ),
    );
    await expect(
      copyCoverToStorage({ url: COVER, slug: "chai", fetch: lying.f, upload: lying.upload }),
    ).resolves.toBeNull();
    expect(lying.upload).not.toHaveBeenCalled();
  });

  // CHANGED IN FOLLOW-UPS: an allowed host and a real JPEG, so each case reaches the step that fails.
  it("returns null on failure (non-200, network error, upload error)", async () => {
    const notFound = setup(new Response("nope", { status: 404, headers: { "content-type": "image/jpeg" } }));
    await expect(
      copyCoverToStorage({ url: COVER, slug: "chai", fetch: notFound.f, upload: notFound.upload }),
    ).resolves.toBeNull();

    const net = setup(() => Promise.reject(new TypeError("fetch failed")));
    await expect(
      copyCoverToStorage({ url: COVER, slug: "chai", fetch: net.f, upload: net.upload }),
    ).resolves.toBeNull();

    const up = setup(imageResponse("image/jpeg"));
    up.upload.mockRejectedValueOnce(new Error("storage full"));
    await expect(
      copyCoverToStorage({ url: COVER, slug: "chai", fetch: up.f, upload: up.upload }),
    ).resolves.toBeNull();
    expect(up.upload).toHaveBeenCalledTimes(1);
  });

  // CHANGED IN FOLLOW-UPS: an allowed host, so the slug check (not the allow-list) is what refuses.
  it("refuses unsafe slugs so the storage path cannot escape", async () => {
    for (const slug of ["../secrets", "a/b", "", "Chai Latte", "x.jpg"]) {
      const { fetchMock, upload, f } = setup(imageResponse("image/jpeg"));
      await expect(copyCoverToStorage({ url: COVER, slug, fetch: f, upload }), slug).resolves.toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(upload).not.toHaveBeenCalled();
    }
  });
});
