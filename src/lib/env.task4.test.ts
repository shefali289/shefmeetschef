import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Task 4 slice A guards (a new file, so env.test.ts and env.moderation.test.ts stay as they are):
 * - No email address is hard-coded in src/app or src/components (CONTACT_EMAIL comes from the env).
 *   Test files are skipped; example.com / example.org / example.net placeholders are allowed.
 * - Only src/lib/supabase/service.ts, src/lib/supabase/service-account.ts,
 *   src/lib/monitoring/gemini-usage.ts and src/lib/cron/* import the service-role factory
 *   (src/lib/supabase/service-client.ts), and service.ts and service-account.ts do use it.
 * - src/lib/account/*.ts, service-client.ts and service-account.ts import "server-only", and no
 *   client component imports them.
 */

const ROOT = resolve(__dirname, "../..");
const SRC = join(ROOT, "src");
const SELF = resolve(__filename);

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx|js|jsx|mjs)$/.test(name) ? [p] : [];
  });
}
const isTest = (f: string) => /\.test\.(ts|tsx)$/.test(f);
const rel = (f: string) => relative(ROOT, f).split("\\").join("/");

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const PLACEHOLDER = /@example\.(com|org|net)$/i;

const SERVICE_CLIENT = join(SRC, "lib/supabase/service-client.ts");
const SERVICE_CLIENT_IMPORT =
  /(?:from\s+|import\s*\(\s*|import\s+)["'](?:@\/lib\/supabase\/service-client|\.{1,2}\/(?:.*\/)?(?:supabase\/)?service-client)(?:\.ts)?["']/;
const SERVICE_CLIENT_ALLOWED = (f: string) =>
  [
    "src/lib/supabase/service.ts",
    "src/lib/supabase/service-account.ts",
    "src/lib/monitoring/gemini-usage.ts",
  ].includes(rel(f)) || /^src\/lib\/cron\/[^/]+\.ts$/.test(rel(f));

const ACCOUNT_SERVER_IMPORT =
  /from\s+["'](?:@\/lib\/account\/[\w-]+|@\/lib\/supabase\/(?:service-client|service-account)|\.{1,2}\/(?:.*\/)?(?:account\/[\w-]+|supabase\/service-client|supabase\/service-account)|\.\/(?:service-client|service-account|export|delete-account))["']/;

describe("task 4 slice A guards", () => {
  it("no email address is hard-coded in src/app or src/components", () => {
    const offenders: string[] = [];
    for (const f of [...walk(join(SRC, "app")), ...walk(join(SRC, "components"))]) {
      if (isTest(f)) continue;
      for (const m of readFileSync(f, "utf8").match(EMAIL) ?? []) {
        if (!PLACEHOLDER.test(m)) offenders.push(`${rel(f)}: ${m}`);
      }
    }
    expect(offenders).toEqual([]);
    // the pattern itself works
    expect("write to hello@shef.co.nz".match(EMAIL)).toEqual(["hello@shef.co.nz"]);
    expect("@shefmeetschef and @/lib/legal and @supabase/ssr".match(EMAIL)).toBeNull();
  });

  it("the service-client guard pattern catches every way of importing it", () => {
    for (const bad of [
      `import { createServiceClient } from "@/lib/supabase/service-client";`,
      `import { createServiceClient } from "./service-client";`,
      `import { createServiceClient } from "../supabase/service-client";`,
      `import { createServiceClient } from "../../lib/supabase/service-client";`,
      `const m = await import("@/lib/supabase/service-client");`,
    ]) {
      expect({ bad, flagged: SERVICE_CLIENT_IMPORT.test(bad) }).toEqual({ bad, flagged: true });
    }
    for (const ok of [
      `import { applyAiVerdict } from "@/lib/supabase/service";`,
      `import { deleteAuthUser } from "@/lib/supabase/service-account";`,
      `import { supabaseConfig } from "@/lib/supabase/config";`,
    ]) {
      expect({ ok, flagged: SERVICE_CLIENT_IMPORT.test(ok) }).toEqual({ ok, flagged: false });
    }
  });

  it("only service.ts, service-account.ts, monitoring/gemini-usage.ts and cron/* import service-client", () => {
    expect(existsSync(SERVICE_CLIENT)).toBe(true);
    const importers = walk(SRC)
      .filter((f) => resolve(f) !== SELF && !isTest(f) && resolve(f) !== resolve(SERVICE_CLIENT))
      .filter((f) => SERVICE_CLIENT_IMPORT.test(readFileSync(f, "utf8")));
    expect(importers.filter((f) => !SERVICE_CLIENT_ALLOWED(f)).map(rel)).toEqual([]);
    // service.ts now uses the factory, and so does account deletion
    expect(importers.map(rel)).toEqual(expect.arrayContaining(["src/lib/supabase/service.ts", "src/lib/supabase/service-account.ts"]));
  });

  it("account/*, service-client and service-account import server-only and no client component imports them", () => {
    const accountFiles = walk(join(SRC, "lib/account")).filter((f) => !isTest(f));
    expect(accountFiles.map(rel)).toEqual(
      expect.arrayContaining(["src/lib/account/export.ts", "src/lib/account/delete-account.ts"]),
    );
    const modules = [...accountFiles, SERVICE_CLIENT, join(SRC, "lib/supabase/service-account.ts")];
    const missing = modules.filter(
      (f) => !existsSync(f) || !/^\s*import\s+["']server-only["'];?\s*$/m.test(readFileSync(f, "utf8")),
    );
    expect(missing.map(rel)).toEqual([]);

    for (const bad of [
      `import { buildDataExport } from "@/lib/account/export";`,
      `import { deleteAccount } from "@/lib/account/delete-account";`,
      `import { deleteAuthUser } from "@/lib/supabase/service-account";`,
      `import { createServiceClient } from "@/lib/supabase/service-client";`,
      `import { deleteAccount } from "../../lib/account/delete-account";`,
    ]) {
      expect({ bad, flagged: ACCOUNT_SERVER_IMPORT.test(bad) }).toEqual({ bad, flagged: true });
    }
    const offenders = walk(SRC)
      .filter((f) => resolve(f) !== SELF && !isTest(f))
      .filter((f) => {
        const src = readFileSync(f, "utf8");
        return /^\s*["']use client["']/.test(src) && ACCOUNT_SERVER_IMPORT.test(src);
      });
    expect(offenders.map(rel)).toEqual([]);
  });

  it(".env.example lists an empty CONTACT_EMAIL", () => {
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    expect(env).toMatch(/^CONTACT_EMAIL=$/m);
    expect(env).not.toMatch(/^NEXT_PUBLIC_CONTACT_EMAIL/m);
  });
});
