// The import's database side (existing ids, drafts, skips) for a given client: the admin's own
// client for "Import now" (RLS applies), or the service role for the daily cron job.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DraftRow, ExistingIds, ImportDeps, SkipRecord } from "./run-import";

/** Most Instagram posts read per import. */
export const INSTAGRAM_IMPORT_LIMIT = 50;

export async function existingIds(supabase: SupabaseClient): Promise<ExistingIds> {
  const [recipes, skips] = await Promise.all([
    supabase.from("recipes").select("instagram_id, youtube_id, slug"),
    supabase.from("import_skips").select("source, external_id"),
  ]);
  if (recipes.error) throw new Error(`Could not read existing recipes: ${recipes.error.message}`);
  if (skips.error) throw new Error(`Could not read import skips: ${skips.error.message}`);
  const ids: ExistingIds = {
    instagram: new Set(),
    youtube: new Set(),
    slugs: new Set(),
    skipped: { instagram: new Set(), youtube: new Set() },
  };
  for (const row of recipes.data ?? []) {
    if (row.instagram_id) ids.instagram.add(row.instagram_id);
    if (row.youtube_id) ids.youtube.add(row.youtube_id);
    ids.slugs.add(row.slug);
  }
  for (const row of (skips.data ?? []) as { source: string; external_id: string }[]) {
    if (row.source === "instagram" || row.source === "youtube") ids.skipped![row.source].add(row.external_id);
  }
  return ids;
}

/** existingIds, saveDraft and recordSkip for runImport, all through `supabase`. */
export function importStore(supabase: SupabaseClient): Pick<ImportDeps, "existingIds" | "saveDraft" | "recordSkip"> {
  return {
    existingIds: () => existingIds(supabase),
    saveDraft: async (row: DraftRow) => {
      const { error } = await supabase.from("recipes").insert(row);
      if (error) throw new Error(error.message);
    },
    recordSkip: async ({ source, id, reason }: SkipRecord) => {
      const { error } = await supabase
        .from("import_skips")
        .upsert({ source, external_id: id, reason }, { onConflict: "source,external_id", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    },
  };
}
