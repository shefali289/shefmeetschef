// @vitest-environment node
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportSummary } from "@/lib/import/run-import";
import type { StoredInstagramToken } from "./instagram-token-store";
import type { JobRunUpdate } from "./types";

vi.mock("server-only", () => ({}));
vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn(), captureException: vi.fn() }));
vi.mock("@/lib/supabase/service-client", () => ({
  createServiceClient: vi.fn(() => {
    throw new Error("runImportJob uses only its injected deps");
  }),
  serviceRoleConfigured: vi.fn(() => true),
}));

import { runImportJob, type ImportJobDeps } from "./import-job";

/*
 * Task 4 slice E review additions to runImportJob (import-job.test.ts is unchanged):
 * - When the import summary has sourceErrors (Instagram or YouTube could not be read), the import
 *   run is recorded as { job: "import", status: "error", error } with a scrubbed message (no token,
 *   no access_token= value, <= 300 characters) instead of "ok". The counts are still returned.
 * - When readToken fails (a database error, not "no row"), the env token is NOT seeded: no refresh
 *   and no save (that could replace a good stored token). The import still runs with the env token.
 */

const NOW = new Date("2026-12-03T00:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const STORED = "IGQWRstored-token-aaaaaaaaaaaaaaaa";
const ENV = "IGQWRenv-token-bbbbbbbbbbbbbbbbbbbb";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

const SUMMARY: ImportSummary = { imported: 1, skipped: 4, remaining: 0, noRecipe: [], failed: [], sourceErrors: [] };

function makeDeps(over: Partial<ImportJobDeps> = {}) {
  const deps = {
    envToken: ENV as string | null,
    readToken: vi.fn<ImportJobDeps["readToken"]>(
      async (): Promise<StoredInstagramToken | null> => ({
        access_token: STORED,
        expires_at: at(40 * DAY),
        refreshed_at: at(-20 * DAY),
        env_token_sha256: sha(ENV),
      }),
    ),
    saveToken: vi.fn<ImportJobDeps["saveToken"]>(async () => {}),
    refreshToken: vi.fn<ImportJobDeps["refreshToken"]>(async () => ({ access_token: "IGQWRnew", expires_at: at(60 * DAY) })),
    runImport: vi.fn<ImportJobDeps["runImport"]>(async () => SUMMARY),
    recordRun: vi.fn<ImportJobDeps["recordRun"]>(async () => {}),
    warn: vi.fn<ImportJobDeps["warn"]>(() => {}),
    now: () => NOW,
  };
  return { ...deps, ...over } as typeof deps;
}

const importRuns = (d: ReturnType<typeof makeDeps>) =>
  d.recordRun.mock.calls.map(([u]) => u).filter((u) => u.job === "import");

beforeEach(() => vi.clearAllMocks());

describe("runImportJob (task 4 review)", () => {
  it("records an error when a source could not be read, with a scrubbed message", async () => {
    const deps = makeDeps({
      runImport: vi.fn(async () => ({
        ...SUMMARY,
        sourceErrors: [
          {
            source: "instagram" as const,
            error: `Instagram 400 for https://graph.instagram.com/me/media?access_token=${STORED}: ${"x".repeat(600)}`,
          },
        ],
      })),
    });
    await expect(runImportJob(deps)).resolves.toEqual({ imported: 1, skipped: 4, remaining: 0, failed: 0 });
    const runs = importRuns(deps);
    expect(runs[0]).toEqual({ job: "import", status: "started" });
    const last = runs[runs.length - 1] as Extract<JobRunUpdate, { status: "error" }>;
    expect(last.status).toBe("error");
    expect(last.error.length).toBeGreaterThan(0);
    expect(last.error.length).toBeLessThanOrEqual(300);
    expect(last.error).toMatch(/instagram/i);
    expect(last.error).not.toContain(STORED);
    expect(last.error).not.toContain(ENV);
    expect(last.error).not.toMatch(/access_token=(?!\[)[^\s&]+/);
    expect(runs).not.toContainEqual({ job: "import", status: "ok" });

    // no source errors: ok as before
    const fine = makeDeps();
    await runImportJob(fine);
    expect(importRuns(fine)).toEqual([
      { job: "import", status: "started" },
      { job: "import", status: "ok" },
    ]);
  });

  it("does not seed from the env token when the stored token cannot be read", async () => {
    const deps = makeDeps({
      readToken: vi.fn(async () => {
        throw new Error("instagram_token read failed");
      }),
    });
    await expect(runImportJob(deps)).resolves.toBeDefined();
    expect(deps.refreshToken).not.toHaveBeenCalled();
    expect(deps.saveToken).not.toHaveBeenCalled();
    expect(deps.runImport).toHaveBeenCalledWith(ENV, { maxParses: 2 });

    // "no row" still seeds, as before
    const empty = makeDeps({ readToken: vi.fn(async () => null) });
    await runImportJob(empty);
    expect(empty.refreshToken).toHaveBeenCalledWith(ENV);
  });
});
