// Draws a 1080x1920 story PNG with next/og. Server only: reads the bundled fonts from disk.
import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { COCOA, CREAM } from "@/lib/pwa/brand";
import { siteUrl } from "@/lib/site";
import { fetchStoryImage, type StoryImage } from "./fetch-image";
import { STORY_SIZE, allowedImageUrl, type StoryText } from "./story";

// Must match --color-peach and --color-copper in src/app/globals.css.
const PEACH = "#f9e0c2";
const COPPER = "#b84a1a";

type Font = { name: string; data: Buffer; weight: 400 | 800; style: "normal" };

let fonts: Promise<Font[]> | null = null;

/** Great Vibes (title and wordmark) and Nunito (handle), read once per server. A failed read is retried next time. */
function loadFonts(): Promise<Font[]> {
  fonts ??= Promise.all([
    readFile(join(process.cwd(), "src/assets/fonts/GreatVibes-Regular.ttf")),
    readFile(join(process.cwd(), "src/assets/fonts/Nunito-ExtraBold.ttf")),
  ]).then(([script, sans]) => [
    { name: "Great Vibes", data: script, weight: 400, style: "normal" },
    { name: "Nunito", data: sans, weight: 800, style: "normal" },
  ]);
  fonts.catch(() => {
    fonts = null;
  });
  return fonts;
}

/**
 * A 308 to the same path without its query string, or null when there is none. Story images are
 * cached by path, so a query must not create new CDN cache entries (or reach the database).
 */
export function withoutQuery(request: Request): Response | null {
  const url = new URL(request.url);
  if (!url.search && !request.url.includes("?")) return null;
  return new Response(null, { status: 308, headers: { Location: url.pathname } });
}

/** The photo for a card, fetched only from the Supabase project or the site itself (no SSRF). */
export async function storyPhoto(url: string | null): Promise<StoryImage | null> {
  if (!url || !allowedImageUrl(url, { supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL, siteUrl: siteUrl() })) return null;
  return fetchStoryImage(url);
}

/** A story card: the photo (or a peach panel), the heading, the wordmark and the handle. */
export async function storyImageResponse(
  text: StoryText,
  photo: StoryImage | null,
  cacheControl: string,
): Promise<Response> {
  const { width, height } = STORY_SIZE;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: CREAM }}>
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- drawn into a PNG, not HTML
          <img src={photo.dataUrl} width={width} height={width} style={{ width, height: width, objectFit: "cover" }} />
        ) : (
          <div style={{ width, height: width, display: "flex", background: PEACH }} />
        )}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "64px 72px 96px",
            color: COCOA,
            textAlign: "center",
          }}
        >
          <div
            style={{
              display: "flex",
              width: "100%",
              justifyContent: "center",
              fontFamily: "Great Vibes",
              fontSize: 104,
              lineHeight: 1.15,
            }}
          >
            {text.heading}
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
            <div style={{ display: "flex", fontFamily: "Great Vibes", fontSize: 88 }}>{text.wordmark}</div>
            <div style={{ display: "flex", fontFamily: "Nunito", fontWeight: 800, fontSize: 44, color: COPPER }}>
              {text.handle}
            </div>
          </div>
        </div>
      </div>
    ),
    { width, height, fonts: await loadFonts(), headers: { "Cache-Control": cacheControl } },
  );
}
