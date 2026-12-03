// The daily cleanup (POST /api/cron/cleanup): removes remix photos that no remix has used for
// 24 hours, through the Storage API. runCleanupJob takes its deps, so it is tested without network.
import "server-only";
import { createServiceClient } from "@/lib/supabase/service-client";
import { recordJobRun, recordSafely, scrubJobError } from "./job-runs";
import type { JobRunUpdate } from "./types";

/** Names the Storage API is asked to remove per call. */
const BATCH_SIZE = 100;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** Only <user uuid>/<photo uuid>.(jpg|png|webp), the names the remix form uploads. */
const PHOTO_NAME_RE = new RegExp(`^${UUID}/${UUID}\\.(?:jpg|png|webp)$`);

export interface CleanupJobDeps {
  /** orphan_remix_photos() through the service role. */
  listOrphans: () => Promise<string[]>;
  /** storage.from("remix-photos").remove(names) through the service role. Throws on error. */
  removePhotos: (names: string[]) => Promise<void>;
  recordRun: (update: JobRunUpdate) => Promise<void>;
}

export interface CleanupJobResult {
  removed: number;
}

export async function runCleanupJob(deps: CleanupJobDeps): Promise<CleanupJobResult> {
  await recordSafely(deps.recordRun, { job: "cleanup", status: "started" });
  let removed = 0;
  try {
    const names = (await deps.listOrphans()).filter((name) => PHOTO_NAME_RE.test(name));
    for (let i = 0; i < names.length; i += BATCH_SIZE) {
      const batch = names.slice(i, i + BATCH_SIZE);
      await deps.removePhotos(batch);
      removed += batch.length;
    }
  } catch (e) {
    await recordSafely(deps.recordRun, { job: "cleanup", status: "error", error: scrubJobError(e) });
    throw new Error("Daily cleanup failed");
  }
  await recordSafely(deps.recordRun, { job: "cleanup", status: "ok" });
  return { removed };
}

/** runCleanupJob wired to the service role. */
export async function runDailyCleanup(): Promise<CleanupJobResult> {
  const service = createServiceClient();
  if (!service) throw new Error("The service role is not configured");
  return runCleanupJob({
    listOrphans: async () => {
      const { data, error } = await service.rpc("orphan_remix_photos");
      if (error) throw new Error(`orphan_remix_photos failed: ${error.message}`);
      return Array.isArray(data) ? data.filter((name): name is string => typeof name === "string") : [];
    },
    removePhotos: async (names) => {
      const { error } = await service.storage.from("remix-photos").remove(names);
      if (error) throw new Error(`Storage remove failed: ${error.message}`);
    },
    recordRun: (update) => recordJobRun(service, update),
  });
}
