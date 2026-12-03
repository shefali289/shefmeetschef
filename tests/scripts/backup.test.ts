// @vitest-environment node
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/*
 * Task 4 slice E contract: scripts/backup.sh, run nightly by .github/workflows/backup.yml.
 *   Env in: SUPABASE_DB_URL (Session pooler URI, holds the DB password), BACKUP_PASSPHRASE
 *   (32+ characters), BACKUP_DIR (optional, default "backups", relative to the working directory).
 *   - Refuses (non-zero exit, nothing written, pg_dump never started) when SUPABASE_DB_URL is
 *     empty or BACKUP_PASSPHRASE is empty or shorter than 32 characters.
 *   - set -euo pipefail. pg_dump writes to stdout only (no -f/--file), piped straight into
 *     gpg --batch --symmetric --cipher-algo AES256 (with --pinentry-mode loopback), which writes
 *     the one output file $BACKUP_DIR/<name>.dump.gpg. The plaintext dump never touches the disk.
 *   - gpg reads the passphrase from a file descriptor (--passphrase-fd N fed by printf through a
 *     pipe or process substitution), never --passphrase on the command line, never a file.
 *   - A pg_dump (or gpg) failure fails the script and leaves no .dump.gpg (partial output removed).
 *   - Never prints the passphrase or the database URL, and never uses set -x.
 * This test runs the real script with a fake pg_dump and a gpg wrapper (logs its argv, then runs
 * the real gpg) first on PATH. It is skipped, with the reason printed, only when gpg is missing.
 */

const ROOT = resolve(__dirname, "../..");
const SCRIPT = join(ROOT, "scripts/backup.sh");
const REAL_GPG = spawnSync("bash", ["-c", "command -v gpg"], { encoding: "utf8" }).stdout.trim();
if (!REAL_GPG) console.warn("tests/scripts/backup.test.ts skipped: gpg is not installed on this machine");

const PASS = "correct-horse-battery-staple-0123456789"; // 39 characters
const DB_PASSWORD = "Sup3rS3cretDbPa55word";
const DB_URL = `postgresql://postgres.abcdefghijkl:${DB_PASSWORD}@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres`;

const FAKE_PG_DUMP = `#!/usr/bin/env bash
printf '%s\\0' "$@" > "$FAKE_DIR/pg_dump.args"
printf '%s' "\${PGDATABASE:-}" > "$FAKE_DIR/pg_dump.pgdatabase"
if [ ! -p /dev/stdout ]; then echo "fake pg_dump: stdout is not a pipe" >&2; exit 97; fi
printf 'PGDMP\\001\\016\\000'
for i in $(seq 1 200); do printf '%s line %d\\n' "$FAKE_MARKER" "$i"; done
if [ -n "\${FAKE_PGDUMP_FAIL:-}" ]; then echo "pg_dump: error: connection to server failed" >&2; exit 1; fi
exit 0
`;

const gpgShim = (real: string) => `#!/usr/bin/env bash
n=$(( $(cat "$FAKE_DIR/gpg.count" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$FAKE_DIR/gpg.count"
printf '%s\\0' "$@" > "$FAKE_DIR/gpg.args.$n"
exec "${real}" "$@"
`;

function expectedDump(marker: string): Buffer {
  const lines = Array.from({ length: 200 }, (_, i) => `${marker} line ${i + 1}\n`).join("");
  return Buffer.concat([Buffer.from([0x50, 0x47, 0x44, 0x4d, 0x50, 0x01, 0x0e, 0x00]), Buffer.from(lines)]);
}

const temps: string[] = [];
afterEach(() => {
  while (temps.length) {
    const dir = temps.pop()!;
    for (const home of ["gnupg", "gnupg-check"]) {
      if (existsSync(join(dir, home))) spawnSync("gpgconf", ["--homedir", join(dir, home), "--kill", "all"]);
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Every file under dir, as paths relative to dir. */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) return filesUnder(p).map((f) => join(name, f));
    return st.isFile() ? [name] : [];
  });
}

type Run = {
  status: number | null;
  output: string;
  root: string;
  work: string;
  outDir: string;
  marker: string;
  pgDumpRan: boolean;
  pgDumpArgs: string[];
  pgDatabase: string;
  gpgCalls: string[][];
};

