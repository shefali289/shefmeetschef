// Pure helper: fetch and upload are injected. The download itself is fetchSafeCover (cover-copy.ts).
import { fetchSafeCover } from "./cover-copy";

export const COVER_BUCKET = "recipe-images";

export interface CoverUpload {
  bucket: string;
  path: string;
  body: ArrayBuffer;
  contentType: string;
}

export interface CopyCoverOptions {
  url: string;
  slug: string;
  fetch: typeof fetch;
  /** Uploads the image and returns its public URL. */
  upload: (file: CoverUpload) => Promise<string>;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Copies a social thumbnail into Supabase Storage. Returns the public URL, or null on any failure
 * (fetchSafeCover refuses anything but allow-listed https covers).
 */
export async function copyCoverToStorage(options: CopyCoverOptions): Promise<string | null> {
  const { url, slug } = options;
  if (!SLUG.test(slug)) return null;
  const cover = await fetchSafeCover(url, { fetch: options.fetch });
  if (!cover) return null;
  // The downloaded bytes are a fresh array of exactly the body's length, so their buffer is the upload as is.
  const body = cover.bytes.buffer as ArrayBuffer;
  try {
    return await options.upload({ bucket: COVER_BUCKET, path: `${slug}.${cover.ext}`, body, contentType: cover.contentType });
  } catch {
    return null;
  }
}
