// Safe download of a JPEG or PNG from an outside URL: no redirects, a timeout that covers the
// body, a size cap checked by header and while streaming, and the type decided by magic bytes.
// Shared by the story card picture (share/fetch-image.ts) and the publish-time cover copy
// (import/cover-copy.ts). Never throws and never logs (URLs can carry signed query parameters).

export type JpegOrPng = "image/jpeg" | "image/png";

export interface FetchedImage {
  bytes: Uint8Array;
  type: JpegOrPng;
}

const MAGIC: { type: JpegOrPng; bytes: number[] }[] = [
  { type: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
  { type: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
];

/** JPEG or PNG from the first bytes, else null (WebP, GIF, SVG, HTML, truncated, empty). */
function sniffJpegOrPng(bytes: Uint8Array): JpegOrPng | null {
  return MAGIC.find((m) => bytes.length >= m.bytes.length && m.bytes.every((b, i) => bytes[i] === b))?.type ?? null;
}

/** The whole body in one fresh array of exactly its length, or null once it passes maxBytes (the rest is not downloaded). */
async function readCapped(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export interface FetchImageOptions {
  fetch: typeof fetch;
  timeoutMs: number;
  maxBytes: number;
}

/** Downloads a JPEG or PNG (bytes in a fresh array of exactly the body length); null on a non-200 (including any redirect), timeout, oversize body or other type. */
export async function fetchJpegOrPng(url: string, opts: FetchImageOptions): Promise<FetchedImage | null> {
  try {
    const res = await opts.fetch(url, { signal: AbortSignal.timeout(opts.timeoutMs), redirect: "error" });
    if (res.status !== 200 || !res.body) return null;
    const length = Number(res.headers.get("content-length"));
    if (Number.isFinite(length) && length > opts.maxBytes) return null;
    const bytes = await readCapped(res.body, opts.maxBytes);
    const type = bytes && sniffJpegOrPng(bytes);
    if (!bytes || !type) return null;
    return { bytes, type };
  } catch {
    return null;
  }
}
