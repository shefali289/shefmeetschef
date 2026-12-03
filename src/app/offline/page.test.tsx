import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Contract: /offline (src/app/offline/page.tsx), the page the service worker shows when there is no
 * signal and the page was never opened. Static, no per-user content. One h1 saying you're offline,
 * a line saying recipes you opened (or saved) still work, and a link to /recipes with a 44px target.
 * Private: metadata.robots.index is false.
 */

import OfflinePage, * as pageModule from "./page";

function renderPage() {
  render(<OfflinePage />);
  return (document.body.textContent ?? "").replace(/\s+/g, " ").replace(/’/g, "'");
}

describe("/offline", () => {
  it("says you're offline and that recipes you opened still work", () => {
    const text = renderPage();
    const h1s = screen.getAllByRole("heading", { level: 1 });
    expect(h1s).toHaveLength(1);
    expect((h1s[0].textContent ?? "").replace(/’/g, "'")).toMatch(/offline/i);
    expect(text).toMatch(/you('re| are) offline/i);
    expect(text).toMatch(/recipes you('ve)? (opened|saved|already opened)/i);
    expect(text).toMatch(/still work/i);
  });

  it("links to /recipes", () => {
    renderPage();
    const link = screen.getAllByRole("link").find((a) => a.getAttribute("href") === "/recipes");
    expect(link).toBeDefined();
    expect((link!.textContent ?? "").trim().length).toBeGreaterThan(0);
    expect(link!.className).toMatch(/(^|\s)(min-h-11|min-h-12|h-11|h-12)(\s|$)/);
  });

  it("page is noindex", () => {
    const metadata = (pageModule as Record<string, unknown>).metadata as { robots?: { index?: boolean } } | undefined;
    expect(metadata?.robots?.index).toBe(false);
  });
});
