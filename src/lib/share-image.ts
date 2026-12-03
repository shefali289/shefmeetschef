import { youtubeThumbnailUrl } from "./embed";
import type { Recipe } from "./types";

/** Image for search and social cards: cover photo, else YouTube thumbnail, else the branded default. */
export function shareImage(
  recipe: Pick<Recipe, "cover_image_url" | "youtube_url">,
  siteUrl: string,
): string {
  if (recipe.cover_image_url) return recipe.cover_image_url;
  const thumb = recipe.youtube_url ? youtubeThumbnailUrl(recipe.youtube_url) : null;
  return thumb ?? `${siteUrl.replace(/\/+$/, "")}/og-default.png`;
}

const PUBLIC_RECIPE_IMAGE = /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/recipe-images\//;

/**
 * True for a public Supabase recipe-images URL, recognised by its shape (the page may render
 * without Supabase env vars). Only these send CORS headers, so only these may be requested with
 * crossOrigin="anonymous"; Instagram and YouTube thumbnails would break.
 */
export function isPublicRecipeImage(url: string): boolean {
  return PUBLIC_RECIPE_IMAGE.test(url);
}
