// Pure helpers for the 1080x1920 story cards (no server imports, no I/O).

/** Story image size in pixels (Instagram story, 9:16). */
export const STORY_SIZE: { readonly width: number; readonly height: number } = { width: 1080, height: 1920 };
/** Longest title drawn on a story, in characters, including the ellipsis. */
export const STORY_TITLE_MAX = 80;

const WORDMARK = "shefmeetschef";
const HANDLE = "@shefmeetschef";
const ANONYMOUS = "A home cook";

/** The text drawn on a story card. Never holds a remix's changes text. */
export interface StoryText {
  /** The recipe title, or "<first name>'s remix of <title>". */
  heading: string;
  /** The wordmark text: "shefmeetschef". */
  wordmark: string;
  /** "@shefmeetschef". */
  handle: string;
}

/** Origins a story picture may be fetched from. */
export interface StoryOrigins {
  /** NEXT_PUBLIC_SUPABASE_URL, or null when Supabase is not set up. */
  supabaseUrl: string | null | undefined;
  /** siteUrl(). */
  siteUrl: string;
}

/** The https origin of a URL, or null. */
function httpsOrigin(value: unknown): string | null {
  if (typeof value !== "string" || value === "") return null;
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** True only for an https URL on the Supabase project host or the site origin. */
export function allowedImageUrl(url: unknown, origins: StoryOrigins): boolean {
  const origin = httpsOrigin(url);
  if (!origin) return false;
  return [origins.supabaseUrl, origins.siteUrl].some((allowed) => httpsOrigin(allowed) === origin);
}

/** Text cut to `max` characters (default STORY_TITLE_MAX), ending in an ellipsis when cut. */
export function storyTitle(title: string, max: number = STORY_TITLE_MAX): string {
  const chars = Array.from(title);
  if (chars.length <= max) return title;
  return `${chars.slice(0, Math.max(0, max - 1)).join("").trimEnd()}…`;
}

/** The first word of a profile name; never an email-looking name. */
function firstName(name: string | null): string {
  const first = name?.trim().split(/\s+/)[0] ?? "";
  return first && !first.includes("@") ? first : ANONYMOUS;
}

export function recipeStoryText(recipe: { title: string }): StoryText {
  return { heading: storyTitle(recipe.title), wordmark: WORDMARK, handle: HANDLE };
}

export function remixStoryText(remix: { authorName: string | null; recipeTitle: string }): StoryText {
  // The whole heading fits STORY_TITLE_MAX: the name is kept, the recipe title is cut.
  const prefix = `${firstName(remix.authorName)}'s remix of `;
  return {
    heading: `${prefix}${storyTitle(remix.recipeTitle, STORY_TITLE_MAX - Array.from(prefix).length)}`,
    wordmark: WORDMARK,
    handle: HANDLE,
  };
}