function runBackup(env: Record<string, string | undefined>): Run {
  const root = mkdtempSync(join(tmpdir(), "backup-"));
  temps.push(root);
  const bin = join(root, "bin");
  const fake = join(root, "fake");
  const work = join(root, "work");
  const tmp = join(root, "tmp");
  const gnupg = join(root, "gnupg");
  for (const d of [bin, fake, work, tmp, gnupg]) mkdirSync(d, { mode: 0o700 });
  writeFileSync(join(bin, "pg_dump"), FAKE_PG_DUMP);
  writeFileSync(join(bin, "gpg"), gpgShim(REAL_GPG));
  chmodSync(join(bin, "pg_dump"), 0o755);
  chmodSync(join(bin, "gpg"), 0o755);
  const marker = `PLAINTEXT-${randomBytes(12).toString("hex")}`;

  const fullEnv: Record<string, string> = {
    PATH: `${bin}:${process.env.PATH}`,
    HOME: join(root, "home-unused"),
    GNUPGHOME: gnupg,
    TMPDIR: tmp,
    FAKE_DIR: fake,
    FAKE_MARKER: marker,
    BACKUP_DIR: "backups",
  };
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete fullEnv[k];
    else fullEnv[k] = v;
  }
  const res = spawnSync("bash", [SCRIPT], { cwd: work, env: fullEnv as unknown as NodeJS.ProcessEnv, input: "", encoding: "utf8", timeout: 30000 });

  const gpgCount = Number(existsSync(join(fake, "gpg.count")) ? readFileSync(join(fake, "gpg.count"), "utf8").trim() : 0);
  const gpgCalls = Array.from({ length: gpgCount }, (_, i) =>
    readFileSync(join(fake, `gpg.args.${i + 1}`), "utf8").split("\0").slice(0, -1),
  );
  const pgArgsFile = join(fake, "pg_dump.args");
  return {
    status: res.status,
    output: `${res.stdout ?? ""}${res.stderr ?? ""}`,
    root,
    work,
    outDir: join(work, fullEnv.BACKUP_DIR ?? "backups"),
    marker,
    pgDumpRan: existsSync(pgArgsFile),
    pgDumpArgs: existsSync(pgArgsFile) ? readFileSync(pgArgsFile, "utf8").split("\0").slice(0, -1) : [],
    pgDatabase: existsSync(join(fake, "pg_dump.pgdatabase")) ? readFileSync(join(fake, "pg_dump.pgdatabase"), "utf8") : "",
    gpgCalls,
  };
}

/** No file anywhere under the run's root holds the plaintext marker (except the fake's own logs). */
function expectNoPlaintextOnDisk(run: Run) {
  const offenders = filesUnder(run.root)
    .filter((f) => !f.startsWith("fake/") && !f.startsWith("bin/"))
    .filter((f) => readFileSync(join(run.root, f)).includes(run.marker));
  expect(offenders).toEqual([]);
}

function decrypt(run: Run, file: string, passphrase: string) {
  const home = join(run.root, "gnupg-check");
  if (!existsSync(home)) mkdirSync(home, { mode: 0o700 });
  return spawnSync(
    REAL_GPG,
    ["--homedir", home, "--batch", "--quiet", "--pinentry-mode", "loopback", "--passphrase-fd", "0", "--decrypt", file],
    { input: passphrase, timeout: 20000 },
  );
}

const GOOD_ENV = { SUPABASE_DB_URL: DB_URL, BACKUP_PASSPHRASE: PASS };

