import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Contract: /data-deletion (src/app/data-deletion/page.tsx). What Meta's Platform Terms need for
 * the Instagram app: how to delete your data (in Settings, or by asking through /contact), what is
 * removed, and that visitors never sign in with Instagram (the Instagram connection only reads
 * Shef's own posts). `metadata.alternates.canonical` is "/data-deletion". One h1.
 */

import DataDeletionPage, { metadata } from "./page";

async function renderPage() {
  const ui = await (DataDeletionPage as () => unknown)();
  render(ui as React.ReactElement);
  return (document.body.textContent ?? "").replace(/\s+/g, " ");
}

describe("/data-deletion", () => {
  it("has a single h1 and a canonical URL", async () => {
    await renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(metadata.alternates?.canonical).toBe("/data-deletion");
  });

  it("explains deleting in Settings or by email, what is removed, and that visitors never sign in with Instagram", async () => {
    const text = await renderPage();
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/settings");
    expect(hrefs).toContain("/contact");
    expect(text).toMatch(/email|message/i);
    // what is removed
    for (const thing of [/saves?|saved recipes/i, /folders?/i, /remix/i, /photos?/i]) {
      expect({ thing: String(thing), found: thing.test(text) }).toEqual({ thing: String(thing), found: true });
    }
    expect(text).toMatch(/(never|do not|don[’']t|cannot|can[’']t)[^.]{0,40}sign in with Instagram/i);
  });
});
