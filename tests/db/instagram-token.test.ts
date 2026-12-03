// @vitest-environment node
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  asAdmin, asAnon, asSuper, asUser, createDb, createUser, expectBlockedWrite, makeAdmin, migrationFiles, pgErrorOf,
  visibleRows, type Tx,
} from "./helpers/db";

/*
 * Task 4 slice E contract: supabase/migrations/20261203000003_instagram_token_and_jobs.sql
 *
 *   instagram_token (id smallint primary key default 1 check (id = 1),
 *                    access_token text not null check (char_length(access_token) between 1 and 1000),
 *                    expires_at timestamptz not null,
 *                    refreshed_at timestamptz not null default now(),
 *                    env_token_sha256 text)
 *     RLS on, NO policies. All privileges revoked from anon and authenticated (and public);
 *     all privileges granted to service_role. Users and admins can never read the token.
 *
 *   instagram_token_status() returns table (expires_at timestamptz, refreshed_at timestamptz)
 *     security definer, search_path = ''. Raises 42501 unless public.is_admin(). Never returns
 *     the token. Execute revoked from public and anon; granted to authenticated.
 */

const MIGRATION = "20261203000003_instagram_token_and_jobs.sql";
const TOKEN = "IGQWRsecret-long-lived-token-0123456789";

let db: PGlite;
let alice: string;
let admin: string;

const asService = <T>(fn: (tx: Tx) => Promise<T>) =>
  db.transaction(async (tx) => {
    await tx.query(`set local role service_role`);
    await tx.query(`select set_config('request.jwt.claim.sub', '', true)`);
    return fn(tx);
  });

type Row = { id: number; access_token: string; env_token_sha256: string | null };
const stored = () =>
  asSuper<Row>(db, `select id, access_token, env_token_sha256 from public.instagram_token order by id`);

beforeAll(async () => {
  db = await createDb();
  alice = await createUser(db, { meta: { name: "Alice" } });
  admin = await createUser(db, { meta: { name: "Shef" } });
  await makeAdmin(db, admin);
});

beforeEach(async () => {
  await db.exec(`delete from public.instagram_token`);
  await asSuper(
    db,
    `insert into public.instagram_token (id, access_token, expires_at, refreshed_at, env_token_sha256)
     values (1, $1, '2027-01-25T00:00:00Z', '2026-11-26T00:00:00Z', 'abc123')`,
    [TOKEN],
  );
});

describe("instagram_token migration", () => {
  it("is in slice E's reserved slot", () => {
    expect(migrationFiles()).toContain(MIGRATION);
  });
});

