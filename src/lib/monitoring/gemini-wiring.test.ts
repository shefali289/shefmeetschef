// @vitest-environment node
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Task 4 slice D guard: every call to parseCaption, askShef and moderateRemix in src/app (server
 * actions, and the cron routes of slice E) passes `fetch: geminiFetch`, imported from
 * @/lib/monitoring/gemini-usage, so every Gemini call is counted. A bare `fetch` (shorthand
 * `{ apiKey, fetch }` or `fetch: fetch` / `fetch: globalThis.fetch`) is refused.
 */

const ROOT = resolve(__dirname, "../../..");
const APP = join(ROOT, "src/app");

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}
const rel = (f: string) => relative(ROOT, f).split("\\").join("/");

/** Every `name(` call (not the import or a definition) with its argument text, matched to the closing paren. */
function calls(src: string, name: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`(?<![\\w.])${name}\\s*\\(`, "g");
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const before = src.slice(Math.max(0, m.index - 20), m.index);
    if (/function\s+$/.test(before)) continue;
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

describe("Gemini wiring", () => {
  it("the guard patterns tell geminiFetch from the global fetch", () => {
    expect(BARE_FETCH.test(`caption, { apiKey, fetch }`)).toBe(true);
    expect(BARE_FETCH.test(`caption, { apiKey: k, fetch: fetch }`)).toBe(true);
    expect(BARE_FETCH.test(`caption, { fetch, apiKey }`)).toBe(true);
    expect(BARE_FETCH.test(`caption, { apiKey, fetch: globalThis.fetch }`)).toBe(true);
    expect(BARE_FETCH.test(`caption, { apiKey, fetch: geminiFetch }`)).toBe(false);
    expect(GEMINI_FETCH.test(`caption, { apiKey, fetch: geminiFetch }`)).toBe(true);
    expect(calls(`const a = parseCaption(text, { apiKey, fetch: f(x) }); parseCaption (y, z)`, "parseCaption")).toEqual([
      "text, { apiKey, fetch: f(x) }",
      "y, z",
    ]);
  });

  it("every call to parseCaption, askShef and moderateRemix in src/app passes geminiFetch, never the global fetch", () => {
    const found: { file: string; fn: string; args: string }[] = [];
    for (const f of walk(APP)) {
      const src = readFileSync(f, "utf8");
      for (const fn of ["parseCaption", "askShef", "moderateRemix"]) {
        for (const args of calls(src, fn)) found.push({ file: rel(f), fn, args: args.replace(/\s+/g, " ") });
      }
    }
    // the four server actions that call Gemini today are all seen
    for (const file of [
      "src/app/admin/actions.ts",
      "src/app/add-reel/actions.ts",
      "src/app/recipes/[slug]/actions.ts",
      "src/app/recipes/[slug]/remix/actions.ts",
    ]) {
      expect(found.map((c) => c.file)).toContain(file);
    }

    const offenders = found.filter((c) => !GEMINI_FETCH.test(c.args) || BARE_FETCH.test(c.args));
    expect(offenders).toEqual([]);

    // and each of those files imports geminiFetch from the monitoring module
    const missingImport = [...new Set(found.map((c) => c.file))].filter(
      (file) => !IMPORTS_GEMINI_FETCH.test(readFileSync(join(ROOT, file), "utf8")),
    );
    expect(missingImport).toEqual([]);
  });
});
