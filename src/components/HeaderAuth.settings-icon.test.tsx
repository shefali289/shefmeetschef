import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("server-only", () => ({}));

/*
 * Contract (task 4 slice A review B1): below the sm breakpoint the header's Settings link is a
 * 44x44 icon link; the text label shows only at sm and up.
 * - <a href="/settings"> with accessible name exactly "Settings".
 * - Classes on the link include min-h-11 and min-w-11 (a 44x44 target with no text showing).
 * - It holds an <svg aria-hidden="true"> icon.
 * - The word "Settings" is in a <span> with the classes "sr-only sm:not-sr-only" (read by screen
 *   readers at every width, shown from sm up).
 */

const { createSupabaseServerClient } = vi.hoisted(() => ({ createSupabaseServerClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));

import HeaderAuth from "./HeaderAuth";

const USER = { id: "b0000000-0000-4000-8000-000000000002", email: "cook@example.com" };

describe("HeaderAuth Settings icon link (mobile)", () => {
  it("is a 44x44 icon link named Settings whose text label shows only at sm and up", async () => {
    createSupabaseServerClient.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: USER }, error: null }) },
    });
    render((await HeaderAuth()) as React.ReactElement);

    const link = screen.getByRole("link", { name: "Settings" });
    expect(link).toHaveAttribute("href", "/settings");
    const cls = link.className.split(/\s+/);
    expect(cls).toContain("min-h-11");
    expect(cls).toContain("min-w-11");

    const icon = link.querySelector("svg");
    expect(icon).not.toBeNull();
    expect(icon).toHaveAttribute("aria-hidden", "true");

    const label = Array.from(link.querySelectorAll("span")).find((s) => (s.textContent ?? "").trim() === "Settings");
    expect(label).toBeDefined();
    const labelCls = label!.className.split(/\s+/);
    expect(labelCls).toContain("sr-only");
    expect(labelCls).toContain("sm:not-sr-only");
  });
});
