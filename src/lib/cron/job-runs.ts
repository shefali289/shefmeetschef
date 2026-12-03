// Records scheduled job runs in public.job_runs (service role only), with scrubbed errors.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { JobRunUpdate } from "./types";

/** job_runs.last_error holds at most this many characters. */
export const MAX_JOB_ERROR_LENGTH = 300;

const SECRET_PARAM_RE = /\b(access_token|token|apikey|key)=[^&\s;#"')]+/gi;

/**
 * An error as short text for job_runs or a warning: every given secret is removed, as are
 * access_token= style values, and it is cut to 300 characters.
 */
export function scrubJobError(error: unknown, secrets: readonly (string | null | undefined)[] = []): string {
  let text = error instanceof Error ? error.message : String(error);
  for (const secret of secrets) {
    if (secret) text = text.split(secret).join("[token]");
  }
  text = text.replace(SECRET_PARAM_RE, "$1=[redacted]").trim();
  return (text || "Unknown error").slice(0, MAX_JOB_ERROR_LENGTH);
}

/** Calls recordRun and swallows any failure: recording a run never stops the job. */
export async function recordSafely(recordRun: (update: JobRunUpdate) => Promise<void>, update: JobRunUpdate): Promise<void> {
  try {
    await recordRun(update);
  } catch {
    // best effort
  }
}

/** Upserts one job_runs row with the service-role client. Throws when the write fails. */
export async function recordJobRun(service: SupabaseClient, update: JobRunUpdate): Promise<void> {
  const now = new Date().toISOString();
  const row: { job: string; last_started_at?: string; last_ok_at?: string; last_error?: string | null } =
    update.status === "started"
      ? { job: update.job, last_started_at: now }
      : update.status === "ok"
        ? { job: update.job, last_ok_at: now, last_error: null }
        : { job: update.job, last_error: update.error.slice(0, MAX_JOB_ERROR_LENGTH) };
  const { error } = await service.from("job_runs").upsert(row, { onConflict: "job" });
  if (error) throw new Error("job_runs write failed");
}
