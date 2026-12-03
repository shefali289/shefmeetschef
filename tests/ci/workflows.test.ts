// @vitest-environment node
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/*
 * Task 4 slice E contract: GitHub Actions for the scheduled jobs, backups and Dependabot.
 *
 * .github/workflows/daily.yml
 *   on: schedule (one cron, once a day) and workflow_dispatch only. Top-level permissions
 *   contents: read, and no write permission anywhere.
 *   The secret and the site come in through env only, written exactly as
 *     CRON_SECRET: ${{ secrets.CRON_SECRET }}   and   SITE_URL: ${{ vars.SITE_URL }}
 *   and no `${{ ... }}` appears inside any `run:` script (no secret on a command line, no
 *   expression injection). The run scripts, run in order with bash -eo pipefail:
 *     - print a `::notice::` and exit 0 without calling curl when CRON_SECRET or SITE_URL is empty;
 *     - never call curl unless SITE_URL starts with https:// (a trailing slash is dropped);
 *     - POST "$SITE_URL/api/cron/import" with curl --fail (or -f / --fail-with-body), reading the
 *       response JSON from curl's stdout (or -o file), and call it again while "remaining" > 0, at
 *       most 3 times in all; then POST "$SITE_URL/api/cron/cleanup" once;
 *     - send the secret only as the header "Authorization: Bearer $CRON_SECRET", fed to curl on
 *       stdin (e.g. printf 'Authorization: Bearer %s\n' "$CRON_SECRET" | curl -H @- ...), so it is
 *       never in curl's argv, a URL, or the log;
 *     - fail the step when curl fails.
 *
 * .github/workflows/backup.yml
 *   on: schedule (nightly) and workflow_dispatch; permissions contents: read only.
 *   Installs postgresql-client-17 (the server is Postgres 17; pg_dump must not be older) and runs
 *   scripts/backup.sh with SUPABASE_DB_URL: ${{ secrets.SUPABASE_DB_URL }} and
 *   BACKUP_PASSPHRASE: ${{ secrets.BACKUP_PASSPHRASE }} in env (never in a run script).
 *   Exactly one actions/upload-artifact step, path a single `*.dump.gpg` glob, retention-days: 30,
 *   if-no-files-found: error. No cache of any kind and no other upload.
 *
 * .github/dependabot.yml
 *   version: 2; updates for npm and github-actions at directory "/", schedule interval weekly,
 *   each with a group whose update-types are minor and patch (majors stay separate PRs).
 *
 * vitest.config.mts includes tests/scripts/**\/*.test.ts (for the backup script test).
 */

const ROOT = resolve(__dirname, "../..");
const DAILY = join(ROOT, ".github/workflows/daily.yml");
const BACKUP = join(ROOT, ".github/workflows/backup.yml");
const DEPENDABOT = join(ROOT, ".github/dependabot.yml");

function read(path: string): string {
  expect(existsSync(path), `${path.replace(ROOT + "/", "")} exists`).toBe(true);
  return readFileSync(path, "utf8");
}