describe.skipIf(!REAL_GPG)("scripts/backup.sh", () => {
  it("writes only a .dump.gpg file that decrypts with the passphrase to the dump", () => {
    const run = runBackup(GOOD_ENV);
    expect({ status: run.status, output: run.output }).toEqual({ status: 0, output: expect.any(String) });
    // exactly one file was written in the working directory: the encrypted dump
    const written = filesUnder(run.work);
    expect(written).toHaveLength(1);
    expect(written[0]).toMatch(/^backups\/[\w.-]+\.dump\.gpg$/);
    const file = join(run.work, written[0]);
    expect(filesUnder(join(run.root, "tmp"))).toEqual([]);

    // the connection string reached pg_dump
    expect(run.pgDumpArgs.join(" ").includes(DB_URL) || run.pgDatabase === DB_URL).toBe(true);
    // custom format is what pg_restore wants; no -f/--file (the dump goes to stdout)
    expect(run.pgDumpArgs.some((a) => /^(-f|--file)(=|$)/.test(a))).toBe(false);

    const ok = decrypt(run, file, PASS);
    expect(ok.status).toBe(0);
    expect(Buffer.compare(ok.stdout, expectedDump(run.marker))).toBe(0);

    const wrong = decrypt(run, file, "not-the-passphrase-not-the-passphrase");
    expect(wrong.status).not.toBe(0);
    expect(readFileSync(file).includes(run.marker)).toBe(false);
  });

  it("the plaintext dump never reaches disk (pg_dump is piped into gpg)", () => {
    const run = runBackup(GOOD_ENV);
    expect(run.status).toBe(0);
    // the fake pg_dump exits 97 unless its stdout is a pipe
    expect(run.output).not.toContain("stdout is not a pipe");
    expectNoPlaintextOnDisk(run);
    const src = readFileSync(SCRIPT, "utf8");
    expect(src).toMatch(/pg_dump[\s\S]{0,400}?\|\s*(\\\n\s*)?gpg\b/);
  });

  it("refuses an empty passphrase or one shorter than 32 characters and writes nothing", () => {
    for (const passphrase of ["", "short", "p".repeat(31), undefined]) {
      const run = runBackup({ SUPABASE_DB_URL: DB_URL, BACKUP_PASSPHRASE: passphrase });
      expect({ passphrase, failed: run.status !== 0 }).toEqual({ passphrase, failed: true });
      expect({ passphrase, written: filesUnder(run.work) }).toEqual({ passphrase, written: [] });
      expect({ passphrase, pgDumpRan: run.pgDumpRan }).toEqual({ passphrase, pgDumpRan: false });
      if (passphrase) expect(run.output).not.toContain(passphrase);
    }
    // exactly 32 is enough
    const min = runBackup({ SUPABASE_DB_URL: DB_URL, BACKUP_PASSPHRASE: "p".repeat(32) });
    expect(min.status).toBe(0);
  });

  it("fails without SUPABASE_DB_URL", () => {
    for (const url of ["", undefined]) {
      const run = runBackup({ SUPABASE_DB_URL: url, BACKUP_PASSPHRASE: PASS });
      expect({ url, failed: run.status !== 0 }).toEqual({ url, failed: true });
      expect(filesUnder(run.work)).toEqual([]);
      expect(run.pgDumpRan).toBe(false);
      expect(run.output).not.toContain(PASS);
    }
  });

  it("a pg_dump failure fails the script (pipefail) and leaves no file", () => {
    const run = runBackup({ ...GOOD_ENV, FAKE_PGDUMP_FAIL: "1" });
    expect(run.pgDumpRan).toBe(true);
    expect(run.status).not.toBe(0);
    expect(filesUnder(run.work)).toEqual([]);
    expect(filesUnder(join(run.root, "tmp"))).toEqual([]);
    expectNoPlaintextOnDisk(run);
    const src = readFileSync(SCRIPT, "utf8");
    expect(src).toMatch(/^\s*set\s+-[a-z]*e[a-z]*u[a-z]*o\s+pipefail|^\s*set\s+-o\s+pipefail/m);
  });

  it("never prints the passphrase or the database URL", () => {
    const runs = [
      runBackup(GOOD_ENV),
      runBackup({ ...GOOD_ENV, FAKE_PGDUMP_FAIL: "1" }),
      runBackup({ SUPABASE_DB_URL: DB_URL, BACKUP_PASSPHRASE: "short-passphrase" }),
      runBackup({ SUPABASE_DB_URL: "", BACKUP_PASSPHRASE: PASS }),
    ];
    for (const run of runs) {
      for (const secret of [PASS, DB_URL, DB_PASSWORD, "short-passphrase"]) {
        expect({ secret, printed: run.output.includes(secret) }).toEqual({ secret, printed: false });
      }
    }
    const src = readFileSync(SCRIPT, "utf8");
    expect(src).not.toMatch(/^\s*set\s+-[a-z]*x|set\s+-o\s+xtrace|bash\s+-[a-z]*x/m);
    expect(src).not.toMatch(/(echo|printf)[^\n|]*\$\{?SUPABASE_DB_URL/);
  });

  it("gpg reads the passphrase from a file descriptor, never the command line", () => {
    const run = runBackup(GOOD_ENV);
    expect(run.status).toBe(0);
    expect(run.gpgCalls.length).toBeGreaterThan(0);
    for (const args of run.gpgCalls) {
      expect(args.join(" ")).not.toContain(PASS);
      expect(args.some((a) => a === "--passphrase" || a.startsWith("--passphrase=") || a.startsWith("--passphrase-file"))).toBe(false);
    }
    const encrypt = run.gpgCalls.find((a) => a.includes("--symmetric") || a.includes("-c"));
    expect(encrypt).toBeDefined();
    expect(encrypt).toContain("--batch");
    expect(encrypt!.some((a) => a === "--passphrase-fd" || a.startsWith("--passphrase-fd="))).toBe(true);
    const algo = encrypt!.indexOf("--cipher-algo");
    expect(algo === -1 ? encrypt!.find((a) => a.startsWith("--cipher-algo="))?.split("=")[1] : encrypt![algo + 1]).toBe("AES256");

    const src = readFileSync(SCRIPT, "utf8");
    expect(src).toMatch(/--passphrase-fd/);
    expect(src).not.toMatch(/--passphrase(\s|=)|--passphrase-file/);
    expect(src).not.toMatch(/<<<\s*"?\$\{?BACKUP_PASSPHRASE/); // a here-string can be a temp file on disk
    expect(relative(ROOT, SCRIPT)).toBe("scripts/backup.sh");
  });
});
