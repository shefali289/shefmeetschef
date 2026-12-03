// @vitest-environment node
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/*
 * Task 4 slice E review additions to scripts/backup.sh (backup.test.ts is unchanged):
 * - pg_dump dumps only the schemas the restore needs: exactly --schema=public --schema=auth
 *   --schema=storage (Supabase's own internal schemas stay out).
 * - gpg strengthens the passphrase key derivation: --s2k-digest-algo SHA512 --s2k-count 65011712
 *   (alongside --symmetric --cipher-algo AES256).
 * Runs the real script with a fake pg_dump and a gpg wrapper first on PATH (skipped without gpg).
 */

const ROOT = resolve(__dirname, "../..");
const SCRIPT = join(ROOT, "scripts/backup.sh");
const REAL_GPG = spawnSync("bash", ["-c", "command -v gpg"], { encoding: "utf8" }).stdout.trim();
if (!REAL_GPG) console.warn("tests/scripts/backup.review.test.ts skipped: gpg is not installed on this machine");

const FAKE_PG_DUMP = `#!/usr/bin/env bash
printf '%s\\0' "$@" > "$FAKE_DIR/pg_dump.args"
printf 'PGDMP fake dump\\n'
`;
const gpgShim = (real: string) => `#!/usr/bin/env bash
n=$(( $(cat "$FAKE_DIR/gpg.count" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$FAKE_DIR/gpg.count"
printf '%s\\0' "$@" > "$FAKE_DIR/gpg.args.$n"
exec "${real}" "$@"
`;

const temps: string[] = [];
afterEach(() => {
  while (temps.length) {
    const dir = temps.pop()!;
    if (existsSync(join(dir, "gnupg"))) spawnSync("gpgconf", ["--homedir", join(dir, "gnupg"), "--kill", "all"]);
    rmSync(dir, { recursive: true, force: true });
  }
});

function run() {
  const root = mkdtempSync(join(tmpdir(), "backup-review-"));
  temps.push(root);
  const [bin, fake, work, gnupg] = ["bin", "fake", "work", "gnupg"].map((d) => join(root, d));
  for (const d of [bin, fake, work, gnupg]) mkdirSync(d, { mode: 0o700 });
  writeFileSync(join(bin, "pg_dump"), FAKE_PG_DUMP);
  writeFileSync(join(bin, "gpg"), gpgShim(REAL_GPG));
  chmodSync(join(bin, "pg_dump"), 0o755);
  chmodSync(join(bin, "gpg"), 0o755);
  const res = spawnSync("bash", [SCRIPT], {
    cwd: work,
    input: "",
    encoding: "utf8",
    timeout: 30000,
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: work,
      GNUPGHOME: gnupg,
      FAKE_DIR: fake,
      SUPABASE_DB_URL: "postgresql://postgres.abc:pw@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres",
      BACKUP_PASSPHRASE: "correct-horse-battery-staple-0123456789",
    } as unknown as NodeJS.ProcessEnv,
  });
  const args = (f: string) => (existsSync(join(fake, f)) ? readFileSync(join(fake, f), "utf8").split("\0").slice(0, -1) : []);
  const gpgCount = Number(existsSync(join(fake, "gpg.count")) ? readFileSync(join(fake, "gpg.count"), "utf8").trim() : 0);
  return {
    status: res.status,
    pgDump: args("pg_dump.args"),
    gpg: Array.from({ length: gpgCount }, (_, i) => args(`gpg.args.${i + 1}`)),
  };
}

/** The values given for a flag, whether written `--flag value` or `--flag=value`. */
function values(argv: string[], flag: string): string[] {
  const out: string[] = [];
  argv.forEach((a, i) => {
    if (a === flag && i + 1 < argv.length) out.push(argv[i + 1]);
    else if (a.startsWith(`${flag}=`)) out.push(a.slice(flag.length + 1));
  });
  return out;
}

describe.skipIf(!REAL_GPG)("scripts/backup.sh (task 4 review)", () => {
  it("pg_dump dumps only the public, auth and storage schemas", () => {
    const r = run();
    expect(r.status).toBe(0);
    expect(values(r.pgDump, "--schema").sort()).toEqual(["auth", "public", "storage"]);
    // no short -n form sneaking in other schemas, and nothing excluded by pattern instead
    expect(values(r.pgDump, "-n")).toEqual([]);
  });

  it("gpg uses SHA512 with 65011712 iterations to derive the key from the passphrase", () => {
    const r = run();
    expect(r.status).toBe(0);
    const encrypt = r.gpg.find((a) => a.includes("--symmetric") || a.includes("-c"));
    expect(encrypt).toBeDefined();
    expect(values(encrypt!, "--s2k-digest-algo")).toEqual(["SHA512"]);
    expect(values(encrypt!, "--s2k-count")).toEqual(["65011712"]);
    expect(values(encrypt!, "--cipher-algo")).toEqual(["AES256"]);
  });
});
