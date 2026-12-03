// @vitest-environment node
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import {
  asAdmin, asAnon, asSuper, asUser, banUser, createDb, createUser, expectBlockedWrite, insertRecipe, makeAdmin, pgErrorOf,
  seedRemix, uploadObject, type Tx,
} from "./helpers/db";

/*
 * Task 4 slice A contract (supabase/migrations/20261203000001_account_data.sql).
 *
 *   export_my_data() returns jsonb
 *     security INVOKER, search_path = ''. Execute: authenticated only (not public, not anon).
 *     Raises 28000 when auth.uid() is null. Every subquery filters on auth.uid() explicitly, so an
 *     admin (who reads everything through RLS) still gets only their own rows. Keys:
 *       profile          { name, avatar_url, diet_prefs, plan, created_at }
 *       folders          [{ id, name, created_at }]
 *       saves            [{ recipe_slug, recipe_title, folder_id, created_at }]
 *       outside_recipes  [<every column of the caller's outside recipes>]
 *       remixes          [{ recipe_slug, changes, photo_path, status, challenge_id, ai_verdict,
 *                           ai_reason, hidden_by, created_at }]
 *       likes            [{ remix_id, created_at }]                 (the caller's own likes)
 *       reports          [{ remix_id, reason, created_at }]         (reports the caller made)
 *       usage            [{ kind, period, count }]
 *       ban              { reason, created_at } or null             (never banned_by)
 *     Lists are [] (never null) when empty. Never: who liked or reported the caller's remixes, or
 *     who banned them.
 *
 *   prepare_account_deletion() returns setof text
 *     security DEFINER, search_path = '', takes no arguments, acts on auth.uid() only.
 *     Execute: authenticated only. Raises 28000 when signed out and SMA01
 *     (admins_cannot_self_delete) for admins. Deletes recipes where source = 'outside' and
 *     owner_id = uid, then remixes where user_id = uid (likes and reports on them cascade; a
 *     challenge winner is cleared). Returns storage.objects.name for bucket 'remix-photos' and
 *     name like uid || '/%' (used or not). Other buckets and other users are never touched.
 */

let db: PGlite;
let admin: string;
let shefRecipe: { id: string; slug: string };
let draftRecipe: { id: string; slug: string };

type Exported = {
  profile: Record<string, unknown> | null;
  folders: Array<Record<string, unknown>>;
  saves: Array<Record<string, unknown>>;
  outside_recipes: Array<Record<string, unknown>>;
  remixes: Array<Record<string, unknown>>;
  likes: Array<Record<string, unknown>>;
  reports: Array<Record<string, unknown>>;
  usage: Array<Record<string, unknown>>;
  ban: Record<string, unknown> | null;
};

const exportSql = (tx: Tx) => tx.query<{ data: Exported }>(`select public.export_my_data() as data`);
const prepareSql = (tx: Tx) => tx.query<{ name: string }>(`select name from public.prepare_account_deletion() as name`);

async function exportAs(uid: string): Promise<Exported> {
  const res = await asUser(db, uid, exportSql);
  const data = res.rows[0].data;
  return (typeof data === "string" ? JSON.parse(data) : data) as Exported;
}
async function prepareAs(uid: string): Promise<string[]> {
  const res = await asUser(db, uid, prepareSql);
  return res.rows.map((r) => r.name).sort();
}

type Seeded = {
  folderId: string;
  outsideId: string;
  outsideSlug: string;
  remixId: string;
  photo: string;
  pendingRemixId: string;
  pendingPhoto: string;
  orphanPhoto: string;
};

/**
 * Gives `uid` one of everything: a profile name, a folder, a save (into the folder), an outside
 * recipe, an approved remix and a pending remix (each with a photo), an unused uploaded photo and a
 * usage row. Names and text include `tag` so leaks between users are easy to spot.
 */
