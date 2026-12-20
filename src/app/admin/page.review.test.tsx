import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/*
 * Task 4 review, /admin monitoring section:
 * - Nit 10: when Gemini calls are not being counted (no service key), the line says counting is
 *   off instead of "0 of 200". The page asks geminiCountingEnabled() from
 *   @/lib/monitoring/gemini-usage (server-only, a boolean); the page never imports service-client.
 * - Nit 4: the "Send a test error" button is the SentryTestButton client component, whose result
 *   line is aria-live="polite".
 */

vi.mock("server-only", () => ({}));

const { counting } = vi.hoisted(() => ({ counting: { on: true } }));
vi.mock("@/lib/monitoring/gemini-usage", () => ({
  geminiCountingEnabled: vi.fn(() => counting.on),
  geminiFetch: vi.fn(),
}));

const client = {
  from: vi.fn((table: string) => {
    const b: Record<string, unknown> = {};
    const rows = table === "gemini_calls" ? [{ calls: 120 }] : [];
    for (const m of ["select", "eq", "order", "limit", "returns", "in", "is", "or", "neq", "gte", "lte"]) b[m] = () => b;
    b.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
    b.single = b.maybeSingle;
    b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res);
    return b;
  }),
  rpc: vi.fn(async () => ({ data: null, error: null })),
};
vi.mock("@/lib/auth/session", () => ({
  adminGate: vi.fn(async () => ({ state: "admin", user: { id: "a1", email: "shef@example.com" }, supabase: client })),
}));
vi.mock("@/lib/moderation/queue", () => ({
  countWaitingRemixes: vi.fn(async () => 0),
  loadModerationQueue: vi.fn(async () => ({ items: [], failed: false })),
  loadBannedUsers: vi.fn(async () => []),
}));
vi.mock("@/lib/supabase/service-client", () => ({
  createServiceClient: vi.fn(() => {
    throw new Error("the admin page must not use the service role");
  }),
  serviceRoleConfigured: vi.fn(() => {
    throw new Error("the admin page must not import service-client");
  }),
}));
vi.mock("./actions", () => ({ importNow: vi.fn(), importBatch: vi.fn(), sendSentryTest: vi.fn(async () => "sent") }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));

import AdminPage from "./page";

const page = async () => render(await AdminPage({ searchParams: Promise.resolve({}) }));

beforeEach(() => {
  counting.on = true;
  vi.stubEnv("GEMINI_DAILY_BUDGET", "200");
});
afterEach(() => vi.unstubAllEnvs());

describe("admin monitoring (review)", () => {
  it("says Gemini counting is off without the service key", async () => {
    counting.on = false;
    await page();
    const line = screen.getByText(/Gemini today/);
    expect(line.textContent).toMatch(/counting is off/i);
    expect(line.textContent).not.toMatch(/\d+ of \d+/);
  });

  it("shows the count when counting is on", async () => {
    await page();
    expect(screen.getByText(/Gemini today: 120 of 200/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/counting is off/i);
  });

  it("the page asks gemini-usage, never service-client", () => {
    const src = readFileSync(resolve(__dirname, "page.tsx"), "utf8");
    expect(src).toMatch(/import\s*\{[^}]*\bgeminiCountingEnabled\b[^}]*\}\s*from\s*["']@\/lib\/monitoring\/gemini-usage["']/);
    expect(src).not.toMatch(/service-client/);
  });

  it("the Send a test error button is the SentryTestButton with a polite result line", async () => {
    await page();
    const button = screen.getByRole("button", { name: /send a test error/i });
    const section = button.closest("section")!;
    expect(section.querySelector('[aria-live="polite"]')).not.toBeNull();
    const src = readFileSync(resolve(__dirname, "page.tsx"), "utf8");
    expect(src).toMatch(/import\s+SentryTestButton\s+from\s+["']\.\/SentryTestButton["']/);
    expect(src).toMatch(/<SentryTestButton\s+action=\{sendSentryTest\}\s*\/>/);
  });
});
