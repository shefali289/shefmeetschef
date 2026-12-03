// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Task 4 slice E contract (src/lib/cron/auth.ts, server-only):
 *   cronSecretConfigured(): true only when process.env.CRON_SECRET is at least 32 characters.
 *   isCronAuthorized(authorization: string | null): true only for exactly
 *     "Bearer <CRON_SECRET>" (one space, one token, nothing before or after) while the secret is
 *     configured. Otherwise false, never a throw.
 *   For a well-formed "Bearer <token>" header (any token length) it hashes the token and the secret
 *   with SHA-256 and compares the two 32-byte digests with crypto.timingSafeEqual, exactly once,
 *   so the comparison never stops early on length. The secret is never compared with ===.
 *   cronServiceConfigured(): the service role is set up (serviceRoleConfigured from the factory).
 *   CRON_SECRET is read at call time, never cached.
 */

vi.mock("server-only", () => ({}));

const { timingSafeEqual } = vi.hoisted(() => ({ timingSafeEqual: vi.fn() }));
async function cryptoWithSpy(importOriginal: () => Promise<typeof import("node:crypto")>) {
  const actual = await importOriginal();
  timingSafeEqual.mockImplementation(actual.timingSafeEqual as (a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView) => boolean);
  return { ...actual, default: { ...actual, timingSafeEqual }, timingSafeEqual };
}
vi.mock("node:crypto", (importOriginal) => cryptoWithSpy(importOriginal as () => Promise<typeof import("node:crypto")>));
vi.mock("crypto", (importOriginal) => cryptoWithSpy(importOriginal as () => Promise<typeof import("node:crypto")>));
vi.mock("@/lib/supabase/service-client", () => ({
  serviceRoleConfigured: vi.fn(() => Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY)),
  createServiceClient: vi.fn(() => {
    throw new Error("auth never makes a client");
  }),
}));

import { cronSecretConfigured, cronServiceConfigured, isCronAuthorized } from "./auth";