async function seedEverything(uid: string, tag: string): Promise<Seeded> {
  await asSuper(db, `update public.profiles set name = $2, avatar_url = $3, diet_prefs = $4 where id = $1`, [
    uid,
    `Name ${tag}`,
    `https://example.com/${tag}.png`,
    ["vegetarian"],
  ]);
  const [folder] = await asSuper<{ id: string }>(
    db,
    `insert into public.folders (user_id, name) values ($1, $2) returning id`,
    [uid, `Folder ${tag}`],
  );
  await asSuper(db, `insert into public.saves (user_id, recipe_id, folder_id) values ($1, $2, $3)`, [uid, shefRecipe.id, folder.id]);
  // An earlier month, so it does not use up this month's outside_reel allowance.
  const outside = await insertRecipe(db, {
    source: "outside",
    owner_id: uid,
    title: `Reel ${tag}`,
    created_at: "2026-01-15T00:00:00Z",
  });
  const approved = await seedRemix(db, { recipe_id: shefRecipe.id, user_id: uid, status: "approved", changes: `changes ${tag}` });
  const pending = await seedRemix(db, { recipe_id: shefRecipe.id, user_id: uid, status: "pending", changes: `pending ${tag}` });
  const orphan = await uploadObject(db, uid);
  await asSuper(db, `insert into public.usage (user_id, kind, period, count) values ($1, 'remix', '2026-12', 2)`, [uid]);
  return {
    folderId: folder.id,
    outsideId: outside.id,
    outsideSlug: outside.slug,
    remixId: approved.id,
    photo: approved.photo_path,
    pendingRemixId: pending.id,
    pendingPhoto: pending.photo_path,
    orphanPhoto: orphan,
  };
}

const like = (uid: string, remixId: string) =>
  asSuper(db, `insert into public.likes (user_id, remix_id) values ($1, $2)`, [uid, remixId]);
const report = (uid: string, remixId: string, reason = "not food") =>
  asSuper(db, `insert into public.remix_reports (remix_id, user_id, reason) values ($1, $2, $3)`, [remixId, uid, reason]);

const count = async (sql: string, params: unknown[]) =>
  Number((await asSuper<{ n: number | string }>(db, `select count(*) as n from (${sql}) q`, params))[0].n);

beforeAll(async () => {
  db = await createDb();
  admin = await createUser(db, { meta: { name: "Shef" } });
  await makeAdmin(db, admin);
  shefRecipe = await insertRecipe(db, { status: "live", title: "Masala Chai" });
  draftRecipe = await insertRecipe(db, { status: "draft", title: "Secret Draft" });
});

