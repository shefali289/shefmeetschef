import type { MetadataRoute } from "next";
import { listChallenges } from "@/lib/challenges/challenges";
import type { Challenge } from "@/lib/challenges/types";
import { LEGAL_PAGES } from "@/lib/legal";
import { listRecipes } from "@/lib/recipes";
import { siteUrl } from "@/lib/site";
import { createPublicSupabaseClient } from "@/lib/supabase/public";

/** Ids of the open and past challenges, or none if they cannot be read. Cookie-free. */
async function challengeIds(): Promise<string[]> {
  try {
    const { current, past } = await listChallenges(createPublicSupabaseClient(), undefined, { winnerPhotos: false });
    return [current, ...past].filter((c): c is Challenge => c !== null).map((c) => c.id);
  } catch {
    return [];
  }
}

// Rebuilt hourly so new recipes and challenges appear without a deploy.
export const revalidate = 3600;

/** Public pages only: never remixes, drafts, outside recipes or anything behind sign-in. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const site = siteUrl();
  // Supabase down: the static entries are still listed.
  const [recipes, challenges] = await Promise.all([listRecipes().catch(() => []), challengeIds()]);

  const recipeEntries = recipes
    .filter((r) => r.status === "live" && r.source === "shef")
    .map((r) => {
      const modified = r.updated_at ?? r.published_at;
      return { url: `${site}/recipes/${r.slug}`, ...(modified ? { lastModified: new Date(modified) } : {}) };
    });

  return [
    { url: `${site}/` },
    { url: `${site}/recipes` },
    ...recipeEntries,
    { url: `${site}/challenges` },
    ...[...new Set(challenges)].map((id) => ({ url: `${site}/challenges/${id}` })),
    ...LEGAL_PAGES.map((p) => ({ url: `${site}${p.href}` })),
  ];
}
