import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/*
 * Contract (src/lib/account/export.ts, server-only):
 *   buildDataExport(deps: ExportDeps): Promise<DataExport>
 *     ExportDeps = {
 *       supabase: the signed-in user's own client (RLS applies) - only rpc() and
 *                 storage.from("remix-photos").createSignedUrls(paths, 3600) (or createSignedUrl) are used;
 *       user: { id, email } from the verified session (getUser);
 *       now?: () => Date;
 *     }
 *   - Calls rpc("export_my_data") once (no arguments that name a user) and never reads tables
 *     itself (no from()).
 *   - Returns { ...<the rpc's jsonb>, email: user.email, exported_at: now().toISOString(),
 *     photo_links: { path, url }[] }. The email and exported_at always come from the session and
 *     the clock, never from the rpc data.
 *   - photo_links: 1-hour (3600 s) signed links for remixes[].photo_path, only for paths inside the
 *     user's own folder ("<user.id>/<name>", no ".." segments). Other paths are never signed. No
 *     photos -> [] and no storage call.
 *   - An rpc error (or no data) throws; nothing partial is returned.
 */

import { buildDataExport } from "./export";

const USER = { id: "a0000000-0000-4000-8000-000000000001", email: "cook@example.com" };
const OTHER = "b0000000-0000-4000-8000-000000000002";

function rpcData(photoPaths: (string | null)[] = []) {
  return {
    profile: { name: "Cook", avatar_url: null, diet_prefs: [], plan: "free", created_at: "2026-11-20T00:00:00Z" },
    folders: [{ id: "f1", name: "Desserts", created_at: "2026-11-21T00:00:00Z" }],
    saves: [],
    outside_recipes: [],
    remixes: photoPaths.map((p, i) => ({ recipe_slug: "masala-chai", changes: `c${i}`, photo_path: p, status: "approved" })),
    likes: [],
    reports: [],
    usage: [],
    ban: null,
  };
}

function fakeClient(opts: { data?: unknown; error?: { message: string } | null } = {}) {
  const signed: { paths: string[]; expiresIn: number }[] = [];
  const bucketsUsed: string[] = [];
  const bucket = {
    createSignedUrls: vi.fn(async (paths: string[], expiresIn: number) => {
      signed.push({ paths, expiresIn });
      return { data: paths.map((p) => ({ path: p, signedUrl: `https://cdn.example/${p}?token=t`, error: null })), error: null };
    }),
    createSignedUrl: vi.fn(async (path: string, expiresIn: number) => {
      signed.push({ paths: [path], expiresIn });
      return { data: { signedUrl: `https://cdn.example/${path}?token=t` }, error: null };
    }),
  };
  const client = {
    rpc: vi.fn(async (_fn: string, _args?: unknown) => ({
      data: opts.error ? null : (opts.data === undefined ? rpcData() : opts.data),
      error: opts.error ?? null,
    })),
    from: vi.fn(() => {
      throw new Error("the export must not read tables directly");
    }),
    storage: {
      from: vi.fn((b: string) => {
        bucketsUsed.push(b);
        return bucket;
      }),
    },
  };
  const signedPaths = () => signed.flatMap((s) => s.paths).sort();
  return { client, signed, signedPaths, bucketsUsed };
}

const NOW = new Date("2026-12-03T08:00:00Z");

describe("buildDataExport", () => {
  it("calls export_my_data with the user's client and adds the verified email and exported_at", async () => {
    const data = { ...rpcData(), email: "spoofed@evil.example", exported_at: "1999-01-01" };
    const { client } = fakeClient({ data });
    const out = await buildDataExport({ supabase: client as never, user: USER, now: () => NOW });

    expect(client.rpc).toHaveBeenCalledTimes(1);
    const [fn, args] = client.rpc.mock.calls[0];
    expect(fn).toBe("export_my_data");
    expect(args === undefined || (typeof args === "object" && args !== null && Object.keys(args).length === 0)).toBe(true);
    expect(client.from).not.toHaveBeenCalled();

    expect(out.email).toBe(USER.email);
    expect(out.exported_at).toBe(NOW.toISOString());
    expect(out.profile).toEqual(rpcData().profile);
    expect(out.folders).toEqual(rpcData().folders);
    expect(out.photo_links).toEqual([]);
  });

  it("adds 1-hour signed links only for photo paths inside the user's folder", async () => {
    const mine1 = `${USER.id}/one.jpg`;
    const mine2 = `${USER.id}/two.png`;
    const paths = [
      mine1,
      mine2,
      `${OTHER}/theirs.jpg`,
      `${USER.id}/../${OTHER}/sneaky.jpg`,
      `${USER.id}x/lookalike.jpg`,
      `/${USER.id}/abs.jpg`,
      null,
    ];
    const { client, signed, signedPaths, bucketsUsed } = fakeClient({ data: rpcData(paths) });
    const out = await buildDataExport({ supabase: client as never, user: USER, now: () => NOW });

    expect(signedPaths()).toEqual([mine1, mine2].sort());
    for (const s of signed) expect(s.expiresIn).toBe(3600);
    expect(new Set(bucketsUsed)).toEqual(new Set(["remix-photos"]));
    const links = out.photo_links as { path: string; url: string }[];
    expect(links.map((l) => l.path).sort()).toEqual([mine1, mine2].sort());
    for (const l of links) expect(l.url).toMatch(/^https:\/\/cdn\.example\//);
  });

  it("no photos means no storage call", async () => {
    const { client } = fakeClient({ data: rpcData([]) });
    const out = await buildDataExport({ supabase: client as never, user: USER, now: () => NOW });
    expect(client.storage.from).not.toHaveBeenCalled();
    expect(out.photo_links).toEqual([]);
  });

  it("an rpc error throws", async () => {
    const { client } = fakeClient({ error: { message: "permission denied" } });
    await expect(buildDataExport({ supabase: client as never, user: USER, now: () => NOW })).rejects.toThrow();
    const empty = fakeClient({ data: null });
    await expect(buildDataExport({ supabase: empty.client as never, user: USER, now: () => NOW })).rejects.toThrow();
  });
});
