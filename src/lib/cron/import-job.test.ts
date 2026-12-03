// @vitest-environment node
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportSummary } from "@/lib/import/run-import";
import type { StoredInstagramToken } from "./instagram-token-store";
import type { JobRunUpdate } from "./types";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service-client", () => ({
  createServiceClient: vi.fn(() => {
    throw new Error("runImportJob uses only its injected deps");
  }),
  serviceRoleConfigured: vi.fn(() => true),
}));

import { CRON_MAX_PARSES, runImportJob, type ImportJobDeps } from "./import-job";

/*
 * Task 4 slice E contract (src/lib/cron/import-job.ts, server-only):
 *   runImportJob(deps) -> { imported, skipped, remaining, failed } (numbers only)
 *   1. recordRun({ job: "import", status: "started" }).
 *   2. Token: the env token "seeds" the store when there is no stored row, or when the stored
 *      env_token_sha256 differs from sha256(envToken) (hex). Seeding refreshes the env token at once
 *      (refreshToken(envToken)) to learn its real expiry, then saveToken({ access_token: <new>,
 *      expires_at: <new>, env_token_sha256: sha256(envToken) }). If that refresh fails, the import
 *      still runs with the env token.
 *      Otherwise the stored token is used, refreshed first when needsRefresh(stored, now) is true
 *      (then saved with the same env_token_sha256). Each refresh records job "token_refresh"
 *      started, then ok or a scrubbed error. A refresh failure never stops the import; when the
 *      current token has under 7 days left it also calls warn() once (no token in the message).
 *      No stored row and no env token: runImport(null) (YouTube only).
 *   3. runImport(token, { maxParses: 2 }).
 *   4. recordRun({ job: "import", status: "ok" }) and the counts: failed = summary.failed.length.
 *   A runImport failure records { job: "import", status: "error", error } and rejects. Every
 *   recorded error is scrubbed: no token (stored, env or new), no access_token= value, at most 300
 *   characters. A recordRun failure never stops the job.
 */

