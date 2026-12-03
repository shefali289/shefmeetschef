// Builds the "Download my data" file from export_my_data (security invoker, filtered on
// auth.uid()), plus the verified email and 1-hour signed links to the user's own photos.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isOwnPhotoPath } from "./own-photo";

export type ExportDeps = {
  supabase: SupabaseClient;
  user: { id: string; email: string | null };
  now?: () => Date;
};

export type DataExport = Record<string, unknown> & {
  email: string | null;
  exported_at: string;
  photo_links: { path: string; url: string }[];
};

const LINK_SECONDS = 3600;

export async function buildDataExport({ supabase, user, now = () => new Date() }: ExportDeps): Promise<DataExport> {
  const { data, error } = await supabase.rpc("export_my_data");
  if (error || !data || typeof data !== "object") throw new Error("export_my_data failed");
  const rows = data as Record<string, unknown>;

  const remixes = Array.isArray(rows.remixes) ? (rows.remixes as { photo_path?: unknown }[]) : [];
  const paths = [...new Set(remixes.map((r) => r.photo_path).filter((p) => isOwnPhotoPath(p, user.id)))];

  let photo_links: DataExport["photo_links"] = [];
  if (paths.length > 0) {
    const signed = await supabase.storage.from("remix-photos").createSignedUrls(paths, LINK_SECONDS);
    if (signed.error) throw new Error("signing photo links failed");
    photo_links = (signed.data ?? []).flatMap((s) =>
      s.path && s.signedUrl && !s.error && paths.includes(s.path) ? [{ path: s.path, url: s.signedUrl }] : [],
    );
  }

  return { ...rows, email: user.email, exported_at: now().toISOString(), photo_links };
}
