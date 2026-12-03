// @vitest-environment node
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { JobRunUpdate } from "./types";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service-client", () => ({
  createServiceClient: vi.fn(() => {
    throw new Error("runCleanupJob uses only its injected deps");
  }),
  serviceRoleConfigured: vi.fn(() => true),
}));

import { runCleanupJob, type CleanupJobDeps } from "./cleanup-job";

/*
 * Task 4 slice E contract (src/lib/cron/cleanup-job.ts, server-only):
 *   runCleanupJob({ listOrphans, removePhotos, recordRun }) -> { removed }
 *   recordRun({ job: "cleanup", status: "started" }), then listOrphans() (orphan_remix_photos, older
 *   than 24 hours). Only names shaped <uuid>/<uuid>.(jpg|png|webp) are kept (anything else is
 *   skipped, never removed). They are removed through the Storage API in batches of at most 100,
 *   in order. Then recordRun({ job: "cleanup", status: "ok" }) and { removed: <names removed> }.
 *   A failure (list or remove) records { status: "error", error } (scrubbed, <= 300 chars) and
 *   rejects; batches after the failing one are not sent. A recordRun failure never stops the job.
 */

const photo = (ext = "jpg") => `${randomUUID()}/${randomUUID()}.${ext}`;

function makeDeps(names: string[], over: Partial<CleanupJobDeps> = {}) {
  const base = {
    listOrphans: vi.fn<CleanupJobDeps["listOrphans"]>(async () => names),
    removePhotos: vi.fn<CleanupJobDeps["removePhotos"]>(async () => {}),
    recordRun: vi.fn<CleanupJobDeps["recordRun"]>(async () => {}),
  };
  // overrides are vi.fn mocks too
  return { ...base, ...over } as typeof base;
}

beforeEach(() => vi.clearAllMocks());

describe("runCleanupJob", () => {
  it("removes orphan photos through the Storage API in batches of 100", async () => {
    const names = Array.from({ length: 250 }, () => photo());
    const deps = makeDeps(names);
    await expect(runCleanupJob(deps)).resolves.toEqual({ removed: 250 });
    expect(deps.removePhotos.mock.calls.map(([batch]) => batch.length)).toEqual([100, 100, 50]);
    expect(deps.removePhotos.mock.calls.flatMap(([batch]) => batch)).toEqual(names);

    // exactly 100 is one batch, and nothing to do means no Storage call
    const hundred = makeDeps(Array.from({ length: 100 }, () => photo("png")));
    await expect(runCleanupJob(hundred)).resolves.toEqual({ removed: 100 });
    expect(hundred.removePhotos).toHaveBeenCalledTimes(1);
    const none = makeDeps([]);
    await expect(runCleanupJob(none)).resolves.toEqual({ removed: 0 });
    expect(none.removePhotos).not.toHaveBeenCalled();
  });

  it("only removes names shaped <uuid>/<uuid>.(jpg|png|webp)", async () => {
    const good = [photo("jpg"), photo("png"), photo("webp")];
    const u = randomUUID();
    const bad = [
      "",
      `${u}.jpg`,
      `${u}/${randomUUID()}.gif`,
      `${u}/${randomUUID()}.jpeg`,
      `${u}/${randomUUID()}.jpg.exe`,
      `${u}/${randomUUID()}`,
      `${u}/sub/${randomUUID()}.jpg`,
      `../${randomUUID()}.jpg`,
      `${u}/../${randomUUID()}.jpg`,
      `/${u}/${randomUUID()}.jpg`,
      `${u}/${randomUUID()}.jpg\n`,
      ` ${u}/${randomUUID()}.jpg`,
      `not-a-uuid/${randomUUID()}.jpg`,
      `${u}/not-a-uuid.jpg`,
      `${u}/*`,
      `${u}/`,
      `${u}/${randomUUID()}.jpg/${randomUUID()}.jpg`,
    ];
    const deps = makeDeps([bad[0], good[0], ...bad.slice(1, 8), good[1], ...bad.slice(8), good[2]]);
    await expect(runCleanupJob(deps)).resolves.toEqual({ removed: 3 });
    const removed = deps.removePhotos.mock.calls.flatMap(([batch]) => batch);
    expect(removed).toEqual(good);
    for (const b of bad) expect(removed).not.toContain(b);

    // only bad names: no Storage call at all
    const onlyBad = makeDeps(bad);
    await expect(runCleanupJob(onlyBad)).resolves.toEqual({ removed: 0 });
    expect(onlyBad.removePhotos).not.toHaveBeenCalled();
  });

  it("records job_runs and returns the removed count", async () => {
    const deps = makeDeps([photo(), photo()]);
    const result = await runCleanupJob(deps);
    expect(result).toEqual({ removed: 2 });
    expect(Object.keys(result)).toEqual(["removed"]);
    const updates = deps.recordRun.mock.calls.map(([x]) => x);
    expect(updates).toEqual([
      { job: "cleanup", status: "started" },
      { job: "cleanup", status: "ok" },
    ]);
    expect(deps.recordRun.mock.invocationCallOrder[0]).toBeLessThan(deps.listOrphans.mock.invocationCallOrder[0]);
    expect(deps.recordRun.mock.invocationCallOrder[1]).toBeGreaterThan(deps.removePhotos.mock.invocationCallOrder[0]);

    // a Storage failure is recorded (short, scrubbed) and stops the later batches
    const failing = makeDeps(Array.from({ length: 250 }, () => photo()), {
      removePhotos: vi.fn<CleanupJobDeps["removePhotos"]>(async () => {
        throw new Error(`storage said no: ${"y".repeat(1000)}`);
      }),
    });
    await expect(runCleanupJob(failing)).rejects.toBeDefined();
    expect(failing.removePhotos).toHaveBeenCalledTimes(1);
    const errors = failing.recordRun.mock.calls
      .map(([x]) => x)
      .filter((x): x is Extract<JobRunUpdate, { status: "error" }> => x.status === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0].job).toBe("cleanup");
    expect(errors[0].error.length).toBeGreaterThan(0);
    expect(errors[0].error.length).toBeLessThanOrEqual(300);
    expect(failing.recordRun.mock.calls.map(([x]) => x)).not.toContainEqual({ job: "cleanup", status: "ok" });

    // the list failing is recorded too
    const listFails = makeDeps([], {
      listOrphans: vi.fn(async () => {
        throw new Error("permission denied for function orphan_remix_photos");
      }),
    });
    await expect(runCleanupJob(listFails)).rejects.toBeDefined();
    expect(listFails.recordRun.mock.calls.map(([x]) => x)).toContainEqual(
      expect.objectContaining({ job: "cleanup", status: "error" }),
    );

    // a job_runs write failing never stops the cleanup
    const flaky = makeDeps([photo()], {
      recordRun: vi.fn(async () => {
        throw new Error("job_runs write failed");
      }),
    });
    await expect(runCleanupJob(flaky)).resolves.toEqual({ removed: 1 });
  });
});
