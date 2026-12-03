// @vitest-environment node
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Task 4 slice D guards (the plan's env.task4.test.ts extension, kept in a new file so slice A's
 * guards stay as they are):
 * - No NEXT_PUBLIC_ name contains TURNSTILE_SECRET, CRON, SENTRY_AUTH, DB_URL or BACKUP, anywhere
 *   in src, the root config files, .env.example, netlify.toml or .github.
 * - src/lib/turnstile/verify.ts, src/lib/monitoring/gemini-usage.ts and the Sentry server config
 *   (sentry.server.config.ts, at the root or in src/) import "server-only", and no client
 *   component (nor instrumentation-client.ts) imports them or reads a server-only secret.
 * - .env.example lists every new slice D key, empty.
 */

const ROOT = resolve(__dirname, "../..");
const SRC = join(ROOT, "src");
const SELF = resolve(__filename);

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === ".next") return [];
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx|js|jsx|mjs|cjs|ya?ml|toml|md)$/.test(name) ? [p] : [];
  });
}
const isTest = (f: string) => /\.test\.(ts|tsx)$/.test(f);
const rel = (f: string) => relative(ROOT, f).split("\\").join("/");
const read = (f: string) => readFileSync(f, "utf8");
const isClient = (src: string) => /^\s*(?:\/\/[^\n]*\n\s*)*["']use client["']/.test(src);

const ROOT_FILES = [
  "next.config.ts",
  "sentry.server.config.ts",
  "sentry.edge.config.ts",
  "instrumentation.ts",
  "instrumentation-client.ts",
  ".env.example",
  "netlify.toml",
  "README.md",
].map((f) => join(ROOT, f));

const BAD_PUBLIC = /NEXT_PUBLIC_\w*(?:TURNSTILE_SECRET|CRON|SENTRY_AUTH|DB_URL|BACKUP)\w*/g;

const SERVER_ONLY_MODULES = /(?:from\s+|import\s*\(\s*|import\s+)["'](?:@\/lib\/turnstile\/verify|@\/lib\/monitoring\/gemini-usage|(?:\.{1,2}\/)+(?:.*\/)?(?:turnstile\/verify|monitoring\/gemini-usage|sentry\.server\.config))["']/;
const SERVER_SECRET_READ = /process\.env\.(?:TURNSTILE_SECRET_KEY|SENTRY_DSN|SENTRY_AUTH_TOKEN|SUPABASE_SERVICE_ROLE_KEY|GEMINI_API_KEY|CRON_SECRET)\b|process\.env\[\s*["'](?:TURNSTILE_SECRET_KEY|SENTRY_DSN|SENTRY_AUTH_TOKEN)["']\s*\]/;

const NEW_KEYS = [
  "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
  "TURNSTILE_SECRET_KEY",
  "NEXT_PUBLIC_SENTRY_DSN",
  "SENTRY_DSN",
  "SENTRY_AUTH_TOKEN",
  "SENTRY_ORG",
  "SENTRY_PROJECT",
  "GEMINI_DAILY_BUDGET",
  "NEXT_PUBLIC_CF_ANALYTICS_TOKEN",
];

describe("task 4 slice D guards", () => {
  it("no NEXT_PUBLIC_ name contains TURNSTILE_SECRET, CRON, SENTRY_AUTH, DB_URL or BACKUP", () => {
    // the pattern works
    expect("NEXT_PUBLIC_TURNSTILE_SECRET_KEY NEXT_PUBLIC_CRON_SECRET NEXT_PUBLIC_SENTRY_AUTH_TOKEN".match(BAD_PUBLIC)).toHaveLength(3);
    expect("NEXT_PUBLIC_SUPABASE_DB_URL NEXT_PUBLIC_BACKUP_PASSPHRASE".match(BAD_PUBLIC)).toHaveLength(2);
    expect("NEXT_PUBLIC_TURNSTILE_SITE_KEY NEXT_PUBLIC_SENTRY_DSN NEXT_PUBLIC_CF_ANALYTICS_TOKEN".match(BAD_PUBLIC)).toBeNull();

    const files = [...walk(SRC), ...walk(join(ROOT, ".github")), ...ROOT_FILES.filter(existsSync)].filter(
      (f) => resolve(f) !== SELF,
    );
    const offenders = files.flatMap((f) => (read(f).match(BAD_PUBLIC) ?? []).map((m) => `${rel(f)}: ${m}`));
    expect(offenders).toEqual([]);
  });

  it("turnstile/verify, monitoring/gemini-usage and the sentry server config import server-only and no client component imports them", () => {
    const sentryServer = [join(ROOT, "sentry.server.config.ts"), join(SRC, "sentry.server.config.ts")].find(existsSync);
    expect(sentryServer, "sentry.server.config.ts exists (root or src/)").toBeDefined();
    const modules = [join(SRC, "lib/turnstile/verify.ts"), join(SRC, "lib/monitoring/gemini-usage.ts"), sentryServer!];
    const missing = modules.filter((f) => !existsSync(f) || !/^\s*import\s+["']server-only["'];?\s*$/m.test(read(f)));
    expect(missing.map(rel)).toEqual([]);

    // the import pattern catches the ways of importing them
    for (const bad of [
      `import { verifyTurnstile } from "@/lib/turnstile/verify";`,
      `import { geminiFetch } from "@/lib/monitoring/gemini-usage";`,
      `import { verifyTurnstile } from "../../lib/turnstile/verify";`,
      `import "../sentry.server.config";`,
      `await import("../sentry.server.config");`,
    ]) {
      expect({ bad, flagged: SERVER_ONLY_MODULES.test(bad) }).toEqual({ bad, flagged: true });
    }
    expect(SERVER_ONLY_MODULES.test(`import type { TurnstileAction } from "@/lib/turnstile/actions";`)).toBe(false);

    const clientFiles = [
      ...walk(SRC).filter((f) => /\.(ts|tsx)$/.test(f) && !isTest(f) && resolve(f) !== SELF && isClient(read(f))),
      ...[join(ROOT, "instrumentation-client.ts"), join(SRC, "instrumentation-client.ts")].filter(existsSync),
    ];
    // the walk really sees client components
    expect(clientFiles.map(rel)).toEqual(expect.arrayContaining(["src/components/turnstile/TurnstileField.tsx", "src/components/analytics/CloudflareAnalytics.tsx"]));
    expect(clientFiles.filter((f) => SERVER_ONLY_MODULES.test(read(f))).map(rel)).toEqual([]);
    expect(clientFiles.filter((f) => SERVER_SECRET_READ.test(read(f))).map(rel)).toEqual([]);
  });

  it(".env.example lists every new key empty", () => {
    const env = read(join(ROOT, ".env.example"));
    for (const key of NEW_KEYS) {
      expect({ key, listedEmpty: new RegExp(`^${key}=$`, "m").test(env) }).toEqual({ key, listedEmpty: true });
    }
    // GitHub-only secrets are not in .env.example
    expect(env).not.toMatch(/^(SUPABASE_DB_URL|BACKUP_PASSPHRASE)=/m);
  });
});
