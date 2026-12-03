// @vitest-environment node
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  asAdmin, asAnon, asSuper, asUser, createDb, createUser, expectBlockedWrite, makeAdmin, pgErrorOf, visibleRows,
  type Tx,
} from "./helpers/db";

/*
 * Task 4 slice E contract: supabase/migrations/20261203000003_instagram_token_and_jobs.sql
 *
 *   job_runs (job text primary key check (job in ('import', 'cleanup', 'token_refresh')),
 *             last_started_at timestamptz, last_ok_at timestamptz,
 *             last_error text check (char_length(last_error) <= 300))
 *     RLS on. One select policy for admins (public.is_admin()). anon and authenticated may not
 *     insert, update or delete (no write privilege, no write policy). All privileges go to
 *     service_role, which records each run.
 */

let db: PGlite;
let alice: string;
let admin: string;

const asService = <T>(fn: (tx: Tx) => Promise<T>) =>
  db.transaction(async (tx) => {
    await tx.query(`set local role service_role`);
    await tx.query(`select set_config('request.jwt.claim.sub', '', true)`);
    return fn(tx);
  });

type Row = { job: string; last_error: string | null };
const rows = () => asSuper<Row>(db, `select job, last_error from public.job_runs order by job`);
const SEEDED: Row[] = [
  { job: "cleanup", last_error: "remove failed" },
  { job: "import", last_error: null },
];

beforeAll(async () => {
  db = await createDb();
  alice = await createUser(db, { meta: { name: "Alice" } });
  admin = await createUser(db, { meta: { name: "Shef" } });
  await makeAdmin(db, admin);
});

beforeEach(async () => {
  await db.exec(`delete from public.job_runs`);
  await asSuper(
    db,
    `insert into public.job_runs (job, last_started_at, last_ok_at, last_error) values
       ('import', now() - interval '1 hour', now() - interval '1 hour', null),
       ('cleanup', now() - interval '2 hours', now() - interval '2 days', 'remove failed')`,
  );
});

describe("job_runs RLS", () => {
  it("admins read job_runs, users and anon cannot", async () => {
    const seen = await asAdmin(db, admin, (tx) =>
      tx.query<Row>(`select job, last_error from public.job_runs order by job`),
    );
    expect(seen.rows).toEqual(SEEDED);

    expect(await visibleRows(() => asUser(db, alice, (tx) => tx.query(`select * from public.job_runs`)))).toEqual([]);
    expect(await visibleRows(() => asAnon(db, (tx) => tx.query(`select * from public.job_runs`)))).toEqual([]);

    const [rel] = await asSuper<{ rls: boolean }>(
      db,
      `select c.relrowsecurity as rls from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'job_runs'`,
    );
    expect(rel.rls).toBe(true);
    // the only policy is a select policy
    const policies = await asSuper<{ cmd: string }>(
      db,
      `select cmd from pg_policies where schemaname = 'public' and tablename = 'job_runs'`,
    );
    expect(policies.map((p) => p.cmd)).toEqual(["SELECT"]);
  });

  it("only service_role writes", async () => {
    const roles = [
      ["anon", <T>(fn: (tx: Tx) => Promise<T>) => asAnon(db, fn)],
      ["user", <T>(fn: (tx: Tx) => Promise<T>) => asUser(db, alice, fn)],
      ["admin", <T>(fn: (tx: Tx) => Promise<T>) => asAdmin(db, admin, fn)],
    ] as const;
    for (const [who, as] of roles) {
      const ins = await pgErrorOf(() =>
        as((tx) => tx.query(`insert into public.job_runs (job, last_ok_at) values ('token_refresh', now())`)),
      );
      expect({ who, code: ins.code }).toEqual({ who, code: "42501" });
      await expectBlockedWrite(() => as((tx) => tx.query(`update public.job_runs set last_error = null, last_ok_at = now()`)));
      await expectBlockedWrite(() => as((tx) => tx.query(`delete from public.job_runs`)));
    }
    expect(await rows()).toEqual(SEEDED);
    const privs = await asSuper<{ role: string; priv: string }>(
      db,
      `select r.role, p.priv from (values ('anon'), ('authenticated')) r(role),
              (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
       where has_table_privilege(r.role, 'public.job_runs', p.priv)`,
    );
    expect(privs).toEqual([]);

    // service_role records runs
    await asService((tx) =>
      tx.query(
        `insert into public.job_runs (job, last_started_at) values ('token_refresh', now())
         on conflict (job) do update set last_started_at = excluded.last_started_at`,
      ),
    );
    const ok = await asService((tx) =>
      tx.query(`update public.job_runs set last_ok_at = now(), last_error = null where job = 'cleanup'`),
    );
    expect(ok.affectedRows).toBe(1);
    expect(await rows()).toEqual([
      { job: "cleanup", last_error: null },
      { job: "import", last_error: null },
      { job: "token_refresh", last_error: null },
    ]);

    // only the three known jobs, and errors are kept short
    const badJob = await pgErrorOf(() =>
      asService((tx) => tx.query(`insert into public.job_runs (job) values ('backup')`)),
    );
    expect(badJob.code).toBe("23514");
    const longError = await pgErrorOf(() =>
      asService((tx) => tx.query(`update public.job_runs set last_error = $1 where job = 'import'`, ["e".repeat(301)])),
    );
    expect(longError.code).toBe("23514");
    await expect(
      asService((tx) => tx.query(`update public.job_runs set last_error = $1 where job = 'import'`, ["e".repeat(300)])),
    ).resolves.toBeDefined();
  });
});
