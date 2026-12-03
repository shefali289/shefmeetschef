// Fetches a story card picture safely: short timeout, size cap, no redirects, JPEG or PNG only.

/** Give up on a story picture after this long. */
export const STORY_IMAGE_TIMEOUT_MS = 5000;
/** Largest story picture accepted, in bytes. */
export const STORY_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/** A picture next/og can draw: JPEG or PNG only, decided by magic bytes. */
export interface StoryImage {
  type: "image/jpeg" | "image/png";
  /** data:<type>;base64,<bytes> */
  dataUrl: string;
}

const MAGIC: { type: StoryImage["type"]; bytes: number[] }[] = [
  { type: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
  { type: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
];

function sniff(bytes: Uint8Array): StoryImage["type"] | null {
  return MAGIC.find((m) => m.bytes.every((b, i) => bytes[i] === b))?.type ?? null;
}

/** The whole body, or null once it passes the size cap (the rest is not downloaded). */
async function readCapped(body: ReadableStream<Uint8Array>): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > STORY_IMAGE_MAX_BYTES) {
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

/**
 * Fetches a picture for a story card. Null on any failure (timeout, non-2xx, redirect, too big,
 * not JPEG or PNG), so the card is drawn without a photo. Never throws.
 */
export async function fetchStoryImage(url: string, opts: { fetch?: typeof fetch } = {}): Promise<StoryImage | null> {
  const doFetch = opts.fetch ?? fetch;
  try {
    const res = await doFetch(url, { signal: AbortSignal.timeout(STORY_IMAGE_TIMEOUT_MS), redirect: "error" });
    if (res.status !== 200 || !res.body) return null;
    const length = Number(res.headers.get("content-length"));
    if (Number.isFinite(length) && length > STORY_IMAGE_MAX_BYTES) return null;
    const bytes = await readCapped(res.body);
    const type = bytes && sniff(bytes);
    if (!bytes || !type) return null;
    return { type, dataUrl: `data:${type};base64,${Buffer.from(bytes).toString("base64")}` };
  } catch {
    return null;
  }
}
