// The daily import (POST /api/cron/import): keeps the Instagram token fresh, then runs the task 1
// import with a small parse budget. runImportJob takes its deps, so it is tested without network.
import "server-only";
import * as Sentry from "@sentry/nextjs";
import { parseCaption } from "@/lib/import/gemini-parser";
import { importStore, INSTAGRAM_IMPORT_LIMIT } from "@/lib/import/import-store";
import { fetchInstagramMedia, isSystemUserToken } from "@/lib/import/instagram";
import { needsRefresh, refreshInstagramToken, type RefreshedInstagramToken } from "@/lib/import/instagram-token";
import { runImport, type ImportSummary } from "@/lib/import/run-import";
import { fetchYouTubeUploads } from "@/lib/import/youtube";
import { geminiFetch } from "@/lib/monitoring/gemini-usage";
import { createServiceClient } from "@/lib/supabase/service-client";
import {
  readInstagramToken,
  saveInstagramToken,
  type InstagramTokenWrite,
  type StoredInstagramToken,
} from "./instagram-token-store";
import { recordJobRun, recordSafely, scrubJobError } from "./job-runs";
import { envTokenSha256 } from "./token-hash";
import type { JobRunUpdate } from "./types";

/** Gemini parses per cron call, to stay inside the Netlify function time limit. */
export const CRON_MAX_PARSES = 2;

/** A failed refresh sends a Sentry warning when the current token has fewer days left than this. */
const WARN_WITHIN_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface ImportJobDeps {
  /** INSTAGRAM_ACCESS_TOKEN, or null when it is not set. */
  envToken: string | null;
  readToken: () => Promise<StoredInstagramToken | null>;
  saveToken: (token: InstagramTokenWrite) => Promise<void>;
  refreshToken: (accessToken: string) => Promise<RefreshedInstagramToken>;
  /** The task 1 import (runImport) with this Instagram token; null means YouTube only. */
  runImport: (accessToken: string | null, opts: { maxParses: number }) => Promise<ImportSummary>;
  recordRun: (update: JobRunUpdate) => Promise<void>;
  /** A Sentry warning. The message never holds a token. */
  warn: (message: string) => void;
  now?: () => Date;
}

/** Counts only: no post ids, urls or error text. */
export interface ImportJobResult {
  imported: number;
  skipped: number;
  remaining: number;
  failed: number;
}

/**
 * Refreshes `accessToken` and saves the new one. Returns the new token, or null when the refresh
 * or the save failed (recorded as a scrubbed token_refresh error).
 */
async function refreshAndSave(
  deps: ImportJobDeps,
  accessToken: string,
  envTokenSha256: string | null,
  secrets: (string | null)[],
): Promise<string | null> {
  await recordSafely(deps.recordRun, { job: "token_refresh", status: "started" });
  try {
    const fresh = await deps.refreshToken(accessToken);
    secrets.push(fresh.access_token);
    await deps.saveToken({ access_token: fresh.access_token, expires_at: fresh.expires_at, env_token_sha256: envTokenSha256 });
    await recordSafely(deps.recordRun, { job: "token_refresh", status: "ok" });
    return fresh.access_token;
  } catch (e) {
    await recordSafely(deps.recordRun, { job: "token_refresh", status: "error", error: scrubJobError(e, secrets) });
    return null;
  }
}

