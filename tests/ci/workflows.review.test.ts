// @vitest-environment node
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/*
 * Task 4 slice E review additions (workflows.test.ts is unchanged):
 * - daily.yml: when the import call fails, the cleanup call still runs, and the step still exits
 *   non-zero so the failure shows on GitHub.
 * - backup.yml and daily.yml: every `uses:` is pinned to a full 40-character commit SHA with the
 *   version as a comment (`uses: actions/checkout@<sha> # v4.2.2`), and every actions/checkout step
 *   sets `persist-credentials: false` (the job never pushes, so the token is not left in .git).
 *   The SHAs must be the real commits of those tags (the reviewer checks them on GitHub; this test
 *   checks the shape).
 */

const ROOT = resolve(__dirname, "../..");
const DAILY = join(ROOT, ".github/workflows/daily.yml");
const BACKUP = join(ROOT, ".github/workflows/backup.yml");

const read = (p: string) => readFileSync(p, "utf8");

/** Every `run:` script in file order (literal blocks dedented, single lines as they are). */
function runScripts(yml: string): string[] {
  const lines = yml.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(-\s+)?run:\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const keyIndent = m[1].length + (m[2]?.length ?? 0);
    const rest = m[3].trim();
    if (/^[|>][-+]?$/.test(rest)) {
      const body: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        const l = lines[j];
        if (l.trim() === "") {
          body.push("");
          continue;
        }
        if (l.length - l.trimStart().length <= keyIndent) break;
        body.push(l);
      }
      const indent = Math.min(...body.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
      out.push(body.map((l) => l.slice(indent)).join("\n"));
    } else {
      out.push(rest);
    }
  }
  return out;
}

/** Each step under `steps:` as text, from its "- " line to the next step (or the end of the list). */
function steps(yml: string): string[] {
  const lines = yml.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*steps:\s*$/.test(lines[i])) continue;
    const first = lines.slice(i + 1).find((l) => l.trim());
    if (!first) continue;
    const indent = first.length - first.trimStart().length;
    let cur: string[] | null = null;
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j];
      const ind = l.length - l.trimStart().length;
      if (l.trim() && ind < indent) break;
      if (ind === indent && /^\s*-\s/.test(l)) {
        if (cur) out.push(cur.join("\n"));
        cur = [l];
      } else if (cur) cur.push(l);
    }
    if (cur) out.push(cur.join("\n"));
  }
  return out;
}

const temps: string[] = [];
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

/** A fake curl: records each call; FAKE_FAIL_IMPORT makes only import calls fail (exit 22). */
const FAKE_CURL = `#!/usr/bin/env bash
dir="$FAKE_DIR"
n=$(( $(cat "$dir/count" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$dir/count"
cat > /dev/null
url=""; out=""; prev=""
for a in "$@"; do
  case "$a" in http://*|https://*) url="$a";; esac
  if [ "$prev" = "-o" ] || [ "$prev" = "--output" ]; then out="$a"; fi
  prev="$a"
done
printf '%s\\n' "$url" >> "$dir/urls"
body=""
case "$url" in
  */api/cron/import)
    if [ -n "\${FAKE_FAIL_IMPORT:-}" ]; then echo "curl: (22) The requested URL returned error: 500" >&2; exit 22; fi
    body='{"imported":0,"skipped":0,"remaining":0,"failed":0}';;
  */api/cron/cleanup)
    if [ -n "\${FAKE_FAIL_CLEANUP:-}" ]; then echo "curl: (22) The requested URL returned error: 500" >&2; exit 22; fi
    body='{"removed":3}';;
  *) exit 6;;
esac
if [ -n "$out" ] && [ "$out" != "-" ]; then printf '%s' "$body" > "$out"; else printf '%s' "$body"; fi
`;