/** Lines with comments removed (a `#` at the start or after whitespace). */
function uncommented(yml: string): string {
  return yml
    .split("\n")
    .map((l) => l.replace(/(^|\s)#.*$/, ""))
    .join("\n");
}

/** The block under a top-level key such as "on:" or "permissions:" (until the next top-level key). */
function topBlock(yml: string, key: string): string | null {
  const lines = uncommented(yml).split("\n");
  const start = lines.findIndex((l) => new RegExp(`^["']?${key}["']?:`).test(l));
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^\S/.test(l));
  return [lines[start], ...(end === -1 ? rest : rest.slice(0, end))].join("\n");
}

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

/** The text of every step that uses the given action (from "- uses:" or "- name:" to the next step). */
function stepsUsing(yml: string, action: string): string[] {
  const lines = uncommented(yml).split("\n");
  const steps: string[] = [];
  let current: string[] | null = null;
  let indent = -1;
  for (const l of lines) {
    const m = /^(\s*)-\s+\S/.exec(l);
    if (m && (indent === -1 || m[1].length <= indent)) {
      if (current) steps.push(current.join("\n"));
      current = [l];
      indent = m[1].length;
    } else if (current) {
      if (/^\S/.test(l) || (l.trim() && l.length - l.trimStart().length < indent)) {
        steps.push(current.join("\n"));
        current = null;
        indent = -1;
      } else current.push(l);
    }
  }
  if (current) steps.push(current.join("\n"));
  return steps.filter((s) => new RegExp(`uses:\\s*${action.replace("/", "\\/")}@`).test(s));
}

function expectDailyScheduleAndDispatch(yml: string) {
  const on = topBlock(yml, "on");
  expect(on, "has an on: block").not.toBeNull();
  const crons = [...on!.matchAll(/-\s*cron:\s*["']([^"']+)["']/g)].map((m) => m[1].trim());
  expect(crons).toHaveLength(1);
  const [min, hour, dom, mon, dow] = crons[0].split(/\s+/);
  expect(min).toMatch(/^\d{1,2}$/);
  expect(hour).toMatch(/^\d{1,2}$/);
  expect([dom, mon, dow]).toEqual(["*", "*", "*"]);
  expect(on).toMatch(/^\s+workflow_dispatch:/m);
  // no other triggers (pull requests from forks must never reach these secrets)
  expect(on).not.toMatch(/pull_request|push:|workflow_run|issue|release/);
  const perms = topBlock(yml, "permissions");
  expect(perms, "has top-level permissions").not.toBeNull();
  expect(perms).toMatch(/^\s+contents:\s*read\s*$/m);
  expect(uncommented(yml)).not.toMatch(/:\s*write\b|write-all/);
}

/* ---------- a fake curl that records each call ---------- */

const temps: string[] = [];
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

const FAKE_CURL = `#!/usr/bin/env bash
dir="$FAKE_DIR"
n=$(( $(cat "$dir/count" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$dir/count"
printf '%s\\0' "$@" > "$dir/args.$n"
cat > "$dir/stdin.$n"
url=""; out=""; prev=""
for a in "$@"; do
  case "$a" in http://*|https://*) url="$a";; esac
  if [ "$prev" = "-o" ] || [ "$prev" = "--output" ]; then out="$a"; fi
  prev="$a"
done
body=""
case "$url" in
  */api/cron/import)
    i=$(( $(cat "$dir/imports" 2>/dev/null || echo 0) + 1 )); echo "$i" > "$dir/imports"
    rem=$(printf '%s' "$FAKE_REMAINING" | cut -d, -f"$i"); [ -z "$rem" ] && rem=0
    body="{\\"imported\\":1,\\"skipped\\":0,\\"remaining\\":$rem,\\"failed\\":0}";;
  */api/cron/cleanup) body='{"removed":3}';;
  *) echo "fake curl: unexpected url" >&2; exit 6;;
esac
if [ -n "$FAKE_FAIL" ]; then echo "curl: (22) The requested URL returned error: 401" >&2; exit 22; fi
if [ -n "$out" ] && [ "$out" != "-" ]; then printf '%s' "$body" > "$out"; else printf '%s' "$body"; fi
`;

type CurlCall = { args: string[]; stdin: string };
type DailyRun = { status: number | null; stdout: string; stderr: string; calls: CurlCall[] };

function runDaily(env: Record<string, string>): DailyRun {
  const scripts = runScripts(read(DAILY));
  expect(scripts.length, "daily.yml has run steps").toBeGreaterThan(0);
  const dir = mkdtempSync(join(tmpdir(), "daily-"));
  temps.push(dir);
  const bin = join(dir, "bin");
  const fake = join(dir, "fake");
  const work = join(dir, "work");
  for (const d of [bin, fake, work]) mkdirSync(d);
  writeFileSync(join(bin, "curl"), FAKE_CURL);
  chmodSync(join(bin, "curl"), 0o755);
  const script = join(dir, "steps.sh");
  writeFileSync(script, scripts.join("\n"));
  for (const f of ["summary", "output", "env"]) writeFileSync(join(dir, f), "");
  const res = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], {
    cwd: work,
    input: "",
    encoding: "utf8",
    timeout: 20000,
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: work,
      FAKE_DIR: fake,
      GITHUB_STEP_SUMMARY: join(dir, "summary"),
      GITHUB_OUTPUT: join(dir, "output"),
      GITHUB_ENV: join(dir, "env"),
      ...env,
    } as unknown as NodeJS.ProcessEnv,
  });
  const count = Number(existsSync(join(fake, "count")) ? readFileSync(join(fake, "count"), "utf8").trim() : 0);
  const calls: CurlCall[] = [];
  for (let i = 1; i <= count; i++) {
    calls.push({
      args: readFileSync(join(fake, `args.${i}`), "utf8").split("\0").slice(0, -1),
      stdin: readFileSync(join(fake, `stdin.${i}`), "utf8"),
    });
  }
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "", calls };
}

