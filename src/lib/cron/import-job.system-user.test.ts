// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { ImportSummary } from "@/lib/import/run-import";
import type { ImportJobDeps } from "./import-job";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service-client", () => ({
  createServiceClient: vi.fn(() => {
    throw new Error("runImportJob uses only its injected deps");
  }),
  serviceRoleConfigured: vi.fn(() => true),
}));

import { CRON_MAX_PARSES, runImportJob } from "./import-job";

const SUAT = "EAAsystem-user-token-never-expires";
const SUMMARY: ImportSummary = { imported: 1, skipped: 0, remaining: 0, noRecipe: [], failed: [], sourceErrors: [] };

describe("runImportJob with a system-user token", () => {
  it("imports with the env token and never reads, refreshes or saves the stored token", async () => {
    const deps = {
      envToken: SUAT,
      readToken: vi.fn<ImportJobDeps["readToken"]>(async () => null),
      saveToken: vi.fn<ImportJobDeps["saveToken"]>(async () => {}),
      refreshToken: vi.fn<ImportJobDeps["refreshToken"]>(async () => ({ access_token: "x", expires_at: "y" })),
      runImport: vi.fn<ImportJobDeps["runImport"]>(async () => SUMMARY),
      recordRun: vi.fn<ImportJobDeps["recordRun"]>(async () => {}),
      warn: vi.fn<ImportJobDeps["warn"]>(() => {}),
      now: () => new Date("2026-12-18T00:00:00Z"),
    };
    await runImportJob(deps);
    expect(deps.runImport).toHaveBeenCalledWith(SUAT, { maxParses: CRON_MAX_PARSES });
    expect(deps.readToken).not.toHaveBeenCalled();
    expect(deps.refreshToken).not.toHaveBeenCalled();
    expect(deps.saveToken).not.toHaveBeenCalled();
    expect(deps.recordRun.mock.calls.map(([u]) => u.job)).not.toContain("token_refresh");
  });
});