describe("export_my_data", () => {
  it("export_my_data returns the caller's profile, folders, saves, outside recipes, remixes, likes, reports, usage and ban", async () => {
    const alice = await createUser(db);
    const bob = await createUser(db);
    const a = await seedEverything(alice, "alice");
    const b = await seedEverything(bob, "bob");
    await like(alice, b.remixId);
    await report(alice, b.remixId, "looks like a stock photo");
    await banUser(db, alice, { reason: "spam links", by: admin });

    const data = await exportAs(alice);
    expect(Object.keys(data).sort()).toEqual(
      ["ban", "folders", "likes", "outside_recipes", "profile", "remixes", "reports", "saves", "usage"].sort(),
    );

    expect(data.profile).toMatchObject({ name: "Name alice", avatar_url: "https://example.com/alice.png", diet_prefs: ["vegetarian"], plan: "free" });
    expect(data.profile).toHaveProperty("created_at");

    expect(data.folders).toHaveLength(1);
    expect(data.folders[0]).toMatchObject({ name: "Folder alice" });

    expect(data.saves).toHaveLength(1);
    expect(data.saves[0]).toMatchObject({ recipe_slug: shefRecipe.slug, recipe_title: "Masala Chai", folder_id: a.folderId });

    expect(data.outside_recipes).toHaveLength(1);
    expect(data.outside_recipes[0]).toMatchObject({ id: a.outsideId, slug: a.outsideSlug, title: "Reel alice", source: "outside" });
    // all columns of the recipe row
    for (const col of ["ingredients", "steps", "reel_url", "created_at", "owner_id"]) {
      expect(data.outside_recipes[0]).toHaveProperty(col);
    }

    expect(data.remixes).toHaveLength(2);
    const byChanges = Object.fromEntries(data.remixes.map((r) => [r.changes as string, r]));
    expect(byChanges["changes alice"]).toMatchObject({ recipe_slug: shefRecipe.slug, photo_path: a.photo, status: "approved" });
    expect(byChanges["pending alice"]).toMatchObject({ recipe_slug: shefRecipe.slug, photo_path: a.pendingPhoto, status: "pending" });
    for (const r of data.remixes) {
      for (const col of ["challenge_id", "ai_verdict", "ai_reason", "hidden_by", "created_at"]) expect(r).toHaveProperty(col);
    }

    expect(data.likes).toHaveLength(1);
    expect(data.likes[0]).toMatchObject({ remix_id: b.remixId });
    expect(data.reports).toHaveLength(1);
    expect(data.reports[0]).toMatchObject({ remix_id: b.remixId, reason: "looks like a stock photo" });

    expect(data.usage).toEqual([expect.objectContaining({ kind: "remix", period: "2026-12", count: 2 })]);

    expect(data.ban).toMatchObject({ reason: "spam links" });
    expect(data.ban).toHaveProperty("created_at");
  });

  it("export_my_data gives empty lists and a null ban to a new user", async () => {
    const fresh = await createUser(db, { meta: { name: "New Cook" } });
    const data = await exportAs(fresh);
    expect(data.profile).toMatchObject({ name: "New Cook" });
    for (const key of ["folders", "saves", "outside_recipes", "remixes", "likes", "reports", "usage"] as const) {
      expect({ key, value: data[key] }).toEqual({ key, value: [] });
    }
    expect(data.ban).toBeNull();
  });

  it("export_my_data never includes another user's rows, even when called by an admin", async () => {
    const alice = await createUser(db);
    const bob = await createUser(db);
    const a = await seedEverything(alice, "alice2");
    const b = await seedEverything(bob, "bob2");
    await like(alice, b.remixId);
    await report(alice, b.remixId);
    await banUser(db, alice, { by: admin });

    // the admin has a little data of their own, and can see everyone's rows through RLS
    await asSuper(db, `insert into public.folders (user_id, name) values ($1, 'Folder admin')`, [admin]);
    const adminSees = await asAdmin(db, admin, (tx) =>
      tx.query<{ n: number | string }>(`select count(*) as n from public.remixes where user_id <> $1`, [admin]),
    );
    expect(Number(adminSees.rows[0].n)).toBeGreaterThan(0); // proves the filter is needed

    const mine = await asAdmin(db, admin, exportSql);
    const data = mine.rows[0].data as Exported;
    expect(data.profile).toMatchObject({ name: "Shef" });
    expect(data.folders.map((f) => f.name)).toEqual(["Folder admin"]);
    expect(data.saves).toEqual([]);
    expect(data.outside_recipes).toEqual([]);
    expect(data.remixes).toEqual([]);
    expect(data.likes).toEqual([]);
    expect(data.reports).toEqual([]);
    expect(data.usage).toEqual([]);
    expect(data.ban).toBeNull();
    const adminJson = JSON.stringify(data);
    for (const leak of [alice, bob, "alice2", "bob2", a.outsideId, b.outsideId, a.remixId, b.remixId, a.photo, b.photo]) {
      expect({ leak, found: adminJson.includes(leak) }).toEqual({ leak, found: false });
    }

    // another plain user: only bob's own rows, nothing of alice's
    const bobData = await exportAs(bob);
    expect(bobData.folders.map((f) => f.name)).toEqual(["Folder bob2"]);
    expect(bobData.outside_recipes.map((r) => r.id)).toEqual([b.outsideId]);
    expect(bobData.likes).toEqual([]);
    expect(bobData.reports).toEqual([]);
    expect(bobData.ban).toBeNull();
    const bobJson = JSON.stringify(bobData);
    for (const leak of [alice, "alice2", a.outsideId, a.remixId, a.photo, a.folderId]) {
      expect({ leak, found: bobJson.includes(leak) }).toEqual({ leak, found: false });
    }
  });

  it("export_my_data leaves out who liked or reported the caller's remixes and who banned them", async () => {
    const alice = await createUser(db);
    const bob = await createUser(db);
    const carol = await createUser(db);
    const a = await seedEverything(alice, "alice3");
    await like(bob, a.remixId);
    await like(carol, a.remixId);
    await report(bob, a.remixId, "bob reported this");
    await banUser(db, alice, { reason: "rude", by: admin });

    const data = await exportAs(alice);
    const json = JSON.stringify(data);
    for (const who of [bob, carol, admin, "bob reported this"]) {
      expect({ who, found: json.includes(who) }).toEqual({ who, found: false });
    }
    expect(data.likes).toEqual([]); // alice liked nothing herself
    expect(data.reports).toEqual([]); // alice reported nothing herself
    expect(data.ban).not.toHaveProperty("banned_by");
    expect(Object.keys(data.ban ?? {}).sort()).toEqual(["created_at", "reason"]);
  });

  it("export_my_data reads saves of recipes the caller can no longer see without failing", async () => {
    const dan = await createUser(db);
    await asSuper(db, `insert into public.saves (user_id, recipe_id) values ($1, $2)`, [dan, draftRecipe.id]);
    const data = await exportAs(dan);
    expect(data.saves).toHaveLength(1);
    // the draft's title is not revealed through the export
    expect(JSON.stringify(data)).not.toContain("Secret Draft");
  });

  it("anon cannot execute export_my_data or prepare_account_deletion", async () => {
    const alice = await createUser(db);
    await seedEverything(alice, "alice4");
    for (const run of [() => asAnon(db, exportSql), () => asAnon(db, prepareSql)]) {
      const err = await pgErrorOf(run);
      expect(err.code).toBe("42501");
    }
    const [priv] = await asSuper<Record<string, boolean>>(
      db,
      `select has_function_privilege('anon', 'public.export_my_data()', 'execute') as export_anon,
              has_function_privilege('authenticated', 'public.export_my_data()', 'execute') as export_authed,
              has_function_privilege('anon', 'public.prepare_account_deletion()', 'execute') as prepare_anon,
              has_function_privilege('authenticated', 'public.prepare_account_deletion()', 'execute') as prepare_authed`,
    );
    expect(priv).toEqual({ export_anon: false, export_authed: true, prepare_anon: false, prepare_authed: true });
    // nothing of alice's was touched
    expect(await count(`select 1 from public.remixes where user_id = $1`, [alice])).toBe(2);
    expect(await count(`select 1 from public.recipes where owner_id = $1`, [alice])).toBe(1);
  });

  it("both functions raise 28000 for a signed-in role with no user id, and pin search_path", async () => {
    for (const fn of [exportSql, prepareSql]) {
      const err = await pgErrorOf(() =>
        db.transaction(async (tx) => {
          await tx.query(`set local role authenticated`);
          await tx.query(`select set_config('request.jwt.claim.sub', '', true)`);
          return fn(tx);
        }),
      );
      expect(err.code).toBe("28000");
    }
    const rows = await asSuper<{ name: string; definer: boolean; config: string[] | null; nargs: number }>(
      db,
      `select p.proname as name, p.prosecdef as definer, p.proconfig as config, p.pronargs as nargs
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname in ('export_my_data', 'prepare_account_deletion')
       order by 1`,
    );
    // one function each, no overloads that take a user id
    expect(rows.map((r) => ({ name: r.name, nargs: r.nargs }))).toEqual([
      { name: "export_my_data", nargs: 0 },
      { name: "prepare_account_deletion", nargs: 0 },
    ]);
    expect(rows.find((r) => r.name === "export_my_data")!.definer).toBe(false);
    expect(rows.find((r) => r.name === "prepare_account_deletion")!.definer).toBe(true);
    for (const r of rows) {
      expect((r.config ?? []).filter((c) => c.startsWith("search_path="))).toEqual([expect.stringMatching(/^search_path=(""|)$/)]);
    }
  });

  it("a banned user can still export their data and prepare deletion", async () => {
    const banned = await createUser(db);
    const s = await seedEverything(banned, "banned");
    await banUser(db, banned, { by: admin });
    const data = await exportAs(banned);
    expect(data.remixes).toHaveLength(2);
    expect(data.ban).not.toBeNull();
    expect(await prepareAs(banned)).toEqual([s.photo, s.pendingPhoto, s.orphanPhoto].sort());
    expect(await count(`select 1 from public.remixes where user_id = $1`, [banned])).toBe(0);
  });
});

