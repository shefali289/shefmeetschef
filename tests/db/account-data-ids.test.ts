// @vitest-environment node
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createDb, createUser, insertRecipe, seedRemix } from "./helpers/db";

/*
 * Task 4 slice A review (NIT9): export_my_data includes each remix's id, so the cook can match a
 * remix to its photo link and to their likes and reports. Still only the caller's own remixes.
 */

let db: PGlite;

beforeAll(async () => {
  db = await createDb();
});

describe("export_my_data remix ids (review NIT9)", () => {
  it("export_my_data includes each remix's id", async () => {
    const alice = await createUser(db);
    const bob = await createUser(db);
    const recipe = await insertRecipe(db, { status: "live" });
    const a1 = await seedRemix(db, { recipe_id: recipe.id, user_id: alice, status: "approved" });
    const a2 = await seedRemix(db, { recipe_id: recipe.id, user_id: alice, status: "pending" });
    const b1 = await seedRemix(db, { recipe_id: recipe.id, user_id: bob, status: "approved" });

    const res = await asUser(db, alice, (tx) => tx.query<{ data: { remixes: { id: string; photo_path: string }[] } }>(
      `select public.export_my_data() as data`,
    ));
    const remixes = res.rows[0].data.remixes;
    expect(remixes.map((r) => r.id).sort()).toEqual([a1.id, a2.id].sort());
    expect(remixes.map((r) => r.id)).not.toContain(b1.id);
    const byId = Object.fromEntries(remixes.map((r) => [r.id, r.photo_path]));
    expect(byId[a1.id]).toBe(a1.photo_path);
    expect(byId[a2.id]).toBe(a2.photo_path);
  });
});
