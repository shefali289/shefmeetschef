// @vitest-environment node
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  asAnon, asSuper, asUser, createDb, createUser, expectBlockedWrite, makeAdmin, migrationFiles, pgErrorOf,
  visibleRows, type Tx,
} from "./helpers/db";

/*
 * Task 4 slice D contract: supabase/migrations/20261203000006_gemini_calls.sql
 * (the plan names 20261203000002, but 000002 to 000004 are reserved for slice E and 000005 is
 * taken, so slice D uses 000006).
 *
 *   gemini_calls (day date primary key, calls integer not null default 0 check (calls >= 0),
 *                 alerted_at timestamptz)
 *     RLS on. Admins select through a policy. anon and authenticated get nothing else.
 *     All privileges go to service_role.
 *
 *   record_gemini_call(p_budget integer) returns boolean
 *   CHANGED IN TASK 4 REVIEW (nit 7): migration 20261203000007 replaces it with
 *   returns table (alert boolean, day date, calls integer), one row; see gemini-calls.review.test.ts.
 *   The record() helper below reads the alert column.
 *     security definer, search_path = ''. Raises 22023 when p_budget < 1 (and counts nothing).
 *     One upsert adds 1 to today's row (day = nz_today()). Under the same row lock it sets
 *     alerted_at = now() only when alerted_at is null and calls >= ceil(0.8 * p_budget), and
 *     returns whether it did. Execute revoked from public, anon and authenticated; granted to
 *     service_role only.
 */

const MIGRATION = "20261203000006_gemini_calls.sql";

let db: PGlite;
let alice: string;
let admin: string;

const asService = <T>(fn: (tx: Tx) => Promise<T>) =>
  db.transaction(async (tx) => {
    await tx.query(`set local role service_role`);
    await tx.query(`select set_config('request.jwt.claim.sub', '', true)`);
    return fn(tx);
  });

// CHANGED IN TASK 4 REVIEW (nit 7): the function now returns a row (alert, day, calls).
const record = async (budget: number): Promise<boolean> =>
  (await asService((tx) => tx.query<{ alert: boolean }>(`select alert from public.record_gemini_call(p_budget => $1)`, [budget])))
    .rows[0].alert;

async function nzToday(): Promise<string> {
  const [{ d }] = await asSuper<{ d: string }>(db, `select public.nz_today()::text as d`);
  return d;
}

type Row = { day: string; calls: number; alerted_at: Date | null };
const rows = () => asSuper<Row>(db, `select day::text as day, calls, alerted_at from public.gemini_calls order by day`);

beforeAll(async () => {
  db = await createDb();
  alice = await createUser(db, { meta: { name: "Alice" } });
  admin = await createUser(db, { meta: { name: "Shef" } });
  await makeAdmin(db, admin);
});

beforeEach(async () => {
  // Each test starts from an empty counter (the table exists once the migration is written).
  await db.exec(`delete from public.gemini_calls`);
});

describe("gemini_calls migration", () => {
  it("is named in slice D's slot, after slice A and the reserved slice E files", () => {
    expect(migrationFiles()).toContain(MIGRATION);
  });
});