describe("prepare_account_deletion", () => {
  it("prepare_account_deletion deletes the caller's outside recipes and remixes and returns their remix-photos object names", async () => {
    const carol = await createUser(db);
    const bob = await createUser(db);
    const c = await seedEverything(carol, "carol");
    await like(bob, c.remixId);
    await report(bob, c.remixId);
    // same folder name in another bucket: not a remix photo, never returned
    await asSuper(db, `insert into storage.objects (bucket_id, name, owner) values ('drafts', $1, null)`, [`${carol}/draft.jpg`]);

    const names = await prepareAs(carol);
    expect(names).toEqual([c.photo, c.pendingPhoto, c.orphanPhoto].sort());

    expect(await count(`select 1 from public.recipes where id = $1`, [c.outsideId])).toBe(0);
    expect(await count(`select 1 from public.recipes where owner_id = $1 and source = 'outside'`, [carol])).toBe(0);
    expect(await count(`select 1 from public.remixes where user_id = $1`, [carol])).toBe(0);
    // likes and reports on her remixes went with them
    expect(await count(`select 1 from public.likes where remix_id = $1`, [c.remixId])).toBe(0);
    expect(await count(`select 1 from public.remix_reports where remix_id = $1`, [c.remixId])).toBe(0);
    // the account itself is still there (the auth user is deleted later, by the server)
    expect(await count(`select 1 from public.profiles where id = $1`, [carol])).toBe(1);
    // the Shef recipe she remixed is untouched
    expect(await count(`select 1 from public.recipes where id = $1`, [shefRecipe.id])).toBe(1);

    // running it again is safe and returns the photos still in the folder
    expect(await prepareAs(carol)).toEqual([c.photo, c.pendingPhoto, c.orphanPhoto].sort());
  });

  it("prepare_account_deletion never touches another user's rows or photos", async () => {
    const carol = await createUser(db);
    const bob = await createUser(db);
    const c = await seedEverything(carol, "carol2");
    const b = await seedEverything(bob, "bob3");
    await like(carol, b.remixId);
    await like(bob, b.remixId);
    // an object in bob's folder whose path mentions carol's id further down
    const sneaky = await uploadObject(db, bob, { name: `${bob}/${carol}/x.jpg` });

    const names = await prepareAs(carol);
    expect(names).toEqual([c.photo, c.pendingPhoto, c.orphanPhoto].sort());
    expect(names).not.toContain(sneaky);
    for (const n of names) expect(n.startsWith(`${carol}/`)).toBe(true);

    expect(await count(`select 1 from public.recipes where id = $1`, [b.outsideId])).toBe(1);
    expect(await count(`select 1 from public.remixes where user_id = $1`, [bob])).toBe(2);
    expect(await count(`select 1 from public.likes where remix_id = $1 and user_id = $2`, [b.remixId, bob])).toBe(1);
    expect(await count(`select 1 from public.folders where user_id = $1`, [bob])).toBe(1);
    expect(
      await count(`select 1 from storage.objects where bucket_id = 'remix-photos' and name like $1`, [`${bob}/%`]),
    ).toBe(4);
  });

  it("prepare_account_deletion refuses admins with SMA01", async () => {
    const helper = await createUser(db);
    await makeAdmin(db, helper);
    const h = await seedEverything(helper, "helper");
    const err = await pgErrorOf(() => asAdmin(db, helper, prepareSql));
    expect(err.code).toBe("SMA01");
    expect(err.message).toMatch(/admins_cannot_self_delete/);
    expect(await count(`select 1 from public.recipes where id = $1`, [h.outsideId])).toBe(1);
    expect(await count(`select 1 from public.remixes where user_id = $1`, [helper])).toBe(2);
  });

  it("after prepare the owner can delete their photos through storage RLS", async () => {
    const erin = await createUser(db);
    const bob = await createUser(db);
    const e = await seedEverything(erin, "erin");
    const deletePhotos = (uid: string, names: string[]) =>
      asUser(db, uid, (tx) =>
        tx.query(`delete from storage.objects where bucket_id = 'remix-photos' and name = any($1)`, [names]),
      );

    // before prepare, a photo a remix still uses cannot be deleted
    await expectBlockedWrite(() => deletePhotos(erin, [e.photo]));
    expect(await count(`select 1 from storage.objects where name = $1`, [e.photo])).toBe(1);

    const names = await prepareAs(erin);

    // another user cannot delete them, even now
    await expectBlockedWrite(() => deletePhotos(bob, names));
    expect(await count(`select 1 from storage.objects where bucket_id = 'remix-photos' and name like $1`, [`${erin}/%`])).toBe(3);

    const res = await deletePhotos(erin, names);
    expect(res.affectedRows).toBe(3);
    expect(await count(`select 1 from storage.objects where bucket_id = 'remix-photos' and name like $1`, [`${erin}/%`])).toBe(0);
  });

  it("after prepare and deleting the auth user, no public row references the user", async () => {
    const fay = await createUser(db);
    const bob = await createUser(db);
    const f = await seedEverything(fay, "fay");
    const b = await seedEverything(bob, "bob4");
    await like(fay, b.remixId);
    await report(fay, b.remixId);
    await like(bob, f.remixId);
    await banUser(db, fay, { by: admin });

    const names = await prepareAs(fay);
    await asUser(db, fay, (tx) =>
      tx.query(`delete from storage.objects where bucket_id = 'remix-photos' and name = any($1)`, [names]),
    );
    await asSuper(db, `delete from auth.users where id = $1`, [fay]);

    // every column in public that references profiles or auth.users
    const fks = await asSuper<{ tbl: string; col: string }>(
      db,
      `select c.conrelid::regclass::text as tbl, a.attname as col
       from pg_constraint c
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
       join pg_namespace n on n.oid = (select relnamespace from pg_class where oid = c.conrelid)
       where c.contype = 'f' and n.nspname = 'public'
         and c.confrelid in ('public.profiles'::regclass, 'auth.users'::regclass)
       order by 1, 2`,
    );
    const pairs = fks.map((r) => `${r.tbl.replace(/^public\./, "")}.${r.col}`);
    for (const expected of [
      "profiles.id", "folders.user_id", "saves.user_id", "recipes.owner_id", "remixes.user_id", "likes.user_id",
      "usage.user_id", "bans.user_id", "bans.banned_by", "remix_reports.user_id",
    ]) {
      expect(pairs).toContain(expected);
    }
    for (const { tbl, col } of fks) {
      const n = await count(`select 1 from ${tbl} where ${col} = $1`, [fay]);
      expect({ ref: `${tbl}.${col}`, rows: n }).toEqual({ ref: `${tbl}.${col}`, rows: 0 });
    }
    // the outside recipe was deleted, not left behind with no owner
    expect(await count(`select 1 from public.recipes where id = $1`, [f.outsideId])).toBe(0);
    expect(await count(`select 1 from public.remixes where photo_path like $1`, [`${fay}/%`])).toBe(0);
    expect(await count(`select 1 from storage.objects where bucket_id = 'remix-photos' and name like $1`, [`${fay}/%`])).toBe(0);
    // bob's own things are still there (minus fay's like on his remix)
    expect(await count(`select 1 from public.remixes where user_id = $1`, [bob])).toBe(2);
    expect(await count(`select 1 from public.likes where remix_id = $1`, [b.remixId])).toBe(0);
  });

  it("deleting a user who won a challenge keeps the challenge and clears the winner", async () => {
    const gus = await createUser(db);
    const [challenge] = await asSuper<{ id: string }>(
      db,
      `insert into public.challenges (base_recipe_id, title, starts_on, ends_on)
       values ($1, 'Chai week', '2026-01-05', '2026-01-11') returning id`,
      [shefRecipe.id],
    );
    const win = await seedRemix(db, {
      recipe_id: shefRecipe.id,
      user_id: gus,
      status: "approved",
      challenge_id: challenge.id,
      created_at: "2026-01-07T00:00:00Z",
    });
    await asSuper(db, `update public.challenges set winner_remix_id = $2 where id = $1`, [challenge.id, win.id]);

    const names = await prepareAs(gus);
    expect(names).toEqual([win.photo_path]);
    const [after] = await asSuper<{ id: string; winner_remix_id: string | null; title: string }>(
      db,
      `select id, winner_remix_id, title from public.challenges where id = $1`,
      [challenge.id],
    );
    expect(after).toEqual({ id: challenge.id, winner_remix_id: null, title: "Chai week" });

    await asUser(db, gus, (tx) =>
      tx.query(`delete from storage.objects where bucket_id = 'remix-photos' and name = any($1)`, [names]),
    );
    await asSuper(db, `delete from auth.users where id = $1`, [gus]);
    expect(await count(`select 1 from public.challenges where id = $1`, [challenge.id])).toBe(1);
  });
});
