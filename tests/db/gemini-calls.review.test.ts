// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asAnon, asSuper, asUser, createDb, createUser, makeAdmin, MIGRATIONS_DIR, migrationFiles, pgErrorOf, type Tx } from "./helpers/db";

/*
 * Task 4 review (nit 7). Migrations are append-only, so a NEW migration
 * supabase/migrations/20261203000007_*.sql (20261203000006_gemini_calls.sql stays as it is)
 * replaces record_gemini_call with:
 *
 *   record_gemini_call(p_budget integer) returns table (alert boolean, day date, calls integer)
 *     exactly one row: whether this call sent the day's alert (same rule as before), the NZ day it
 *     counted in (nz_today()) and the day's real count after this call. Still security definer,
 *     search_path = '', 22023 for p_budget < 1, execute for service_role only (a dropped and
 *     re-created function loses its grants, so they must be set again).
 *
 * The app's Sentry warning uses these values instead of recomputing them.
 */

const FROZEN_000006 = "f6dcaa359a757224e4c7444736baeec4b886c76e56efb309b15132cfc16bb3d6";

let db: PGlite;
let alice: string;
let admin: string;

const asService = <T>(fn: (tx: Tx) => Promise<T>) =>
  db.transaction(async (tx) => {
    await tx.query(`set local role service_role`);
    await tx.query(`select set_config('request.jwt.claim.sub', '', true)`);
    return fn(tx);
  });

type Rec = { alert: boolean; day: string; calls: number };
const record = async (budget: number): Promise<Rec[]> =>
  (
    await asService((tx) =>
      tx.query<Rec>(`select alert, day::text as day, calls from public.record_gemini_call(p_budget => $1)`, [budget]),
    )
  ).rows;

async function nzToday(): Promise<string> {
  const [{ d }] = await asSuper<{ d: string }>(db, `select public.nz_today()::text as d`);
  return d;
}

beforeAll(async () => {
  db = await createDb();
  alice = await createUser(db);
  admin = await createUser(db);
  await makeAdmin(db, admin);
});
beforeEach(async () => {
  await db.exec(`delete from public.gemini_calls`);
});

describe("record_gemini_call returns the count and day (review)", () => {
  it("adds a new migration 20261203000007 and leaves 20261203000006 unchanged", () => {
    const files = migrationFiles();
    expect(files.some((f) => f.startsWith("20261203000007_"))).toBe(true);
    const sha = createHash("sha256").update(readFileSync(join(MIGRATIONS_DIR, "20261203000006_gemini_calls.sql"))).digest("hex");
    expect(sha).toBe(FROZEN_000006);
  });

  it("returns one row with the alert, the NZ day and the real count", async () => {
    const today = await nzToday();
    const results: Rec[] = [];
    for (let i = 0; i < 9; i++) {
      const rows = await record(10);
      expect(rows).toHaveLength(1);
      results.push(rows[0]);
    }
    expect(results.map((r) => r.calls)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(results.map((r) => r.alert)).toEqual([false, false, false, false, false, false, false, true, false]);
    for (const r of results) expect(r.day).toBe(today);
  });

  it("the alert row carries the real count when the day was already past 80%", async () => {
    await asSuper(db, `insert into public.gemini_calls (day, calls) values (public.nz_today(), 50)`);
    expect(await record(10)).toEqual([{ alert: true, day: await nzToday(), calls: 51 }]);
  });

  it("still refuses a budget below 1 and is still service-role only", async () => {
    expect((await pgErrorOf(() => asService((tx) => tx.query(`select * from public.record_gemini_call(p_budget => 0)`)))).code).toBe("22023");
    for (const run of [
      () => asAnon(db, (tx) => tx.query(`select * from public.record_gemini_call(p_budget => 200)`)),
      () => asUser(db, alice, (tx) => tx.query(`select * from public.record_gemini_call(p_budget => 200)`)),
      () => asUser(db, admin, (tx) => tx.query(`select * from public.record_gemini_call(p_budget => 200)`)),
    ]) {
      expect((await pgErrorOf(run)).code).toBe("42501");
    }
    const fns = await asSuper<{ sig: string; definer: boolean; config: string[] | null; pub: boolean; anon: boolean; authed: boolean; service: boolean }>(
      db,
      `select p.oid::regprocedure::text as sig, p.prosecdef as definer, p.proconfig as config,
              exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                      where a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authed,
              has_function_privilege('service_role', p.oid, 'execute') as service
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'record_gemini_call'`,
    );
    // one version only (the boolean one is gone)
    expect(fns).toHaveLength(1);
    expect(fns[0]).toMatchObject({ definer: true, pub: false, anon: false, authed: false, service: true });
    expect(fns[0].config).toContainEqual(expect.stringMatching(/^search_path=(""|)$/));
    expect(await asSuper(db, `select * from public.gemini_calls`)).toEqual([]);
  });
});
