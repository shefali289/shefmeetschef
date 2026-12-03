// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Task 4 review (nit 11): the lighthouse job in .github/workflows/ci.yml has timeout-minutes at job
 * level, at most 20, so a hung server or Chrome cannot burn Actions minutes for 6 hours.
 */

const CI = resolve(__dirname, "../../.github/workflows/ci.yml");

function job(name: string): string[] {
  const lines = readFileSync(CI, "utf8").split("\n");
  const start = lines.findIndex((l) => new RegExp(`^  ${name}:\\s*$`).test(l));
  expect(start, `ci.yml has a ${name} job`).toBeGreaterThanOrEqual(0);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^  \S/.test(l) || /^\S/.test(l));
  return end === -1 ? rest : rest.slice(0, end);
}

describe("Lighthouse CI job (review)", () => {
  it("has a job-level timeout-minutes of at most 20", () => {
    // job-level keys are indented four spaces
    const line = job("lighthouse").find((l) => /^    timeout-minutes:/.test(l));
    expect(line, "lighthouse job has timeout-minutes").toBeDefined();
    const minutes = Number(/timeout-minutes:\s*(\d+)/.exec(line!)?.[1]);
    expect(minutes).toBeGreaterThan(0);
    expect(minutes).toBeLessThanOrEqual(20);
  });
});
