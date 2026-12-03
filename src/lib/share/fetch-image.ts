// Fetches a story card picture safely: short timeout, size cap, no redirects, JPEG or PNG only.
import { fetchJpegOrPng, type JpegOrPng } from "@/lib/safe-image-fetch";

/** Give up on a story picture after this long. */
export const STORY_IMAGE_TIMEOUT_MS = 5000;
/** Largest story picture accepted, in bytes. */
export const STORY_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/** A picture next/og can draw: JPEG or PNG only, decided by magic bytes. */
export interface StoryImage {
  type: JpegOrPng;
  /** data:<type>;base64,<bytes> */
  dataUrl: string;
}

/**
 * Fetches a picture for a story card. Null on any failure (timeout, non-2xx, redirect, too big,
 * not JPEG or PNG), so the card is drawn without a photo. Never throws.
 */
export async function fetchStoryImage(url: string, opts: { fetch?: typeof fetch } = {}): Promise<StoryImage | null> {
  const image = await fetchJpegOrPng(url, {
    fetch: opts.fetch ?? fetch,
    timeoutMs: STORY_IMAGE_TIMEOUT_MS,
    maxBytes: STORY_IMAGE_MAX_BYTES,
  });
  if (!image) return null;
  return { type: image.type, dataUrl: `data:${image.type};base64,${Buffer.from(image.bytes).toString("base64")}` };
}
