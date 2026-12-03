import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

/*
 * Contract (task 4 slice A): when sign-in is set up, /sign-in says
 * "By signing in you agree to the Terms and Privacy policy, and confirm you are 16 or over."
 * where "Terms" links to /terms and "Privacy policy" links to /privacy.
 */

vi.mock("./SignInForm", () => ({ default: () => <form aria-label="Sign in form" /> }));

import SignInPage from "./page";

afterEach(() => vi.unstubAllEnvs());

describe("/sign-in consent line", () => {
  it("says By signing in you agree to the Terms and Privacy policy, and confirm you are 16 or over, with links to both", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    const ui = await SignInPage({ searchParams: Promise.resolve({}) });
    render(ui as React.ReactElement);
    const text = (document.body.textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain("By signing in you agree to the Terms and Privacy policy, and confirm you are 16 or over.");
    expect(screen.getByRole("link", { name: /^terms$/i })).toHaveAttribute("href", "/terms");
    expect(screen.getByRole("link", { name: /^privacy policy$/i })).toHaveAttribute("href", "/privacy");
  });
});