describe("instagram_token RLS", () => {
  it("anon, users and admins cannot select, insert, update or delete instagram_token", async () => {
    const roles = [
      ["anon", <T>(fn: (tx: Tx) => Promise<T>) => asAnon(db, fn)],
      ["user", <T>(fn: (tx: Tx) => Promise<T>) => asUser(db, alice, fn)],
      ["admin", <T>(fn: (tx: Tx) => Promise<T>) => asAdmin(db, admin, fn)],
    ] as const;

    for (const [who, as] of roles) {
      const seen = await visibleRows(() => as((tx) => tx.query(`select * from public.instagram_token`)));
      expect({ who, seen }).toEqual({ who, seen: [] });

      const ins = await pgErrorOf(() =>
        as((tx) =>
          tx.query(
            `insert into public.instagram_token (id, access_token, expires_at) values (1, 'attacker', now() + interval '60 days')
             on conflict (id) do update set access_token = excluded.access_token`,
          ),
        ),
      );
      expect({ who, code: ins.code }).toEqual({ who, code: "42501" });

      await expectBlockedWrite(() => as((tx) => tx.query(`update public.instagram_token set access_token = 'attacker'`)));
      await expectBlockedWrite(() => as((tx) => tx.query(`delete from public.instagram_token`)));
    }

    // nothing changed
    expect(await stored()).toEqual([{ id: 1, access_token: TOKEN, env_token_sha256: "abc123" }]);

    // RLS is on, there are no policies, and anon/authenticated hold no privilege at all
    const [rel] = await asSuper<{ rls: boolean; policies: number }>(
      db,
      `select c.relrowsecurity as rls,
              (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = 'instagram_token') as policies
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'instagram_token'`,
    );
    expect(rel).toEqual({ rls: true, policies: 0 });
    const privs = await asSuper<{ role: string; priv: string; has: boolean }>(
      db,
      `select r.role, p.priv, has_table_privilege(r.role, 'public.instagram_token', p.priv) as has
       from (values ('anon'), ('authenticated')) r(role),
            (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) p(priv)`,
    );
    expect(privs.filter((p) => p.has)).toEqual([]);
    // no column-level grant sneaks the token back in
    const cols = await asSuper<{ role: string; has: boolean }>(
      db,
      `select r.role, has_column_privilege(r.role, 'public.instagram_token', 'access_token', 'SELECT') as has
       from (values ('anon'), ('authenticated')) r(role)`,
    );
    expect(cols.filter((c) => c.has)).toEqual([]);
  });

  it("service_role reads and writes the row", async () => {
    const read = await asService((tx) =>
      tx.query<{ access_token: string; env_token_sha256: string }>(
        `select access_token, env_token_sha256 from public.instagram_token where id = 1`,
      ),
    );
    expect(read.rows).toEqual([{ access_token: TOKEN, env_token_sha256: "abc123" }]);

    // the cron job's refresh: upsert the single row
    await asService((tx) =>
      tx.query(
        `insert into public.instagram_token (id, access_token, expires_at, refreshed_at, env_token_sha256)
         values (1, 'IGQWRnew-token', now() + interval '60 days', now(), 'abc123')
         on conflict (id) do update set access_token = excluded.access_token, expires_at = excluded.expires_at,
           refreshed_at = excluded.refreshed_at, env_token_sha256 = excluded.env_token_sha256`,
      ),
    );
    expect(await stored()).toEqual([{ id: 1, access_token: "IGQWRnew-token", env_token_sha256: "abc123" }]);

    const upd = await asService((tx) => tx.query(`update public.instagram_token set env_token_sha256 = 'def456' where id = 1`));
    expect(upd.affectedRows).toBe(1);
    const del = await asService((tx) => tx.query(`delete from public.instagram_token`));
    expect(del.affectedRows).toBe(1);
    expect(await stored()).toEqual([]);

    // a fresh insert takes the default id and refreshed_at
    await asService((tx) =>
      tx.query(`insert into public.instagram_token (access_token, expires_at) values ('IGQWRseed', now() + interval '60 days')`),
    );
    const [row] = await asSuper<{ id: number; refreshed_recent: boolean }>(
      db,
      `select id, refreshed_at > now() - interval '1 minute' as refreshed_recent from public.instagram_token`,
    );
    expect(row).toEqual({ id: 1, refreshed_recent: true });
  });

  it("a second row is refused", async () => {
    const second = await pgErrorOf(() =>
      asService((tx) =>
        tx.query(`insert into public.instagram_token (id, access_token, expires_at) values (2, 'two', now() + interval '1 day')`),
      ),
    );
    expect(second.code).toBe("23514"); // check (id = 1)

    const dup = await pgErrorOf(() =>
      asService((tx) =>
        tx.query(`insert into public.instagram_token (access_token, expires_at) values ('dup', now() + interval '1 day')`),
      ),
    );
    expect(dup.code).toBe("23505"); // the default id 1 is already taken

    for (const bad of ["", "x".repeat(1001)]) {
      const err = await pgErrorOf(() =>
        asService((tx) => tx.query(`update public.instagram_token set access_token = $1 where id = 1`, [bad])),
      );
      expect({ len: bad.length, code: err.code }).toEqual({ len: bad.length, code: "23514" });
    }
    const nullTok = await pgErrorOf(() =>
      asService((tx) => tx.query(`update public.instagram_token set access_token = null where id = 1`)),
    );
    expect(nullTok.code).toBe("23502");
    const nullExp = await pgErrorOf(() =>
      asService((tx) => tx.query(`update public.instagram_token set expires_at = null where id = 1`)),
    );
    expect(nullExp.code).toBe("23502");

    expect(await stored()).toEqual([{ id: 1, access_token: TOKEN, env_token_sha256: "abc123" }]);
  });
});

describe("instagram_token_status", () => {
  it("instagram_token_status gives the admin expires_at and refreshed_at, never the token", async () => {
    const res = await asAdmin(db, admin, (tx) =>
      tx.query<Record<string, unknown>>(`select * from public.instagram_token_status()`),
    );
    expect(res.rows).toHaveLength(1);
    expect(Object.keys(res.rows[0]).sort()).toEqual(["expires_at", "refreshed_at"]);
    expect(new Date(res.rows[0].expires_at as string).toISOString()).toBe("2027-01-25T00:00:00.000Z");
    expect(new Date(res.rows[0].refreshed_at as string).toISOString()).toBe("2026-11-26T00:00:00.000Z");
    expect(JSON.stringify(res.rows)).not.toContain(TOKEN);
    expect(JSON.stringify(res.rows)).not.toContain("abc123");

    // no row stored yet: no rows, not an error
    await db.exec(`delete from public.instagram_token`);
    const empty = await asAdmin(db, admin, (tx) => tx.query(`select * from public.instagram_token_status()`));
    expect(empty.rows).toEqual([]);

    // definer with an empty search_path, returning only the two timestamps
    const [fn] = await asSuper<{ definer: boolean; config: string[] | null; result: string }>(
      db,
      `select p.prosecdef as definer, p.proconfig as config, pg_get_function_result(p.oid) as result
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'instagram_token_status'`,
    );
    expect(fn.definer).toBe(true);
    expect(fn.config).toContainEqual(expect.stringMatching(/^search_path=(""|)$/));
    expect(fn.result).not.toMatch(/access_token|env_token/);
  });

  it("users get 42501 and anon cannot execute it", async () => {
    const user = await pgErrorOf(() => asUser(db, alice, (tx) => tx.query(`select * from public.instagram_token_status()`)));
    expect(user.code).toBe("42501");
    const anon = await pgErrorOf(() => asAnon(db, (tx) => tx.query(`select * from public.instagram_token_status()`)));
    expect(anon.code).toBe("42501");

    const [privs] = await asSuper<{ pub: boolean; anon: boolean; authed: boolean }>(
      db,
      `select exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                      where a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authed
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'instagram_token_status'`,
    );
    expect(privs).toEqual({ pub: false, anon: false, authed: true });
  });
});
