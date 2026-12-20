import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

/*
 * CHANGED IN FOLLOW-UPS REVIEW: /admin?published=1&cover=0 (a publish whose cover copy failed)
 * shows a polite status line (role="status"):
 *   "Published, but the cover photo could not be copied. Re-import the reel to try again."
 * /admin?published=1 alone keeps "Recipe published." and says nothing about the cover. cover=0
 * without published shows neither.
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/monitoring/gemini-usage", () => ({
  geminiCountingEnabled: vi.fn(() => true),
  geminiFetch: vi.fn(),
}));

const client = {
  from: vi.fn((_table: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "order", "limit", "returns", "in", "is", "or", "neq", "gte", "lte"]) b[m] = () => b;
    b.maybeSingle = async () => ({ data: null, error: null });
    b.single = b.maybeSingle;
    b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res);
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
  createServiceClient: vi.fn(() => null),
  serviceRoleConfigured: vi.fn(() => false),
}));
vi.mock("./actions", () => ({ importNow: vi.fn(), importBatch: vi.fn(), sendSentryTest: vi.fn(async () => "sent") }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));

import AdminPage from "./page";

const COVER_LINE = /Published, but the cover photo could not be copied\. Re-import the reel to try again\./;

const page = async (params: Record<string, string>) => render(await AdminPage({ searchParams: Promise.resolve(params) }));

const statusTexts = () => screen.queryAllByRole("status").map((s) => s.textContent ?? "");

describe("/admin publish status (follow-ups review)", () => {
  it("says the cover was not copied after ?published=1&cover=0, in a polite status line", async () => {
    await page({ published: "1", cover: "0" });
    const line = screen.getByText(COVER_LINE);
    const status = line.closest('[role="status"]');
    expect(status).not.toBeNull();
    // a status role is polite; it must not be overridden to assertive
    expect(status!.getAttribute("aria-live") ?? "polite").toBe("polite");
    // one message, not "Recipe published." as well
    expect(statusTexts().filter((t) => /published/i.test(t))).toHaveLength(1);
  });

  it("?published=1 alone keeps Recipe published. and says nothing about the cover", async () => {
    await page({ published: "1" });
    expect(statusTexts().some((t) => /Recipe published\./.test(t))).toBe(true);
    expect(document.body.textContent).not.toMatch(/cover photo/i);
  });

  it("?cover=0 without published shows neither line", async () => {
    await page({ cover: "0" });
    expect(document.body.textContent).not.toMatch(/cover photo/i);
    expect(document.body.textContent).not.toMatch(/Recipe published\./);
  });
});
