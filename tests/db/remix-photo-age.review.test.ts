// @vitest-environment node
import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import {
  asSuper, asUser, createDb, createUser, insertRecipe, migrationFiles, pgErrorOf, uploadObject, uuid, type Tx,
} from "./helpers/db";

/*
 * Task 4 slice E review: supabase/migrations/20261203000008_<name>.sql (000007 belongs to slice D).
 * Closes the race between the 24-hour orphan cleanup and a remix posted with an old upload:
 * - remixes_before_insert (anon/authenticated inserts) also requires the photo object to have been
 *   created within the last 12 hours; an older photo is refused like a missing one
 *   ('remix photo not found', 23503) and spends no usage. Everything else is unchanged
 *   (superuser/service_role seeding is still left alone).
 * - orphan_remix_photos clamps p_older_than to at least 24 hours (a shorter, null or negative
 *   interval counts as 24 hours), and lists only names shaped
 *   <uuid>/<uuid>.(jpg|png|webp) (checked in SQL), whatever else is in the bucket.
 * Still security definer, search_path = '', service_role only.
 */

let db: PGlite;
let alice: string;
let recipeId: string;

const asService = <T>(fn: (tx: Tx) => Promise<T>) =>
  db.transaction(async (tx) => {
    await tx.query(`set local role service_role`);
    await tx.query(`select set_config('request.jwt.claim.sub', '', true)`);
    return fn(tx);
  });

async function orphans(args = ""): Promise<string[]> {
  const res = await asService((tx) => tx.query<{ name: string }>(`select o as name from public.orphan_remix_photos(${args}) as o`));
  return res.rows.map((r) => r.name);
}

async function object(name: string, ago: string): Promise<string> {
  await asSuper(
    db,
    `insert into storage.objects (bucket_id, name, owner, created_at) values ('remix-photos', $1, $2, now() - $3::interval)`,
    [name, alice, ago],
  );
  return name;
}

async function post(path: string) {
  return asUser(db, alice, (tx) =>
    tx.query(`insert into public.remixes (recipe_id, photo_path, changes) values ($1, $2, 'less chilli')`, [recipeId, path]),
  );
}

async function remixesUsed(): Promise<number> {
  const rows = await asSuper<{ count: number }>(
    db,
    `select count from public.usage where user_id = $1 and kind = 'remix' and period = public.usage_period('remix', now())`,
    [alice],
  );
  return rows[0]?.count ?? 0;
}

beforeEach(async () => {
  db = await createDb();
  alice = await createUser(db, { meta: { name: "Alice" } });
  recipeId = (await insertRecipe(db)).id;
});

describe("migration 20261203000008 (task 4 review)", () => {
  it("is in the slot after slice D's 000007", () => {
    expect(migrationFiles().some((f) => f.startsWith("20261203000008_"))).toBe(true);
  });
});

describe("remixes_before_insert: photo age (task 4 review)", () => {
  it("refuses a remix whose photo was uploaded more than 12 hours ago, and spends nothing", async () => {
    const old = await object(`${alice}/${uuid()}.jpg`, "13 hours");
    const err = await pgErrorOf(() => post(old));
    expect(err.code).toBe("23503");
    expect(await remixesUsed()).toBe(0);
    const [{ n }] = await asSuper<{ n: number }>(db, `select count(*)::int as n from public.remixes`);
    expect(n).toBe(0);

    const days = await object(`${alice}/${uuid()}.jpg`, "3 days");
    expect((await pgErrorOf(() => post(days))).code).toBe("23503");
  });

  it("still accepts a photo uploaded within the last 12 hours", async () => {
    const recent = await object(`${alice}/${uuid()}.jpg`, "11 hours");
    await expect(post(recent)).resolves.toBeDefined();
    const fresh = await uploadObject(db, alice);
    await expect(post(fresh)).resolves.toBeDefined();
    expect(await remixesUsed()).toBe(2);
  });
});

describe("orphan_remix_photos (task 4 review)", () => {
  it("never goes below 24 hours, whatever p_older_than says", async () => {
    const hours2 = await object(`${alice}/${uuid()}.jpg`, "2 hours");
    const hours23 = await object(`${alice}/${uuid()}.jpg`, "23 hours");
    const day2 = await object(`${alice}/${uuid()}.jpg`, "2 days");
    for (const arg of [`p_older_than => interval '1 hour'`, `p_older_than => interval '0 seconds'`, `p_older_than => interval '-1 day'`, `p_older_than => null`]) {
      const listed = await orphans(arg);
      expect({ arg, listed }).toEqual({ arg, listed: [day2] });
      expect(listed).not.toContain(hours2);
      expect(listed).not.toContain(hours23);
    }
    // longer windows still work
    expect(await orphans(`p_older_than => interval '3 days'`)).toEqual([]);
  });

  it("lists only <uuid>/<uuid>.(jpg|png|webp) names", async () => {
    const u = uuid();
    const good = [
      await object(`${alice}/${uuid()}.jpg`, "5 days"),
      await object(`${u}/${uuid()}.png`, "4 days"),
      await object(`${alice}/${uuid()}.webp`, "3 days"),
    ];
    for (const bad of [
      `${alice}/garlic.jpg`,
      `${alice}/${uuid()}.gif`,
      `${alice}/${uuid()}.jpeg`,
      `${alice}/${uuid()}.jpg.exe`,
      `${alice}/sub/${uuid()}.jpg`,
      `${uuid()}.jpg`,
      `not-a-uuid/${uuid()}.jpg`,
      `${alice}/${uuid()}`,
      `${alice}/${uuid()}.jpg/x`,
    ]) {
      await object(bad, "6 days");
    }
    expect(await orphans()).toEqual(good);
  });
});
