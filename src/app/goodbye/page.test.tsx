import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Contract: /goodbye (src/app/goodbye/page.tsx). Where the deleted user lands. Says the account and
 * photos are deleted, links home. Private: metadata.robots.index is false. One h1.
 */

import GoodbyePage, { metadata } from "./page";

async function renderPage() {
  const ui = await (GoodbyePage as () => unknown)();
  render(ui as React.ReactElement);
  return (document.body.textContent ?? "").replace(/\s+/g, " ");
}

describe("/goodbye", () => {
  it("says the account and photos are deleted", async () => {
    const text = await renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(text).toMatch(/account/i);
    expect(text).toMatch(/photos?/i);
    expect(text).toMatch(/deleted/i);
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toContain("/");
  });

  it("page is noindex", () => {
    const robots = metadata.robots as { index?: boolean } | undefined;
    expect(robots?.index).toBe(false);
  });
});