describe("record_gemini_call", () => {
  it("record_gemini_call counts calls per NZ day", async () => {
    for (let i = 0; i < 3; i++) expect(await record(200)).toBe(false);
    const today = await nzToday();
    expect(await rows()).toEqual([{ day: today, calls: 3, alerted_at: null }]);
  });

  it("returns true exactly once, on the call that reaches 80% of the budget", async () => {
    // budget 10: ceil(8) = 8, so call 8 alerts and no other call does
    const results: boolean[] = [];
    for (let i = 0; i < 12; i++) results.push(await record(10));
    expect(results.map((r, i) => (r ? i + 1 : null)).filter((n) => n !== null)).toEqual([8]);
    const [row] = await rows();
    expect(row.calls).toBe(12);
    expect(row.alerted_at).not.toBeNull();

    // budget 3: ceil(2.4) = 3, so the third call alerts (rounding up, never early)
    await db.exec(`delete from public.gemini_calls`);
    expect([await record(3), await record(3), await record(3), await record(3)]).toEqual([false, false, true, false]);

    // budget 1: ceil(0.8) = 1, so the very first call alerts
    await db.exec(`delete from public.gemini_calls`);
    expect([await record(1), await record(1)]).toEqual([true, false]);
  });

  it("alerts on the next call when the count is already past 80% and no alert was sent (budget lowered)", async () => {
    await asSuper(db, `insert into public.gemini_calls (day, calls) values (public.nz_today(), 50)`);
    expect(await record(10)).toBe(true);
    expect(await record(10)).toBe(false);
    expect((await rows())[0].calls).toBe(52);
  });

  it("a new NZ day starts again from zero and can alert again", async () => {
    expect(await record(1)).toBe(true);
    // move today's row to yesterday, as if the NZ day had changed
    await asSuper(db, `update public.gemini_calls set day = day - 1`);
    expect(await record(1)).toBe(true);
    expect(await record(1)).toBe(false);
    const today = await nzToday();
    const all = await rows();
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({ day: today, calls: 2 });
    expect(all[0].calls).toBe(1);
    expect(all[0].alerted_at).not.toBeNull();
  });

  it("a budget below 1 is refused", async () => {
    for (const budget of [0, -1, -200]) {
      const err = await pgErrorOf(() =>
        asService((tx) => tx.query(`select public.record_gemini_call(p_budget => $1)`, [budget])),
      );
      expect({ budget, code: err.code }).toEqual({ budget, code: "22023" });
    }
    // nothing was counted by the refused calls
    expect(await rows()).toEqual([]);
  });

  it("is security definer with an empty search_path", async () => {
    const [fn] = await asSuper<{ definer: boolean; config: string[] | null }>(
      db,
      `select p.prosecdef as definer, p.proconfig as config from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'record_gemini_call'`,
    );
    expect(fn.definer).toBe(true);
    expect(fn.config).toContainEqual(expect.stringMatching(/^search_path=(""|)$/));
  });

  it("anon, users and admins cannot execute it, and service_role can", async () => {
    for (const [who, run] of [
      ["anon", () => asAnon(db, (tx) => tx.query(`select public.record_gemini_call(p_budget => 200)`))],
      ["user", () => asUser(db, alice, (tx) => tx.query(`select public.record_gemini_call(p_budget => 200)`))],
      ["admin", () => asUser(db, admin, (tx) => tx.query(`select public.record_gemini_call(p_budget => 200)`))],
    ] as const) {
      const err = await pgErrorOf(run);
      expect({ who, code: err.code }).toEqual({ who, code: "42501" });
    }
    // they could not pad the count or use up the alert
    expect(await rows()).toEqual([]);

    const [privs] = await asSuper<{ pub: boolean; anon: boolean; authed: boolean; service: boolean }>(
      db,
      `select exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                      where a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authed,
              has_function_privilege('service_role', p.oid, 'execute') as service
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'record_gemini_call'`,
    );
    expect(privs).toEqual({ pub: false, anon: false, authed: false, service: true });

    expect(await record(200)).toBe(false);
    expect((await rows())[0].calls).toBe(1);
  });
});

describe("gemini_calls table", () => {
  it("admins read gemini_calls, users and anon cannot, and nobody but service_role writes", async () => {
    await record(200);
    await record(200);
    const today = await nzToday();

    // RLS is on
    const [{ rls }] = await asSuper<{ rls: boolean }>(
      db,
      `select c.relrowsecurity as rls from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'gemini_calls'`,
    );
    expect(rls).toBe(true);

    // reads
    const adminRows = await asUser(db, admin, async (tx) =>
      (await tx.query<{ day: string; calls: number }>(`select day::text as day, calls from public.gemini_calls`)).rows,
    );
    expect(adminRows).toEqual([{ day: today, calls: 2 }]);
    expect(await visibleRows(() => asUser(db, alice, (tx) => tx.query(`select * from public.gemini_calls`)))).toEqual([]);
    expect(await visibleRows(() => asAnon(db, (tx) => tx.query(`select * from public.gemini_calls`)))).toEqual([]);

    // writes: anon, a user and an admin are all refused
    const tomorrow = `select public.nz_today() + 1`;
    for (const [who, as] of [
      ["anon", <T>(fn: (tx: Tx) => Promise<T>) => asAnon(db, fn)],
      ["user", <T>(fn: (tx: Tx) => Promise<T>) => asUser(db, alice, fn)],
      ["admin", <T>(fn: (tx: Tx) => Promise<T>) => asUser(db, admin, fn)],
    ] as const) {
      const insert = await pgErrorOf(() =>
        as((tx) => tx.query(`insert into public.gemini_calls (day, calls) values ((${tomorrow}), 0)`)),
      ).catch((e: Error) => ({ code: `succeeded: ${e.message}` }));
      expect({ who, insert: insert.code }).toEqual({ who, insert: "42501" });
      await expectBlockedWrite(() => as((tx) => tx.query(`update public.gemini_calls set calls = 0, alerted_at = now()`)));
      await expectBlockedWrite(() => as((tx) => tx.query(`delete from public.gemini_calls`)));
    }
    expect(await rows()).toEqual([{ day: today, calls: 2, alerted_at: null }]);

    // the server's service role can write
    await asService((tx) => tx.query(`update public.gemini_calls set calls = 5`));
    expect((await rows())[0].calls).toBe(5);
    // calls never goes below zero
    const neg = await pgErrorOf(() => asService((tx) => tx.query(`update public.gemini_calls set calls = -1`)));
    expect(neg.code).toBe("23514");
  });
});
