// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Contract (task 4 slice B): Lighthouse CI.
 * - lighthouserc.json (repo root): ci.collect.url covers /, /recipes/masala-chai and /recipes on the
 *   local production build; ci.assert.assertions has categories:accessibility >= 0.95,
 *   categories:seo >= 0.95 and categories:best-practices >= 0.90, each at "error" level;
 *   ci.upload.target is "filesystem" (never temporary-public-storage or an LHCI server).
 * - .github/workflows/ci.yml has a `lighthouse` job that builds the site and runs `lhci autorun`
 *   with no secrets and no Supabase keys (it checks the static sample site), then uploads the
 *   filesystem reports with actions/upload-artifact.
 * - package.json has @lhci/cli as a dev dependency.
 */

const ROOT = resolve(__dirname, "../..");
const RC = resolve(ROOT, "lighthouserc.json");
const CI = resolve(ROOT, ".github/workflows/ci.yml");

type Assertion = [string, { minScore?: number }] | string;
type Rc = {
  ci?: {
    collect?: { url?: string[]; startServerCommand?: string; staticDistDir?: string };
    assert?: { assertions?: Record<string, Assertion>; preset?: string };
    upload?: { target?: string; outputDir?: string; serverBaseUrl?: string };
  };
};

function rc(): Rc {
  expect(existsSync(RC), "lighthouserc.json exists at the repo root").toBe(true);
  return JSON.parse(readFileSync(RC, "utf8")) as Rc;
}

/** The text of one job in ci.yml: from "  <name>:" to the next two-space-indented key. */
function job(name: string): string {
  const lines = readFileSync(CI, "utf8").split("\n");
  const start = lines.findIndex((l) => new RegExp(`^  ${name}:\\s*$`).test(l));
  expect(start, `ci.yml has a ${name} job`).toBeGreaterThanOrEqual(0);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^  \S/.test(l) || /^\S/.test(l));
  return [lines[start], ...(end === -1 ? rest : rest.slice(0, end))].join("\n");
}

describe("Lighthouse CI", () => {
  it("lighthouserc asserts accessibility >= 0.95, seo >= 0.95 and best-practices >= 0.90 as errors", () => {
    const assertions = rc().ci?.assert?.assertions ?? {};
    const expected: [string, number][] = [
      ["categories:accessibility", 0.95],
      ["categories:seo", 0.95],
      ["categories:best-practices", 0.9],
    ];
    for (const [key, min] of expected) {
      const a = assertions[key];
      expect(Array.isArray(a), `${key} is [level, options]`).toBe(true);
      const [level, options] = a as [string, { minScore?: number }];
      expect({ key, level }).toEqual({ key, level: "error" });
      expect(options?.minScore, key).toBeGreaterThanOrEqual(min);
      expect(options?.minScore, key).toBeLessThanOrEqual(1);
    }
  });

  it("it checks /, /recipes/masala-chai and /recipes", () => {
    const urls = rc().ci?.collect?.url ?? [];
    const paths = urls.map((u) => {
      const parsed = new URL(u);
      // the local production build, never the live site
      expect(["localhost", "127.0.0.1"]).toContain(parsed.hostname);
      return parsed.pathname.replace(/(.)\/+$/, "$1");
    });
    expect(paths).toEqual(expect.arrayContaining(["/", "/recipes/masala-chai", "/recipes"]));
  });

  it("ci.yml has a lighthouse job that builds and runs lhci autorun with no secrets", () => {
    const text = job("lighthouse");
    expect(text).toMatch(/runs-on:\s*ubuntu-latest/);
    expect(text).toMatch(/npm ci/);
    expect(text).toMatch(/npm run build|next build/);
    expect(text).toMatch(/lhci autorun|@lhci\/cli(@[\w.^~-]+)? autorun/);
    // no secrets of any kind, and no Supabase keys: it checks the static sample site
    expect(text).not.toMatch(/secrets\./);
    expect(text).not.toMatch(/GITHUB_TOKEN|LHCI_GITHUB_APP_TOKEN|LHCI_TOKEN|SUPABASE|GEMINI|SERVICE_ROLE/);
    // the workflow stays read-only
    const whole = readFileSync(CI, "utf8");
    expect(whole).toMatch(/^permissions:\s*\n\s+contents:\s*read\s*$/m);
    expect(text).not.toMatch(/:\s*write\b/);

    const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as { devDependencies?: Record<string, string> };
    expect(Object.keys(pkg.devDependencies ?? {})).toContain("@lhci/cli");
  });

  it("reports go to the filesystem and are uploaded as an artifact, not to public storage", () => {
    const upload = rc().ci?.upload ?? {};
    expect(upload.target).toBe("filesystem");
    expect(upload.outputDir, "upload.outputDir is set").toBeTruthy();
    expect(upload.serverBaseUrl).toBeUndefined();
    expect(readFileSync(RC, "utf8")).not.toMatch(/temporary-public-storage/);

    const text = job("lighthouse");
    expect(text).not.toMatch(/temporary-public-storage/);
    expect(text).toMatch(/uses:\s*actions\/upload-artifact@v\d+/);
    // the artifact holds the filesystem reports
    const outputDir = String(upload.outputDir).replace(/^\.\//, "").replace(/\/+$/, "");
    expect(text).toContain(outputDir);
    // reports are uploaded even when an assertion fails, so the failure can be read
    expect(text).toMatch(/if:\s*(\$\{\{\s*)?(always|failure)\(\)/);
  });
});