/** The Instagram token to import with, refreshing (and seeding) the stored one when due. */
async function currentToken(deps: ImportJobDeps, now: Date, secrets: (string | null)[]): Promise<string | null> {
  // A system-user token never expires: nothing to refresh or store.
  if (deps.envToken && isSystemUserToken(deps.envToken)) return deps.envToken;
  let stored: StoredInstagramToken | null;
  try {
    stored = await deps.readToken();
  } catch {
    // Could not read (not "no row"): never seed over what may be a good stored token.
    return deps.envToken;
  }
  if (stored) secrets.push(stored.access_token);

  // A new (or first) INSTAGRAM_ACCESS_TOKEN replaces whatever is stored.
  if (deps.envToken) {
    const envSha = envTokenSha256(deps.envToken);
    if (!stored || stored.env_token_sha256 !== envSha) {
      return (await refreshAndSave(deps, deps.envToken, envSha, secrets)) ?? deps.envToken;
    }
  }
  if (!stored) return null;
  if (!needsRefresh(stored, now)) return stored.access_token;

  const refreshed = await refreshAndSave(deps, stored.access_token, stored.env_token_sha256, secrets);
  if (refreshed) return refreshed;
  const daysLeft = (Date.parse(stored.expires_at) - now.getTime()) / DAY_MS;
  if (daysLeft < WARN_WITHIN_DAYS) {
    deps.warn(
      `The Instagram token could not be refreshed and expires in ${Math.max(0, Math.floor(daysLeft))} days. ` +
        "Check job_runs on /admin, or paste a new INSTAGRAM_ACCESS_TOKEN into Netlify.",
    );
  }
  return stored.access_token;
}

export async function runImportJob(deps: ImportJobDeps): Promise<ImportJobResult> {
  const now = deps.now?.() ?? new Date();
  const secrets: (string | null)[] = [deps.envToken];
  await recordSafely(deps.recordRun, { job: "import", status: "started" });

  let summary: ImportSummary;
  try {
    const token = await currentToken(deps, now, secrets);
    summary = await deps.runImport(token, { maxParses: CRON_MAX_PARSES });
  } catch (e) {
    await recordSafely(deps.recordRun, { job: "import", status: "error", error: scrubJobError(e, secrets) });
    // The original message may hold a token, so it goes no further.
    throw new Error("Daily import failed");
  }
  if (summary.sourceErrors.length > 0) {
    // Instagram or YouTube could not be read: the run counts as failed, so /admin shows it.
    const message = summary.sourceErrors.map((e) => `${e.source} could not be read: ${e.error}`).join("; ");
    await recordSafely(deps.recordRun, { job: "import", status: "error", error: scrubJobError(message, secrets) });
  } else {
    await recordSafely(deps.recordRun, { job: "import", status: "ok" });
  }
  return {
    imported: summary.imported,
    skipped: summary.skipped,
    remaining: summary.remaining,
    failed: summary.failed.length,
  };
}

/** runImportJob wired to the service role, Instagram, YouTube, Gemini and Sentry. */
export async function runDailyImport(): Promise<ImportJobResult> {
  const service = createServiceClient();
  if (!service) throw new Error("The service role is not configured");
  const geminiKey = process.env.GEMINI_API_KEY;
  const ytKey = process.env.YOUTUBE_API_KEY;
  const ytChannel = process.env.YOUTUBE_CHANNEL_ID;
  const igUserId = process.env.INSTAGRAM_USER_ID?.trim() || undefined;

  return runImportJob({
    envToken: process.env.INSTAGRAM_ACCESS_TOKEN?.trim() || null,
    readToken: readInstagramToken,
    saveToken: saveInstagramToken,
    refreshToken: (accessToken) => refreshInstagramToken({ accessToken, fetch }),
    runImport: async (accessToken, { maxParses }) => {
      if (!geminiKey) throw new Error("GEMINI_API_KEY is not set");
      return runImport({
        fetchInstagram: accessToken
          ? () => fetchInstagramMedia({ accessToken, igUserId, fetch, limit: INSTAGRAM_IMPORT_LIMIT })
          : async () => [],
        fetchYouTube:
          ytKey && ytChannel ? () => fetchYouTubeUploads({ apiKey: ytKey, channelId: ytChannel, fetch }) : undefined,
        parseCaption: (caption) => parseCaption(caption, { apiKey: geminiKey, fetch: geminiFetch }),
        ...importStore(service),
        maxParses,
      });
    },
    recordRun: (update) => recordJobRun(service, update),
    warn: (message) => {
      Sentry.captureMessage(message, "warning");
    },
  });
}
