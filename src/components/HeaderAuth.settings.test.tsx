import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("server-only", () => ({}));

/*
 * Contract (task 4 slice A): HeaderAuth also shows a "Settings" link to /settings (44px target)
 * when signed in. Signed out or not configured: no Settings link.
 */

const { createSupabaseServerClient } = vi.hoisted(() => ({ createSupabaseServerClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));

import HeaderAuth from "./HeaderAuth";

const TARGET_44 = /(^|\s)(min-h|h)-(1[1-9]|[2-9]\d)(\s|$)/;

function clientFor(user: { id: string; email: string } | null) {
  return {
    auth: { getUser: async () => ({ data: { user }, error: null }) },
    from: () => {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) b[m] = () => b;
      b.maybeSingle = async () => ({ data: null, error: null });
      return b;
    },
  };
}

async function renderHeader() {
  return render((await HeaderAuth()) as React.ReactElement);
}

beforeEach(() => createSupabaseServerClient.mockReset());

describe("HeaderAuth settings link", () => {
  it("shows Settings when signed in", async () => {
    createSupabaseServerClient.mockResolvedValue(clientFor({ id: "b0000000-0000-4000-8000-000000000002", email: "cook@example.com" }));
    await renderHeader();
    const link = screen.getByRole("link", { name: /^settings$/i });
    expect(link).toHaveAttribute("href", "/settings");
    expect(link.className).toMatch(TARGET_44);
  });

  it("hides it when signed out or not configured", async () => {
    createSupabaseServerClient.mockResolvedValue(clientFor(null));
    const { unmount } = await renderHeader();
    expect(screen.queryByRole("link", { name: /settings/i })).not.toBeInTheDocument();
    unmount();

    createSupabaseServerClient.mockResolvedValue(null);
    await renderHeader();
    expect(screen.queryByRole("link", { name: /settings/i })).not.toBeInTheDocument();
  });
});