const SECRET = "c0ffee-cron-secret-0123456789abcdefXYZ";
const SITE = "https://shefmeetschef.netlify.app";
const urlOf = (c: CurlCall) => c.args.find((a) => /^https?:\/\//.test(a)) ?? "";
const usesFail = (c: CurlCall) => c.args.some((a) => a === "--fail" || a === "--fail-with-body" || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a));
const usesPost = (c: CurlCall) =>
  c.args.some((a, i) => ((a === "-X" || a === "--request") && c.args[i + 1] === "POST") || a === "-XPOST" || a === "--request=POST") ||
  c.args.some((a) => ["-d", "--data", "--data-raw", "--data-binary", "--json"].includes(a) || /^--data(-raw|-binary)?=/.test(a));

describe("daily.yml", () => {
  it("runs on a daily schedule and workflow_dispatch with permissions contents read", () => {
    expectDailyScheduleAndDispatch(read(DAILY));
  });

  it("sends CRON_SECRET only in the Authorization header, from secrets via env, to vars.SITE_URL over https", () => {
    const yml = read(DAILY);
    const lines = uncommented(yml).split("\n");
    // the only places secrets and vars appear are the two env lines
    const secretLines = lines.filter((l) => /secrets\./.test(l));
    expect(secretLines.length).toBeGreaterThan(0);
    for (const l of secretLines) expect(l).toMatch(/^\s+CRON_SECRET:\s*\$\{\{\s*secrets\.CRON_SECRET\s*\}\}\s*$/);
    const varLines = lines.filter((l) => /vars\./.test(l));
    expect(varLines.length).toBeGreaterThan(0);
    for (const l of varLines) expect(l).toMatch(/^\s+SITE_URL:\s*\$\{\{\s*vars\.SITE_URL\s*\}\}\s*$/);
    for (const s of runScripts(yml)) expect(s).not.toMatch(/\$\{\{/);

    const run = runDaily({ CRON_SECRET: SECRET, SITE_URL: SITE, FAKE_REMAINING: "0" });
    expect(run.status).toBe(0);
    expect(run.calls.length).toBeGreaterThan(0);
    for (const c of run.calls) {
      // never in argv (visible in the process list and in curl's own errors), never in the url
      expect(c.args.join(" ")).not.toContain(SECRET);
      expect(urlOf(c).startsWith(`${SITE}/api/cron/`)).toBe(true);
      // the header comes in on stdin
      expect(c.stdin).toMatch(new RegExp(`Authorization: Bearer ${SECRET}(\\r?\\n|"|$)`));
      expect(c.stdin.split(SECRET).length - 1).toBe(1);
    }
    expect(run.stdout + run.stderr).not.toContain(SECRET);

    // a trailing slash on SITE_URL is fine
    const slash = runDaily({ CRON_SECRET: SECRET, SITE_URL: `${SITE}/`, FAKE_REMAINING: "0" });
    expect(slash.status).toBe(0);
    for (const c of slash.calls) expect(urlOf(c)).not.toMatch(/\/\/api\//);

    // never sent over plain http, or to something that is not a URL
    for (const bad of ["http://shefmeetschef.netlify.app", "shefmeetschef.netlify.app", "ftp://x"]) {
      const r = runDaily({ CRON_SECRET: SECRET, SITE_URL: bad, FAKE_REMAINING: "0" });
      expect({ bad, calls: r.calls.length }).toEqual({ bad, calls: 0 });
      expect(r.stdout + r.stderr).not.toContain(SECRET);
    }
  });

  it("skips with a notice when CRON_SECRET or SITE_URL is not set", () => {
    for (const env of [
      { CRON_SECRET: "", SITE_URL: SITE },
      { CRON_SECRET: SECRET, SITE_URL: "" },
      { CRON_SECRET: "", SITE_URL: "" },
    ]) {
      const r = runDaily({ ...env, FAKE_REMAINING: "0" });
      expect({ env, status: r.status, calls: r.calls.length }).toEqual({ env, status: 0, calls: 0 });
      expect(r.stdout).toMatch(/::notice/);
      expect(r.stdout + r.stderr).not.toContain(SECRET);
    }
  });

  it("calls import while remaining > 0, at most 3 times, then cleanup, with curl --fail", () => {
    const cases: [string, number][] = [
      ["0", 1],
      ["4,0", 2],
      ["2,1,0", 3],
      ["9,9,9,9,9", 3],
    ];
    for (const [remaining, imports] of cases) {
      const r = runDaily({ CRON_SECRET: SECRET, SITE_URL: SITE, FAKE_REMAINING: remaining });
      expect({ remaining, status: r.status }).toEqual({ remaining, status: 0 });
      const urls = r.calls.map(urlOf);
      expect({ remaining, urls }).toEqual({
        remaining,
        urls: [...Array(imports).fill(`${SITE}/api/cron/import`), `${SITE}/api/cron/cleanup`],
      });
      for (const c of r.calls) {
        expect({ args: c.args, fail: usesFail(c) }).toEqual({ args: c.args, fail: true });
        expect({ args: c.args, post: usesPost(c) }).toEqual({ args: c.args, post: true });
      }
    }

    // a failing call fails the workflow
    const failing = runDaily({ CRON_SECRET: SECRET, SITE_URL: SITE, FAKE_REMAINING: "0", FAKE_FAIL: "1" });
    expect(failing.status).not.toBe(0);
    expect(failing.stdout + failing.stderr).not.toContain(SECRET);
  });
});

describe("backup.yml", () => {
  it("nightly schedule and workflow_dispatch with permissions contents read", () => {
    expectDailyScheduleAndDispatch(read(BACKUP));
  });

  it("installs postgresql-client-17 and runs scripts/backup.sh with SUPABASE_DB_URL and BACKUP_PASSPHRASE from secrets", () => {
    const yml = read(BACKUP);
    const scripts = runScripts(yml);
    expect(scripts.some((s) => /apt(-get)?\s+install[^\n]*postgresql-client-17\b/.test(s))).toBe(true);
    expect(scripts.some((s) => /(^|\s|\/)(bash\s+)?(\.\/)?scripts\/backup\.sh\b/m.test(s))).toBe(true);
    const lines = uncommented(yml).split("\n");
    const secretLines = lines.filter((l) => /secrets\./.test(l));
    expect(secretLines.some((l) => /^\s+SUPABASE_DB_URL:\s*\$\{\{\s*secrets\.SUPABASE_DB_URL\s*\}\}\s*$/.test(l))).toBe(true);
    expect(secretLines.some((l) => /^\s+BACKUP_PASSPHRASE:\s*\$\{\{\s*secrets\.BACKUP_PASSPHRASE\s*\}\}\s*$/.test(l))).toBe(true);
    for (const l of secretLines) {
      expect(l).toMatch(/^\s+(SUPABASE_DB_URL|BACKUP_PASSPHRASE):\s*\$\{\{\s*secrets\.(SUPABASE_DB_URL|BACKUP_PASSPHRASE)\s*\}\}\s*$/);
    }
    // the run scripts never touch the secrets themselves: backup.sh reads them from env
    for (const s of scripts) {
      expect(s).not.toMatch(/\$\{\{/);
      expect(s).not.toMatch(/\$\{?(SUPABASE_DB_URL|BACKUP_PASSPHRASE)\b/);
      expect(s).not.toMatch(/set\s+-[a-z]*x|bash\s+-[a-z]*x/);
    }
  });

  it("uploads only *.dump.gpg with retention-days 30 and if-no-files-found error", () => {
    const yml = read(BACKUP);
    const uploads = stepsUsing(yml, "actions/upload-artifact");
    expect(uploads).toHaveLength(1);
    const step = uploads[0];
    const pathLines = step.split("\n").filter((l) => /^\s+path:/.test(l));
    expect(pathLines).toHaveLength(1);
    const path = pathLines[0].replace(/^\s+path:\s*/, "").replace(/^["']|["']$/g, "").trim();
    expect(path).toMatch(/^[\w./-]*\*\.dump\.gpg$/);
    expect(step).toMatch(/^\s+retention-days:\s*["']?30["']?\s*$/m);
    expect(step).toMatch(/^\s+if-no-files-found:\s*["']?error["']?\s*$/m);
  });

  it("never uploads or caches any other path", () => {
    const yml = uncommented(read(BACKUP));
    expect(yml.match(/uses:\s*actions\/upload-artifact@/g) ?? []).toHaveLength(1);
    expect(yml).not.toMatch(/actions\/cache@|upload-pages-artifact|^\s+cache:/m);
    expect(yml).not.toMatch(/git\s+push|gh\s+release|gh\s+api|aws\s+s3|rclone|curl[^\n]*(-T|--upload-file|-F|--form)\s/);
    // the one path is a single line, with no extra globs or negations
    const step = stepsUsing(yml, "actions/upload-artifact")[0] ?? "";
    expect(step).not.toMatch(/path:\s*[|>]/);
  });
});

describe("dependabot.yml", () => {
  it("npm and github-actions weekly with grouped minor and patch updates", () => {
    const yml = uncommented(read(DEPENDABOT));
    expect(yml).toMatch(/^version:\s*2\s*$/m);
    const entries = yml.split(/\n\s*-\s+package-ecosystem:\s*/).slice(1);
    const byEcosystem = new Map(entries.map((e) => [e.split("\n")[0].replace(/["']/g, "").trim(), e]));
    expect([...byEcosystem.keys()].sort()).toEqual(["github-actions", "npm"]);
    for (const [eco, block] of byEcosystem) {
      expect({ eco, dir: /directory:\s*["']?\/["']?\s*$/m.test(block) }).toEqual({ eco, dir: true });
      expect({ eco, weekly: /interval:\s*["']?weekly["']?\s*$/m.test(block) }).toEqual({ eco, weekly: true });
      expect({ eco, groups: /^\s+groups:\s*$/m.test(block) }).toEqual({ eco, groups: true });
      const types = /update-types:\s*(\[[^\]]*\]|(?:\n\s+-\s*["']?[\w-]+["']?)+)/.exec(block)?.[1] ?? "";
      const list = [...types.matchAll(/["']?(major|minor|patch)["']?/g)].map((m) => m[1]).sort();
      expect({ eco, list }).toEqual({ eco, list: ["minor", "patch"] });
    }
  });
});

describe("vitest config", () => {
  it("includes the backup script tests", () => {
    expect(read(join(ROOT, "vitest.config.mts"))).toContain("tests/scripts/**/*.test.ts");
    expect(existsSync(join(ROOT, "tests/scripts/backup.test.ts"))).toBe(true);
    expect(readdirSync(join(ROOT, "tests/scripts")).some((f) => f.endsWith(".test.ts"))).toBe(true);
  });
});
