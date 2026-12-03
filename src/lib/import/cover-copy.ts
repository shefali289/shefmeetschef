// Safe download of a social cover (Instagram or YouTube thumbnail) before it is copied into
// recipe-images at publish (see copy-cover.ts).
import { fetchJpegOrPng } from "@/lib/safe-image-fetch";

/** Give up on a cover download after this long. */
export const COVER_FETCH_TIMEOUT_MS = 5000;
/** Largest cover accepted, in bytes (the recipe-images bucket limit too). */
export const COVER_FETCH_MAX_BYTES = 5 * 1024 * 1024;

/** A downloaded cover: JPEG or PNG only (the story card renderer cannot draw WebP). */
export interface SafeCover {
  bytes: Uint8Array;
  contentType: "image/jpeg" | "image/png";
  ext: "jpg" | "png";
}

const EXACT_HOSTS = new Set(["img.youtube.com"]);
/** YouTube serves thumbnails from i.ytimg.com, i9.ytimg.com and other subdomains. */
const HOST_SUFFIXES = [".ytimg.com", ".cdninstagram.com", ".fbcdn.net"];

/** True only for https thumbnails on img.youtube.com, *.ytimg.com, *.cdninstagram.com or *.fbcdn.net. */
export function isAllowedCoverUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.port !== "" || parsed.username || parsed.password) return false;
  const host = parsed.hostname; // already lower-cased by URL
  return EXACT_HOSTS.has(host) || HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/**
 * Downloads a cover safely: allow-listed https hosts only, no redirects, 5 s timeout, 5 MB cap
 * while streaming, JPEG or PNG by magic bytes. Null on any failure. Never throws, never logs.
 */
export async function fetchSafeCover(url: string, opts: { fetch: typeof fetch }): Promise<SafeCover | null> {
  if (!isAllowedCoverUrl(url)) return null;
  const image = await fetchJpegOrPng(url, {
    fetch: opts.fetch,
    timeoutMs: COVER_FETCH_TIMEOUT_MS,
    maxBytes: COVER_FETCH_MAX_BYTES,
  });
  if (!image) return null;
  return { bytes: image.bytes, contentType: image.type, ext: image.type === "image/png" ? "png" : "jpg" };
}
