import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("server-only", () => ({}));
vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Task 4 slice A review (NIT9): the "Download my data" link to /settings/export has no download
 * attribute. If the session has expired the route redirects to sign-in, and a download attribute
 * would save that HTML page as a file instead of showing it. The route's own
 * Content-Disposition: attachment still makes a signed-in click download the JSON.
 */

const USER = { id: "a0000000-0000-4000-8000-000000000001", email: "cook@example.com" };

const { createSupabaseServerClient } = vi.hoisted(() => ({ createSupabaseServerClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient }));
vi.mock("@/lib/supabase/service-account", () => ({ accountDeletionConfigured: () => true, deleteAuthUser: vi.fn() }));
vi.mock("./actions", () => ({ deleteAccountAction: vi.fn(async () => ({})) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  }),
  notFound: vi.fn(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/settings",
  useSearchParams: () => new URLSearchParams(),
}));

import SettingsPage from "./page";

const client = {
  auth: { getUser: async () => ({ data: { user: USER }, error: null }) },
  from: vi.fn(() => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "limit"]) b[m] = () => b;
    const row = { id: USER.id, is_admin: false };
    b.maybeSingle = async () => ({ data: row, error: null });
    b.single = b.maybeSingle;
    b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
      Promise.resolve({ data: [row], error: null }).then(res, rej);
    return b;
  }),
  rpc: vi.fn(),
};

describe("/settings download link (review NIT9)", () => {
  it("the Download my data link has no download attribute", async () => {
    createSupabaseServerClient.mockImplementation(async () => client);
    const ui = await (SettingsPage as (p: unknown) => Promise<unknown>)({ searchParams: Promise.resolve({}) });
    render(ui as React.ReactElement);
    const link = screen.getByRole("link", { name: /download my data/i });
    expect(link).toHaveAttribute("href", "/settings/export");
    expect(link).not.toHaveAttribute("download");
  });
});