const SECRET = "c0ffee-cron-secret-0123456789abcdefXYZ"; // 38 characters
const ROOT = resolve(__dirname, "../../..");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", SECRET);
  timingSafeEqual.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("cron bearer check", () => {
  it("accepts Authorization: Bearer <CRON_SECRET>", () => {
    expect(cronSecretConfigured()).toBe(true);
    expect(isCronAuthorized(`Bearer ${SECRET}`)).toBe(true);
    // read at call time: a rotated secret works at once and the old one stops working
    const rotated = "r".repeat(32);
    vi.stubEnv("CRON_SECRET", rotated);
    expect(isCronAuthorized(`Bearer ${rotated}`)).toBe(true);
    expect(isCronAuthorized(`Bearer ${SECRET}`)).toBe(false);
  });

  it("rejects a wrong token, a missing header, another scheme, extra spaces or a second token", () => {
    const bad: (string | null)[] = [
      null,
      "",
      "Bearer",
      "Bearer ",
      "Bearer wrong",
      `Bearer ${SECRET}x`,
      `Bearer ${SECRET.slice(0, -1)}`,
      `Bearer ${SECRET.toUpperCase()}`,
      SECRET,
      `Basic ${SECRET}`,
      `Token ${SECRET}`,
      `Bearer:${SECRET}`,
      `Bearer  ${SECRET}`,
      ` Bearer ${SECRET}`,
      `Bearer ${SECRET} `,
      `Bearer\t${SECRET}`,
      `Bearer ${SECRET}\n`,
      `Bearer ${SECRET} ${SECRET}`,
      `Bearer ${SECRET},Bearer ${SECRET}`,
      `Bearer ${SECRET}, Bearer other`,
      `Bearer other, Bearer ${SECRET}`,
      `Bearer Bearer ${SECRET}`,
    ];
    for (const header of bad) expect({ header, ok: isCronAuthorized(header) }).toEqual({ header, ok: false });
  });

  it("rejects everything when CRON_SECRET is unset or shorter than 32 characters", () => {
    for (const secret of ["", "short", "s".repeat(31)]) {
      vi.stubEnv("CRON_SECRET", secret);
      expect({ secret, configured: cronSecretConfigured() }).toEqual({ secret, configured: false });
      for (const header of [`Bearer ${secret}`, "Bearer ", "Bearer undefined", "Bearer null", null]) {
        expect({ secret, header, ok: isCronAuthorized(header) }).toEqual({ secret, header, ok: false });
      }
    }
    delete process.env.CRON_SECRET;
    expect(cronSecretConfigured()).toBe(false);
    expect(isCronAuthorized("Bearer undefined")).toBe(false);
    expect(isCronAuthorized("Bearer ")).toBe(false);

    // exactly 32 characters is enough
    const min = "m".repeat(32);
    vi.stubEnv("CRON_SECRET", min);
    expect(cronSecretConfigured()).toBe(true);
    expect(isCronAuthorized(`Bearer ${min}`)).toBe(true);
  });

  it("compares SHA-256 digests with crypto.timingSafeEqual", () => {
    for (const token of [SECRET, "x", "wrong-but-same-length-as-secret-1234", "y".repeat(500), `${SECRET}${SECRET}`]) {
      timingSafeEqual.mockClear();
      const ok = isCronAuthorized(`Bearer ${token}`);
      expect({ token, ok }).toEqual({ token, ok: token === SECRET });
      expect({ token, calls: timingSafeEqual.mock.calls.length }).toEqual({ token, calls: 1 });
      const [a, b] = timingSafeEqual.mock.calls[0] as [unknown, unknown];
      expect(Buffer.isBuffer(a) || a instanceof Uint8Array).toBe(true);
      expect(Buffer.isBuffer(b) || b instanceof Uint8Array).toBe(true);
      const hexA = Buffer.from(a as Uint8Array).toString("hex");
      const hexB = Buffer.from(b as Uint8Array).toString("hex");
      expect((a as Uint8Array).length).toBe(32);
      expect((b as Uint8Array).length).toBe(32);
      // the two digests are sha256(token) and sha256(secret), in either order
      expect([hexA, hexB].sort()).toEqual([sha(token), sha(SECRET)].sort());
    }
  });

  it("never uses === on the secret", () => {
    const src = readFileSync(join(ROOT, "src/lib/cron/auth.ts"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/.*$/gm, "$1");
    // identifiers that hold the secret, the header or the presented token
    const name = String.raw`[\w.$\[\]"']*(?:secret|SECRET|token|Token|TOKEN|header|Header|authorization|Authorization)[\w.$\[\]"']*`;
    const leftCompare = new RegExp(String.raw`(?<!typeof\s+)${name}\s*[!=]==?(?!=)(?!\s*(?:null\b|undefined\b|\d|""|''))`);
    const rightCompare = new RegExp(String.raw`[!=]==?\s*${name}`);
    expect(src.match(leftCompare)?.[0] ?? null).toBeNull();
    expect(src.match(rightCompare)?.[0] ?? null).toBeNull();
    expect(src).not.toMatch(/localeCompare|\.startsWith\(\s*`?Bearer \$\{/);
    expect(src).toMatch(/timingSafeEqual/);
    expect(src).toMatch(/sha256/);
    expect(src).toMatch(/^\s*import\s+["']server-only["'];?\s*$/m);
    // the source check itself catches the obvious mistakes
    for (const mistake of ["token === secret", "secret == token", "if (header !== `Bearer ${secret}`)", "process.env.CRON_SECRET === value"]) {
      expect({ mistake, caught: leftCompare.test(mistake) || rightCompare.test(mistake) }).toEqual({ mistake, caught: true });
    }
    for (const fine of [`typeof secret === "string"`, "token.length === 0", "header === null", 'secret === ""']) {
      expect({ fine, caught: leftCompare.test(fine) || rightCompare.test(fine) }).toEqual({ fine, caught: false });
    }
  });

  it("cronServiceConfigured follows the service role factory", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");
    expect(cronServiceConfigured()).toBe(true);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(cronServiceConfigured()).toBe(false);
  });

  it(".env.example lists an empty CRON_SECRET and never a public one", () => {
    const env = readFileSync(join(ROOT, ".env.example"), "utf8");
    expect(env).toMatch(/^CRON_SECRET=$/m);
    expect(env).not.toMatch(/^NEXT_PUBLIC_[A-Z_]*CRON/m);
  });
});