const NOW = new Date("2026-12-03T00:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const STORED = "IGQWRstored-token-aaaaaaaaaaaaaaaa";
const ENV = "IGQWRenv-token-bbbbbbbbbbbbbbbbbbbb";
const NEW = "IGQWRnew-token-cccccccccccccccccccc";
const NEW_EXPIRY = at(60 * DAY);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

const SUMMARY: ImportSummary = { imported: 1, skipped: 4, remaining: 3, noRecipe: [], failed: [], sourceErrors: [] };

function stored(over: Partial<StoredInstagramToken> = {}): StoredInstagramToken {
  return {
    access_token: STORED,
    expires_at: at(40 * DAY),
    refreshed_at: at(-20 * DAY),
    env_token_sha256: sha(ENV),
    ...over,
  };
}

function makeDeps(over: Partial<ImportJobDeps> = {}) {
  const deps = {
    envToken: ENV as string | null,
    readToken: vi.fn<ImportJobDeps["readToken"]>(async () => stored()),
    saveToken: vi.fn<ImportJobDeps["saveToken"]>(async () => {}),
    refreshToken: vi.fn<ImportJobDeps["refreshToken"]>(async () => ({ access_token: NEW, expires_at: NEW_EXPIRY })),
    runImport: vi.fn<ImportJobDeps["runImport"]>(async () => SUMMARY),
    recordRun: vi.fn<ImportJobDeps["recordRun"]>(async () => {}),
    warn: vi.fn<ImportJobDeps["warn"]>(() => {}),
    now: () => NOW,
  };
  // overrides are vi.fn mocks too
  return { ...deps, ...over } as typeof deps;
}

const runs = (d: ReturnType<typeof makeDeps>) => d.recordRun.mock.calls.map(([u]) => u);

function expectScrubbed(text: string) {
  for (const t of [STORED, ENV, NEW]) expect(text).not.toContain(t);
  expect(text).not.toMatch(/access_token=(?!\[)[^\s&]+/);
  expect(text.length).toBeLessThanOrEqual(300);
}

beforeEach(() => vi.clearAllMocks());

describe("runImportJob", () => {
  it("uses the stored token and refreshes it first when needsRefresh", async () => {
    // not due: the stored token as is
    const fresh = makeDeps();
    await runImportJob(fresh);
    expect(fresh.refreshToken).not.toHaveBeenCalled();
    expect(fresh.saveToken).not.toHaveBeenCalled();
    expect(fresh.runImport).toHaveBeenCalledWith(STORED, { maxParses: CRON_MAX_PARSES });

    // due: 5 days left, last refreshed 3 days ago
    const due = makeDeps({ readToken: vi.fn(async () => stored({ expires_at: at(5 * DAY), refreshed_at: at(-3 * DAY) })) });
    await runImportJob(due);
    expect(due.refreshToken).toHaveBeenCalledTimes(1);
    expect(due.refreshToken).toHaveBeenCalledWith(STORED);
    expect(due.saveToken).toHaveBeenCalledWith({ access_token: NEW, expires_at: NEW_EXPIRY, env_token_sha256: sha(ENV) });
    expect(due.runImport).toHaveBeenCalledWith(NEW, { maxParses: 2 });
    // refreshed (and saved) before the import
    expect(due.saveToken.mock.invocationCallOrder[0]).toBeLessThan(due.runImport.mock.invocationCallOrder[0]);
    expect(runs(due)).toEqual(
      expect.arrayContaining([
        { job: "token_refresh", status: "started" },
        { job: "token_refresh", status: "ok" },
      ]),
    );
    expect(due.warn).not.toHaveBeenCalled();

    // due, but refreshed under 24 hours ago: Instagram would refuse, so not tried
    const recent = makeDeps({ readToken: vi.fn(async () => stored({ expires_at: at(5 * DAY), refreshed_at: at(-2 * 60 * 60 * 1000) })) });
    await runImportJob(recent);
    expect(recent.refreshToken).not.toHaveBeenCalled();
    expect(recent.runImport).toHaveBeenCalledWith(STORED, { maxParses: 2 });

    // the stored token is used even when the env var is gone
    const noEnv = makeDeps({ envToken: null });
    await runImportJob(noEnv);
    expect(noEnv.runImport).toHaveBeenCalledWith(STORED, { maxParses: 2 });
    expect(noEnv.saveToken).not.toHaveBeenCalled();
  });

  it("seeds from INSTAGRAM_ACCESS_TOKEN when no row is stored or the env token's sha256 changed", async () => {
    // nothing stored yet
    const empty = makeDeps({ readToken: vi.fn(async () => null) });
    await runImportJob(empty);
    expect(empty.refreshToken).toHaveBeenCalledWith(ENV);
    expect(empty.saveToken).toHaveBeenCalledTimes(1);
    expect(empty.saveToken).toHaveBeenCalledWith({ access_token: NEW, expires_at: NEW_EXPIRY, env_token_sha256: sha(ENV) });
    expect(empty.runImport).toHaveBeenCalledWith(NEW, { maxParses: 2 });

    // Shefali pasted a new token into Netlify: the stored one (from the old env token) is replaced
    const changed = makeDeps({ readToken: vi.fn(async () => stored({ env_token_sha256: sha("IGQWRolder-env-token") })) });
    await runImportJob(changed);
    expect(changed.refreshToken).toHaveBeenCalledWith(ENV);
    expect(changed.refreshToken).not.toHaveBeenCalledWith(STORED);
    expect(changed.saveToken).toHaveBeenCalledWith({ access_token: NEW, expires_at: NEW_EXPIRY, env_token_sha256: sha(ENV) });
    expect(changed.runImport).toHaveBeenCalledWith(NEW, { maxParses: 2 });

    // the same env token as before: no re-seed
    const same = makeDeps();
    await runImportJob(same);
    expect(same.refreshToken).not.toHaveBeenCalled();
    expect(same.saveToken).not.toHaveBeenCalled();

    // seeding refresh fails (e.g. the env token is under a day old): import with the env token
    const seedFails = makeDeps({
      readToken: vi.fn(async () => null),
      refreshToken: vi.fn(async () => {
        throw new Error(`refresh failed for access_token=${ENV}`);
      }),
    });
    await expect(runImportJob(seedFails)).resolves.toBeDefined();
    expect(seedFails.runImport).toHaveBeenCalledWith(ENV, { maxParses: 2 });
    for (const [t] of seedFails.saveToken.mock.calls) expect(t.access_token).not.toBe(NEW);

    // no token anywhere: YouTube only
    const none = makeDeps({ envToken: null, readToken: vi.fn(async () => null) });
    await runImportJob(none);
    expect(none.refreshToken).not.toHaveBeenCalled();
    expect(none.saveToken).not.toHaveBeenCalled();
    expect(none.runImport).toHaveBeenCalledWith(null, { maxParses: 2 });
  });

  it("runs runImport with maxParses 2 and returns imported, skipped, remaining and failed counts only", async () => {
    expect(CRON_MAX_PARSES).toBe(2);
    const deps = makeDeps({
      runImport: vi.fn(async () => ({
        imported: 1,
        skipped: 4,
        remaining: 3,
        noRecipe: [{ source: "instagram" as const, id: "17900000000000001", url: "https://www.instagram.com/reel/abc/" }],
        failed: [
          { source: "instagram" as const, id: "17900000000000002", url: "https://www.instagram.com/reel/def/", error: `Gemini 400 for ${STORED}` },
          { source: "youtube" as const, id: "dQw4w9WgXcQ", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", error: "timeout" },
        ],
        sourceErrors: [],
      })),
    });
    const result = await runImportJob(deps);
    expect(result).toEqual({ imported: 1, skipped: 4, remaining: 3, failed: 2 });
    expect(deps.runImport).toHaveBeenCalledTimes(1);
    expect(deps.runImport.mock.calls[0][1]).toEqual({ maxParses: 2 });
    const text = JSON.stringify(result);
    expect(text).not.toMatch(/instagram\.com|youtube\.com|Gemini|timeout|1790000000000000/);
    expect(text).not.toContain(STORED);
  });

  it("a refresh failure still imports with the current token and sends a Sentry warning when under 7 days remain", async () => {
    const failing = () =>
      vi.fn<ImportJobDeps["refreshToken"]>(async () => {
        throw new Error(`Graph said: bad token ${STORED} (access_token=${STORED})`);
      });

    // 5 days left
    const urgent = makeDeps({ readToken: vi.fn(async () => stored({ expires_at: at(5 * DAY), refreshed_at: at(-3 * DAY) })), refreshToken: failing() });
    await expect(runImportJob(urgent)).resolves.toEqual({ imported: 1, skipped: 4, remaining: 3, failed: 0 });
    expect(urgent.runImport).toHaveBeenCalledWith(STORED, { maxParses: 2 });
    expect(urgent.saveToken).not.toHaveBeenCalled();
    expect(urgent.warn).toHaveBeenCalledTimes(1);
    expectScrubbed(String(urgent.warn.mock.calls[0][0]));
    expect(String(urgent.warn.mock.calls[0][0])).toMatch(/instagram/i);
    const refreshError = runs(urgent).find((u) => u.job === "token_refresh" && u.status === "error") as
      | Extract<JobRunUpdate, { status: "error" }>
      | undefined;
    expect(refreshError).toBeDefined();
    expectScrubbed(refreshError!.error);
    expect(runs(urgent)).toContainEqual({ job: "import", status: "ok" });

    // 8 days left: still tried (within 10), but no warning yet
    const calm = makeDeps({ readToken: vi.fn(async () => stored({ expires_at: at(8 * DAY), refreshed_at: at(-3 * DAY) })), refreshToken: failing() });
    await runImportJob(calm);
    expect(calm.refreshToken).toHaveBeenCalledTimes(1);
    expect(calm.runImport).toHaveBeenCalledWith(STORED, { maxParses: 2 });
    expect(calm.warn).not.toHaveBeenCalled();

    // the refreshed token cannot be saved: the old one still works for today, so import with it
    const saveFails = makeDeps({
      readToken: vi.fn(async () => stored({ expires_at: at(5 * DAY), refreshed_at: at(-3 * DAY) })),
      saveToken: vi.fn(async () => {
        throw new Error("permission denied");
      }),
    });
    await expect(runImportJob(saveFails)).resolves.toBeDefined();
    expect(saveFails.runImport).toHaveBeenCalledTimes(1);
  });

  it("records job_runs started, ok, or a scrubbed error of up to 300 characters", async () => {
    const ok = makeDeps();
    await runImportJob(ok);
    const okImport = runs(ok).filter((u) => u.job === "import");
    expect(okImport).toEqual([
      { job: "import", status: "started" },
      { job: "import", status: "ok" },
    ]);
    const started = ok.recordRun.mock.calls.findIndex(([u]) => u.job === "import" && u.status === "started");
    const done = ok.recordRun.mock.calls.findIndex(([u]) => u.job === "import" && u.status === "ok");
    expect(ok.recordRun.mock.invocationCallOrder[started]).toBeLessThan(ok.runImport.mock.invocationCallOrder[0]);
    expect(ok.recordRun.mock.invocationCallOrder[done]).toBeGreaterThan(ok.runImport.mock.invocationCallOrder[0]);

    // the import throws with the token in the message
    const boom = makeDeps({
      runImport: vi.fn(async () => {
        throw new Error(
          `GET https://graph.instagram.com/me/media?fields=id,caption&access_token=${STORED} failed: ${ENV} ${"x".repeat(1000)}`,
        );
      }),
    });
    await expect(runImportJob(boom)).rejects.toBeDefined();
    const errs = runs(boom).filter((u): u is Extract<JobRunUpdate, { status: "error" }> => u.job === "import" && u.status === "error");
    expect(errs).toHaveLength(1);
    expect(errs[0].error.length).toBeGreaterThan(0);
    expectScrubbed(errs[0].error);
    expect(runs(boom)).not.toContainEqual({ job: "import", status: "ok" });

    // the job_runs write itself failing never stops the import
    const flaky = makeDeps({
      recordRun: vi.fn(async () => {
        throw new Error("job_runs write failed");
      }),
    });
    await expect(runImportJob(flaky)).resolves.toEqual({ imported: 1, skipped: 4, remaining: 3, failed: 0 });
    expect(flaky.runImport).toHaveBeenCalledTimes(1);
  });
});
