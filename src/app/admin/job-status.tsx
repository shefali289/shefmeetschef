// /admin "Scheduled jobs": when the daily import and cleanup last ran, and when the Instagram token
// expires. Read with the admin's own client: RLS lets admins read job_runs, and
// instagram_token_status() is admin-only and never returns the token.
import type { SupabaseClient } from "@supabase/supabase-js";

interface JobRunRow {
  job: string;
  last_started_at: string | null;
  last_ok_at: string | null;
  last_error: string | null;
}

interface TokenStatus {
  expires_at: string;
}

export interface JobStatus {
  /** Null when job_runs could not be read. */
  runs: JobRunRow[] | null;
  /** Null when nothing is stored or the status could not be read. */
  token: TokenStatus | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Warn when the Instagram token has fewer days left than this. */
const TOKEN_WARN_DAYS = 7;
/** Warn when the daily import has not succeeded for this many days (GitHub may have paused it). */
const IMPORT_STALE_DAYS = 3;
/** A run that started this long ago and neither succeeded nor recorded an error did not finish. */
const UNFINISHED_AFTER_MS = 15 * 60 * 1000;

const JOBS = [
  { job: "import", label: "Daily import" },
  { job: "cleanup", label: "Photo cleanup" },
  { job: "token_refresh", label: "Instagram token refresh" },
] as const;

/** Reads both, leaving out (null) whatever fails. Never throws. */
export async function loadJobStatus(supabase: SupabaseClient): Promise<JobStatus> {
  const [runs, token] = await Promise.all([
    (async () => {
      try {
        const { data, error } = await supabase
          .from("job_runs")
          .select("job, last_started_at, last_ok_at, last_error")
          .returns<JobRunRow[]>();
        return error ? null : (data ?? []);
      } catch {
        return null;
      }
    })(),
    (async () => {
      try {
        const { data, error } = await supabase.rpc("instagram_token_status");
        const row = !error && Array.isArray(data) ? (data[0] as TokenStatus | undefined) : undefined;
        return row && isDate(row.expires_at) ? row : null;
      } catch {
        return null;
      }
    })(),
  ]);
  return { runs, token };
}

function isDate(value: string | null | undefined): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function nzDate(value: string | number): string {
  return new Date(value).toLocaleDateString("en-NZ", { dateStyle: "medium", timeZone: "Pacific/Auckland" });
}

/** What went wrong with a job's last run, if anything. */
function jobProblems(job: string, label: string, run: JobRunRow | undefined, now: number): string[] {
  const started = isDate(run?.last_started_at) ? Date.parse(run!.last_started_at!) : null;
  const ok = isDate(run?.last_ok_at) ? Date.parse(run!.last_ok_at!) : null;
  const sinceOk = started !== null && (ok === null || started >= ok);
  const problems: string[] = [];
  if (run?.last_error && (ok === null || started === null || started >= ok)) {
    problems.push(`${label} last run failed${started !== null ? ` (${nzDate(started)})` : ""}: ${run.last_error}`);
  } else if (sinceOk && started !== ok && now - started! > UNFINISHED_AFTER_MS) {
    problems.push(`${label} started on ${nzDate(started!)} but did not finish (it may have timed out).`);
  }
  // A missing success counts as never, so an import that has never succeeded warns too.
  if (job === "import" && started !== null && now - (ok ?? 0) > IMPORT_STALE_DAYS * DAY_MS) {
    problems.push(
      `The daily import has not succeeded for over ${IMPORT_STALE_DAYS} days. Check the Daily jobs workflow on GitHub.`,
    );
  }
  return problems;
}

function JobLine({ job, label, run, now }: { job: string; label: string; run: JobRunRow | undefined; now: number }) {
  const problems = jobProblems(job, label, run, now);
  const ok = isDate(run?.last_ok_at) ? run!.last_ok_at! : null;
  const started = isDate(run?.last_started_at) ? run!.last_started_at! : null;
  // The token refresh gets a line only when something is wrong.
  if (job === "token_refresh" && problems.length === 0) return null;
  return (
    <li>
      {job !== "token_refresh" &&
        (ok ? `${label}: last ran ${nzDate(ok)}.` : started ? `${label}: has not succeeded yet.` : `${label}: has not run yet.`)}
      {problems.map((p) => (
        <p key={p} role="alert" className="font-semibold">
          {p}
        </p>
      ))}
    </li>
  );
}

export function JobStatusSection({ status }: { status: JobStatus }) {
  const now = Date.now();
  const { runs, token } = status;
  const daysLeft = token ? (Date.parse(token.expires_at) - now) / DAY_MS : null;
  return (
    <section aria-labelledby="jobs-heading" className="mt-8">
      <h2 id="jobs-heading" className="text-xl font-bold">
        Scheduled jobs
      </h2>
      <ul className="mt-3 space-y-2">
        {runs !== null &&
          JOBS.map(({ job, label }) => <JobLine key={job} job={job} label={label} run={runs.find((r) => r.job === job)} now={now} />)}
        {token && daysLeft !== null && (
          <li>
            {daysLeft < TOKEN_WARN_DAYS ? (
              <p role="alert" className="font-semibold">
                The Instagram token expires on {nzDate(token.expires_at)}. The daily job could not refresh it: paste a new
                INSTAGRAM_ACCESS_TOKEN into Netlify.
              </p>
            ) : (
              <>Instagram token expires {nzDate(token.expires_at)}.</>
            )}
          </li>
        )}
      </ul>
    </section>
  );
}
