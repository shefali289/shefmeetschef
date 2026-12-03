import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";

/*
 * Task 4 slice D contract (src/components/analytics/CloudflareAnalytics.tsx, "use client",
 * default export, no props, rendered once in the root layout):
 * - Without NEXT_PUBLIC_CF_ANALYTICS_TOKEN it renders nothing and loads nothing.
 * - It decides once, on the first page loaded (usePathname on first render), with isTrackedPath.
 *   On a public first page it loads https://static.cloudflareinsights.com/beacon.min.js with
 *   data-cf-beacon='{"token":"<token>","spa":false}' (cookieless; spa false so client-side
 *   navigation is never reported). On a private first page it never loads the beacon, even
 *   after navigating to a public page.
 */

const { nav } = vi.hoisted(() => ({ nav: { pathname: "/" } }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import CloudflareAnalytics from "./CloudflareAnalytics";

const BEACON = "https://static.cloudflareinsights.com/beacon.min.js";
const TOKEN = "0123456789abcdef0123456789abcdef";

const beacons = () => Array.from(document.querySelectorAll<HTMLScriptElement>("script")).filter((s) => (s.getAttribute("src") ?? "").startsWith("https://static.cloudflareinsights.com/"));
const settle = () => new Promise((r) => setTimeout(r, 30));

beforeEach(() => {
  nav.pathname = "/";
  vi.stubEnv("NEXT_PUBLIC_CF_ANALYTICS_TOKEN", "");
});
afterEach(() => {
  cleanup();
  for (const s of beacons()) s.remove();
  vi.unstubAllEnvs();
});

describe("CloudflareAnalytics", () => {
  it("renders nothing without NEXT_PUBLIC_CF_ANALYTICS_TOKEN", async () => {
    nav.pathname = "/recipes";
    const { container } = render(<CloudflareAnalytics />);
    await settle();
    expect(container.innerHTML).toBe("");
    expect(beacons()).toEqual([]);
  });

  it("on a public first page renders the beacon with the token and spa false", async () => {
    vi.stubEnv("NEXT_PUBLIC_CF_ANALYTICS_TOKEN", TOKEN);
    nav.pathname = "/recipes/masala-chai";
    const { rerender } = render(<CloudflareAnalytics />);
    await waitFor(() => expect(beacons()).toHaveLength(1));
    const script = beacons()[0];
    expect(script.getAttribute("src")).toBe(BEACON);
    expect(JSON.parse(script.getAttribute("data-cf-beacon") ?? "null")).toEqual({ token: TOKEN, spa: false });

    // moving on to a private page neither adds a second beacon nor reports the navigation
    nav.pathname = "/cookbook";
    rerender(<CloudflareAnalytics />);
    await settle();
    expect(beacons()).toHaveLength(1);
  });

  it("on a private first page renders nothing, even after navigating to a public page", async () => {
    vi.stubEnv("NEXT_PUBLIC_CF_ANALYTICS_TOKEN", TOKEN);
    for (const first of ["/admin", "/cookbook", "/settings", "/recipes/reel-nanis-curry", "/sign-in"]) {
      nav.pathname = first;
      const { container, rerender, unmount } = render(<CloudflareAnalytics />);
      await settle();
      expect({ first, beacons: beacons().length }).toEqual({ first, beacons: 0 });

      nav.pathname = "/recipes";
      rerender(<CloudflareAnalytics />);
      await settle();
      nav.pathname = "/";
      rerender(<CloudflareAnalytics />);
      await settle();
      expect({ first, beacons: beacons().length, html: container.innerHTML }).toEqual({ first, beacons: 0, html: "" });
      unmount();
    }
  });
});
