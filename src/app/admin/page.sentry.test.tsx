import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

/*
 * Task 4 slice D addition: /admin has a "Send a test error" button (44px target) in a form
 * whose action is sendSentryTest from ./actions. The admin check is done again on the server by
 * the action itself (see actions.sentry.test.ts).
 */

vi.mock("server-only", () => ({}));
const client = {
  from: vi.fn(() => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "order", "limit", "returns", "in", "is", "or", "neq"]) b[m] = () => b;
    b.maybeSingle = async () => ({ data: null, error: null });
    b.single = async () => ({ data: null, error: null });
    b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res);
    return b;
  }),
};
vi.mock("@/lib/auth/session", () => ({
  adminGate: vi.fn(async () => ({ state: "admin", user: { id: "a1", email: "shef@example.com" }, supabase: client })),
}));
vi.mock("@/lib/moderation/queue", () => ({
  countWaitingRemixes: vi.fn(async () => 0),
  loadModerationQueue: vi.fn(async () => ({ items: [], failed: false })),
  loadBannedUsers: vi.fn(async () => []),
}));
const { sendSentryTest } = vi.hoisted(() => ({ sendSentryTest: vi.fn(async () => {}) }));
vi.mock("./actions", () => ({ importNow: vi.fn(), importBatch: vi.fn(), sendSentryTest }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));

import AdminPage from "./page";

describe("admin home: Sentry test button", () => {
  it("shows a Send a test error button that submits sendSentryTest", async () => {
    render(await AdminPage({ searchParams: Promise.resolve({}) }));
    const button = screen.getByRole("button", { name: /send a test error/i });
    expect(button.className).toMatch(/(^|\s)(min-h|h|size)-(1[1-9]|[2-9]\d)(\s|$)/);
    const form = button.closest("form");
    expect(form).not.toBeNull();
    // React renders a server action form; clicking it calls the action
    button.click();
    await vi.waitFor(() => expect(sendSentryTest).toHaveBeenCalledTimes(1));
  });
});