function runDaily(env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "daily-review-"));
  temps.push(dir);
  const bin = join(dir, "bin");
  const fake = join(dir, "fake");
  const work = join(dir, "work");
  for (const d of [bin, fake, work]) mkdirSync(d);
  writeFileSync(join(bin, "curl"), FAKE_CURL);
  chmodSync(join(bin, "curl"), 0o755);
  const script = join(dir, "steps.sh");
  writeFileSync(script, runScripts(read(DAILY)).join("\n"));
  const res = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], {
    cwd: work,
    input: "",
    encoding: "utf8",
    timeout: 20000,
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: work, FAKE_DIR: fake, ...env } as unknown as NodeJS.ProcessEnv,
  });
  const urls = existsSync(join(fake, "urls")) ? read(join(fake, "urls")).trim().split("\n").filter(Boolean) : [];
  return { status: res.status, output: `${res.stdout ?? ""}${res.stderr ?? ""}`, urls };
}

const SECRET = "c0ffee-cron-secret-0123456789abcdefXYZ";
const SITE = "https://shefmeetschef.netlify.app";

describe("daily.yml (task 4 review)", () => {
  it("when the import call fails, cleanup still runs and the step still fails", () => {
    const r = runDaily({ CRON_SECRET: SECRET, SITE_URL: SITE, FAKE_FAIL_IMPORT: "1" });
    expect(r.urls).toContain(`${SITE}/api/cron/import`);
    expect(r.urls[r.urls.length - 1]).toBe(`${SITE}/api/cron/cleanup`);
    // the failed import is not retried as if posts remained
    expect(r.urls.filter((u) => u.endsWith("/api/cron/import"))).toHaveLength(1);
    expect(r.status).not.toBe(0);
    expect(r.output).not.toContain(SECRET);

    // a failing cleanup fails the step too
    const c = runDaily({ CRON_SECRET: SECRET, SITE_URL: SITE, FAKE_FAIL_CLEANUP: "1" });
    expect(c.urls[c.urls.length - 1]).toBe(`${SITE}/api/cron/cleanup`);
    expect(c.status).not.toBe(0);

    // and all good is still exit 0
    const ok = runDaily({ CRON_SECRET: SECRET, SITE_URL: SITE });
    expect(ok.status).toBe(0);
    expect(ok.urls).toEqual([`${SITE}/api/cron/import`, `${SITE}/api/cron/cleanup`]);
  });
});

describe("pinned actions (task 4 review)", () => {
  for (const [name, path] of [
    ["backup.yml", BACKUP],
    ["daily.yml", DAILY],
  ] as const) {
    it(`${name}: every action is pinned to a full commit SHA with a version comment`, () => {
      const uses = read(path)
        .split("\n")
        .filter((l) => /^\s*-?\s*uses:/.test(l));
      for (const l of uses) {
        expect({ line: l.trim(), pinned: /uses:\s*[\w.-]+\/[\w./-]+@[0-9a-f]{40}\s+#\s*v\d+(\.\d+){0,2}\s*$/.test(l) }).toEqual({
          line: l.trim(),
          pinned: true,
        });
      }
    });

    it(`${name}: actions/checkout never keeps the GitHub token (persist-credentials: false)`, () => {
      const checkouts = steps(read(path)).filter((s) => /uses:\s*actions\/checkout@/.test(s));
      for (const s of checkouts) {
        expect({ step: s.split("\n")[0].trim(), ok: /^\s+persist-credentials:\s*["']?false["']?\s*$/m.test(s) }).toEqual({
          step: s.split("\n")[0].trim(),
          ok: true,
        });
      }
    });
  }

  it("backup.yml still checks out the repo (for scripts/backup.sh) and uploads with a pinned upload-artifact", () => {
    const yml = read(BACKUP);
    expect(yml).toMatch(/uses:\s*actions\/checkout@[0-9a-f]{40}\s+#\s*v\d/);
    expect(yml).toMatch(/uses:\s*actions\/upload-artifact@[0-9a-f]{40}\s+#\s*v\d/);
  });
});
