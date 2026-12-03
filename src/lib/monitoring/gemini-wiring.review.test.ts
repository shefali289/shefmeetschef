// @vitest-environment node
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Task 4 review (nit 8): the Gemini wiring guard also walks src/lib/cron (the daily import job
 * calls parseCaption outside src/app). Every parseCaption, askShef and moderateRemix call there
 * passes `fetch: geminiFetch` imported from @/lib/monitoring/gemini-usage.
 */

const ROOT = resolve(__dirname, "../../..");
const CRON = join(ROOT, "src/lib/cron");

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}
const rel = (f: string) => relative(ROOT, f).split("\\").join("/");

function calls(src: string, name: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`(?<![\\w.])${name}\\s*\\(`, "g");
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (/function\s+$/.test(src.slice(Math.max(0, m.index - 20), m.index))) continue;
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < src.length && depth > 0; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")") depth--;
    }
    out.push(src.slice(m.index + m[0].length, i - 1));
  }
  return out;
}

const BARE_FETCH = /(?:[{,]\s*fetch\s*(?=[,}])|\bfetch\s*:\s*(?:globalThis\.|window\.)?fetch\b)/;
const GEMINI_FETCH = /\bfetch\s*:\s*geminiFetch\b/;
const IMPORTS_GEMINI_FETCH = /import\s*\{[^}]*\bgeminiFetch\b[^}]*\}\s*from\s*["']@\/lib\/monitoring\/gemini-usage["']/;

describe("Gemini wiring in src/lib/cron (review)", () => {
  it("every Gemini call in src/lib/cron passes geminiFetch", () => {
    const found: { file: string; args: string }[] = [];
    for (const f of walk(CRON)) {
      const src = readFileSync(f, "utf8");
      for (const fn of ["parseCaption", "askShef", "moderateRemix"]) {
        for (const args of calls(src, fn)) found.push({ file: rel(f), args: args.replace(/\s+/g, " ") });
      }
    }
    // the cron import job is seen
    expect(found.map((c) => c.file)).toContain("src/lib/cron/import-job.ts");
    expect(found.filter((c) => !GEMINI_FETCH.test(c.args) || BARE_FETCH.test(c.args))).toEqual([]);
    const missingImport = [...new Set(found.map((c) => c.file))].filter(
      (file) => !IMPORTS_GEMINI_FETCH.test(readFileSync(join(ROOT, file), "utf8")),
    );
    expect(missingImport).toEqual([]);
  });
});
