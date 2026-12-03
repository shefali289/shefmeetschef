// @vitest-environment node
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Task 4 slice E review: docs.
 * docs/backup-restore.md, step "Restore the data":
 *   - pg_restore --data-only writes .sql files (-f/--file <name>.sql), never straight into the
 *     database (no --dbname/-d on pg_restore): one for auth (--schema=auth --table=users
 *     --table=identities), one for public (--schema=public), one for storage objects
 *     (--schema=storage --table=objects).
 *   - They are loaded with psql --single-transaction -v ON_ERROR_STOP=1, with
 *     SET session_replication_role = replica applied in that same session, so one error rolls
 *     everything back.
 *   - It no longer says duplicate key errors can be ignored; it says any error means the restore
 *     was rolled back (nothing was kept); and it says to delete the .sql files along with the .dump.
 * README.md: both scheduled workflows (Daily jobs and Nightly backup) can be paused by GitHub after
 *   60 days without repository activity, and how to turn them back on (Actions > the workflow >
 *   Enable workflow).
 */

const ROOT = resolve(__dirname, "../..");
const DOC = readFileSync(join(ROOT, "docs/backup-restore.md"), "utf8");
const README = readFileSync(join(ROOT, "README.md"), "utf8");

/** Shell commands in fenced code blocks, with backslash line continuations joined. */
function commands(md: string): string[] {
  const blocks = [...md.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map((m) => m[1]);
  return blocks.flatMap((b) =>
    b
      .replace(/\\\n\s*/g, " ")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#")),
  );
}

const pgRestores = () => commands(DOC).filter((c) => /\bpg_restore\b/.test(c) && !/--list|\s-l\s/.test(c));
const psqls = () => commands(DOC).filter((c) => /\bpsql\b/.test(c));

describe("docs/backup-restore.md (task 4 review)", () => {
  it("pg_restore --data-only writes auth, public and storage .sql files and never loads the database itself", () => {
    const restores = pgRestores();
    expect(restores.length).toBeGreaterThanOrEqual(3);
    for (const c of restores) {
      expect({ c, dataOnly: /--data-only|(^|\s)-a(\s|$)/.test(c) }).toEqual({ c, dataOnly: true });
      expect({ c, toSqlFile: /(--file[= ]|(^|\s)-f\s)\S+\.sql\b/.test(c) }).toEqual({ c, toSqlFile: true });
      expect({ c, direct: /--dbname|(^|\s)-d\s/.test(c) }).toEqual({ c, direct: false });
    }
    expect(restores.some((c) => /--schema[= ]auth\b/.test(c) && /--table[= ]users\b/.test(c) && /--table[= ]identities\b/.test(c))).toBe(true);
    expect(restores.some((c) => /--schema[= ]public\b/.test(c))).toBe(true);
    expect(restores.some((c) => /--schema[= ]storage\b/.test(c) && /--table[= ]objects\b/.test(c))).toBe(true);
  });

  it("loads them with psql --single-transaction -v ON_ERROR_STOP=1 and SET session_replication_role = replica", () => {
    const loads = psqls().filter((c) => /\.sql\b/.test(c));
    expect(loads.length).toBeGreaterThan(0);
    for (const c of loads) {
      expect({ c, single: /--single-transaction|(^|\s)-1(\s|$)/.test(c) }).toEqual({ c, single: true });
      expect({ c, stop: /-v\s*ON_ERROR_STOP=1|--set[= ]ON_ERROR_STOP=1/.test(c) }).toEqual({ c, stop: true });
    }
    // every .sql file pg_restore writes is loaded
    const written = pgRestores().map((c) => /(?:--file[= ]|(?:^|\s)-f\s)(\S+\.sql)\b/.exec(c)?.[1]).filter(Boolean) as string[];
    const loaded = loads.join(" ");
    for (const f of written) expect({ f, loaded: loaded.includes(f) }).toEqual({ f, loaded: true });
    expect(DOC).toMatch(/set\s+session_replication_role\s*=\s*replica/i);
    // the old per-command PGOPTIONS form (one transaction per pg_restore, errors carry on) is gone
    expect(DOC).not.toMatch(/PGOPTIONS=.*pg_restore/);
  });

  it("no longer says errors can be ignored, says any error rolls the restore back, and says to delete the .sql files", () => {
    expect(DOC).not.toMatch(/can be ignored|safe to ignore|ignore (them|these|those|the errors)/i);
    expect(DOC).toMatch(/any error[\s\S]{0,200}?roll(ed)?[ -]?back/i);
    const sentences = DOC.replace(/\n/g, " ").split(/(?<=[.!?])\s+/);
    expect(sentences.some((s) => /delete/i.test(s) && /\.sql\b/.test(s) && /\.dump\b/.test(s))).toBe(true);
  });
});

describe("README.md (task 4 review)", () => {
  it("says both scheduled workflows can be paused after 60 days without activity, and how to re-enable them", () => {
    const paragraphs = README.split(/\n\s*\n/);
    const p = paragraphs.find((x) => /60 days/.test(x) && /Daily jobs/.test(x) && /Nightly backup/.test(x));
    expect(p, "one paragraph names both workflows and the 60 days").toBeDefined();
    expect(p).toMatch(/activity|commits?/i);
    expect(p).toMatch(/Enable workflow/);
    expect(p).toMatch(/Actions/);
  });
});
