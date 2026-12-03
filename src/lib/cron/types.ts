// Task 4 slice E stub (tester): shared types for the scheduled jobs. The implementer may move them.

/** One row of public.job_runs per job. */
export type JobName = "import" | "cleanup" | "token_refresh";

/**
 * One job_runs update: "started" sets last_started_at, "ok" sets last_ok_at and clears
 * last_error, "error" sets last_error (scrubbed, at most 300 characters, never a token).
 */
export type JobRunUpdate =
  | { job: JobName; status: "started" }
  | { job: JobName; status: "ok" }
  | { job: JobName; status: "error"; error: string };
