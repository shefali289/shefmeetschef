// @vitest-environment node
import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import {
  asAdmin, asAnon, asSuper, asUser, createDb, createUser, insertRecipe, makeAdmin, migrationFiles, pgErrorOf, seedRemix,
  uuid, type Tx,
} from "./helpers/db";

/*
 * Task 4 slice E contract: supabase/migrations/20261203000004_orphan_photos.sql
 *
 *   orphan_remix_photos(p_older_than interval default '24 hours', p_limit integer default 500)
 *     returns setof text
 *   security definer, search_path = ''. Returns storage.objects names in the 'remix-photos' bucket
 *   whose created_at is older than now() - p_older_than and that no public.remixes.photo_path
 *   uses (whatever the remix's status), oldest first. p_limit is clamped to 1..1000 (null counts
 *   as the default). Execute revoked from public, anon and authenticated; granted to service_role.
 */

const MIGRATION = "20261203000004_orphan_photos.sql";

let db: PGlite;
let alice: string;
let admin: string;
let recipeId: string;

const asService = <T>(fn: (tx: Tx) => Promise<T>) =>
  db.transaction(async (tx) => {
    await tx.query(`set local role service_role`);
    await tx.query(`select set_config('request.jwt.claim.sub', '', true)`);
    return fn(tx);
  });

/** Calls orphan_remix_photos as the service role with the given SQL arguments. */
async function orphans(args = "", params: unknown[] = []): Promise<string[]> {
  const res = await asService((tx) =>
    tx.query<{ name: string }>(`select o as name from public.orphan_remix_photos(${args}) as o`, params),
  );
  return res.rows.map((r) => r.name);
}

/** A storage object created `ago` before now (a Postgres interval), as the Storage API would leave it. */
async function object(bucket: string, name: string, ago: string): Promise<string> {
  await asSuper(
    db,
    `insert into storage.objects (bucket_id, name, owner, created_at) values ($1, $2, $3, now() - $4::interval)`,
    [bucket, name, alice, ago],
  );
  return name;
}

const photoName = () => `${alice}/${uuid()}.jpg`;

beforeEach(async () => {
  db = await createDb();
  alice = await createUser(db, { meta: { name: "Alice" } });
  admin = await createUser(db, { meta: { name: "Shef" } });
  await makeAdmin(db, admin);
  recipeId = (await insertRecipe(db)).id;
});

describe("orphan_remix_photos", () => {
  it("is in slice E's reserved slot", () => {
    expect(migrationFiles()).toContain(MIGRATION);
  });

  it("lists remix-photos objects older than 24 hours that no remix uses", async () => {
    const day2 = await object("remix-photos", photoName(), "2 days");
    const hours25 = await object("remix-photos", photoName(), "25 hours");
    const week = await object("remix-photos", photoName(), "7 days");

    // oldest first
    expect(await orphans()).toEqual([week, day2, hours25]);
    // the defaults are 24 hours and 500
    expect(await orphans(`p_older_than => interval '24 hours', p_limit => 500`)).toEqual([week, day2, hours25]);
    // a longer window leaves the newer ones out
    expect(await orphans(`p_older_than => interval '36 hours'`)).toEqual([week, day2]);
  });

  it("never lists photos a remix uses, photos newer than 24 hours, or other buckets", async () => {
    const orphan = await object("remix-photos", photoName(), "3 days");
    // in use by remixes in every status, all uploaded long ago
    const used: string[] = [];
    for (const status of ["pending", "approved", "hidden"] as const) {
      const r = await seedRemix(db, { recipe_id: recipeId, user_id: alice, status });
      await asSuper(db, `update storage.objects set created_at = now() - interval '10 days' where name = $1`, [r.photo_path]);
      used.push(r.photo_path);
    }
    // newer than 24 hours (a cook may still be posting the remix)
    await object("remix-photos", photoName(), "1 hour");
    await object("remix-photos", photoName(), "23 hours 59 minutes");
    // other buckets, old and unused
    await object("recipe-images", `${uuid()}.jpg`, "30 days");
    await object("drafts", `${alice}/${uuid()}.jpg`, "30 days");

    const listed = await orphans();
    expect(listed).toEqual([orphan]);
    for (const u of used) expect(listed).not.toContain(u);
  });

  it("the limit is clamped to 1..1000", async () => {
    await asSuper(
      db,
      `insert into storage.objects (bucket_id, name, owner, created_at)
       select 'remix-photos', $1 || '/' || gen_random_uuid() || '.jpg', $1::uuid, now() - interval '2 days' - (g || ' seconds')::interval
       from generate_series(1, 1005) g`,
      [alice],
    );
    expect(await orphans(`p_limit => 2`)).toHaveLength(2);
    expect(await orphans(`p_limit => 0`)).toHaveLength(1);
    expect(await orphans(`p_limit => -50`)).toHaveLength(1);
    expect(await orphans(`p_limit => 5000`)).toHaveLength(1000);
    expect(await orphans(`p_limit => 2147483647`)).toHaveLength(1000);
    expect(await orphans()).toHaveLength(500);
    expect(await orphans(`p_limit => null`)).toHaveLength(500);
  });

  it("only service_role can execute it", async () => {
    await object("remix-photos", photoName(), "2 days");
    for (const [who, run] of [
      ["anon", () => asAnon(db, (tx) => tx.query(`select public.orphan_remix_photos()`))],
      ["user", () => asUser(db, alice, (tx) => tx.query(`select public.orphan_remix_photos()`))],
      ["admin", () => asAdmin(db, admin, (tx) => tx.query(`select public.orphan_remix_photos()`))],
    ] as const) {
      const err = await pgErrorOf(run);
      expect({ who, code: err.code }).toEqual({ who, code: "42501" });
    }
    expect(await orphans()).toHaveLength(1);

    const [fn] = await asSuper<{ definer: boolean; config: string[] | null; pub: boolean; anon: boolean; authed: boolean; service: boolean }>(
      db,
      `select p.prosecdef as definer, p.proconfig as config,
              exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                      where a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authed,
              has_function_privilege('service_role', p.oid, 'execute') as service
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'orphan_remix_photos'`,
    );
    expect(fn).toEqual({ definer: true, config: [expect.stringMatching(/^search_path=(""|)$/)], pub: false, anon: false, authed: false, service: true });
  });
});
