import { describe, expect, it, vi } from "vitest";
import { makeFakeClient, newFakeDb } from "@/test/fake-supabase-rls";

/*
 * Task 4 review (nit 10): loadPublicRemix(supabase, id) lowercases a valid uuid before calling
 * remix_feed and comparing ids, so /remixes/<UPPERCASE> resolves the same as lowercase
 * (remix_feed returns ids in lowercase).
 */

vi.mock("server-only", () => ({}));

import type { SupabaseClient } from "@supabase/supabase-js";
import { loadPublicRemix } from "./feed";

const ID = "aaaaaaaa-0000-4000-8000-00000000000b";
const row = {
  id: ID,
  recipe_id: "11111111-1111-4111-8111-111111111111",
  recipe_slug: "masala-chai",
  recipe_title: "Masala Chai",
  challenge_id: null,
  changes: "Used oat milk.",
  photo_path: "b0000000-0000-4000-8000-000000000002/p.jpg",
  author_name: "Priya",
  like_count: 1,
  created_at: "2026-11-18T01:00:00Z",
};

describe("loadPublicRemix (review)", () => {
  it("an uppercase uuid is lowercased and finds the remix", async () => {
    const db = newFakeDb();
    db.rpcResult.remix_feed = { data: [row], error: null };
    const client = makeFakeClient(db, "anon") as unknown as SupabaseClient;
    const card = await loadPublicRemix(client, ID.toUpperCase());
    expect(db.rpcs[0]?.args).toMatchObject({ p_remix_id: ID });
    expect(card?.id).toBe(ID);
  });
});
