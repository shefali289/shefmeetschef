import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("server-only", () => ({}));
vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Contract: /settings (src/app/settings/page.tsx), async server component (no props needed).
 * - Not configured (createSupabaseServerClient() is null): "not set up yet", no redirect.
 * - Signed out: redirect("/sign-in?next=%2Fsettings").
 * - Signed in: one h1; a "Download my data" link to /settings/export; <DeleteAccountForm /> (its
 *   "Delete my account" button).
 * - accountDeletionConfigured() false: says deletion is not set up yet with a link to /contact,
 *   and no Delete my account button (download still shown).
 * - Admin (own profile is_admin, read through the user's client): explains admins can't delete
 *   their account here, links to /contact, no Delete my account button.
 * - Private: metadata.robots.index is false.
 */

const USER = { id: "a0000000-0000-4000-8000-000000000001", email: "cook@example.com" };

const { createSupabaseServerClient, accountDeletionConfigured, redirect } = vi.hoisted(() => ({
  createSupabaseServerClient: vi.fn(),
  accountDeletionConfigured: vi.fn(() => true),
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient }));
vi.mock("@/lib/supabase/service-account", () => ({ accountDeletionConfigured, deleteAuthUser: vi.fn() }));
vi.mock("./actions", () => ({ deleteAccountAction: vi.fn(async () => ({})) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: vi.fn(), getAll: () => [], set: vi.fn(), delete: vi.fn() })),
  headers: vi.fn(async () => new Headers()),
}));
vi.mock("next/navigation", () => ({
  redirect,
  notFound: vi.fn(() => {
    throw Object.assign(new Error("NEXT_NOT_FOUND"), { digest: "NEXT_NOT_FOUND" });
  }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/settings",
  useSearchParams: () => new URLSearchParams(),
}));

import SettingsPage, { metadata } from "./page";

let currentUser: typeof USER | null = USER;
let isAdmin = false;
const client = {
  auth: { getUser: async () => ({ data: { user: currentUser }, error: null }) },
  from: vi.fn((table: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "limit"]) b[m] = () => b;
    const row = table === "profiles" && currentUser ? { id: currentUser.id, is_admin: isAdmin } : null;
    b.maybeSingle = async () => ({ data: row, error: null });
    b.single = b.maybeSingle;
    b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
      Promise.resolve({ data: row ? [row] : [], error: null }).then(res, rej);
    return b;
  }),
  rpc: vi.fn(),
};

async function renderPage() {
  const ui = await (SettingsPage as (p: unknown) => Promise<unknown>)({ searchParams: Promise.resolve({}) });
  return render(ui as React.ReactElement);
}

async function redirectOf(p: Promise<unknown>): Promise<string> {
  const err = (await p.then(
    () => {
      throw new Error("expected a redirect");
    },
    (e: unknown) => e,
  )) as { digest?: string };
  expect(err.digest).toMatch(/^NEXT_REDIRECT;/);
  return err.digest!.slice("NEXT_REDIRECT;".length);
}

beforeEach(() => {
  currentUser = USER;
  isAdmin = false;
  createSupabaseServerClient.mockReset();
  createSupabaseServerClient.mockImplementation(async () => client);
  accountDeletionConfigured.mockReset();
  accountDeletionConfigured.mockImplementation(() => true);
  redirect.mockClear();
  client.rpc.mockClear();
});

describe("/settings page", () => {
  it("signed-out redirects to sign-in with next /settings", async () => {
    currentUser = null;
    const p = (SettingsPage as (p: unknown) => Promise<unknown>)({ searchParams: Promise.resolve({}) });
    expect(await redirectOf(p)).toBe("/sign-in?next=%2Fsettings");
  });

  it("not configured shows not set up yet", async () => {
    createSupabaseServerClient.mockImplementation(async () => null);
    await renderPage();
    expect(screen.getByText(/not set up yet/i)).toBeInTheDocument();
    expect(redirect).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /delete my account/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /download my data/i })).not.toBeInTheDocument();
  });

  it("shows Download my data and Delete my account", async () => {
    await renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("link", { name: /download my data/i })).toHaveAttribute("href", "/settings/export");
    expect(screen.getByRole("button", { name: /^delete my account$/i })).toBeInTheDocument();
    // nothing is exported or deleted just by opening the page
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("without the service key says deletion is not set up yet and links to /contact", async () => {
    accountDeletionConfigured.mockImplementation(() => false);
    await renderPage();
    expect(screen.getByText(/delet\w* .{0,40}not set up yet|not set up yet.{0,40}delet/i)).toBeInTheDocument();
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toContain("/contact");
    expect(screen.queryByRole("button", { name: /^delete my account$/i })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /download my data/i })).toHaveAttribute("href", "/settings/export");
  });

  it("admins see why they can't delete their account here and a link to /contact", async () => {
    isAdmin = true;
    await renderPage();
    const text = (document.body.textContent ?? "").replace(/\s+/g, " ");
    expect(text).toMatch(/admin/i);
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toContain("/contact");
    expect(screen.queryByRole("button", { name: /^delete my account$/i })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /download my data/i })).toBeInTheDocument();
  });

  it("page is noindex", () => {
    const robots = metadata.robots as { index?: boolean } | undefined;
    expect(robots?.index).toBe(false);
  });
});
