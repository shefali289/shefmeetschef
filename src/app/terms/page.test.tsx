import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Contract: /terms (src/app/terms/page.tsx). Terms of use plus community rules, as a visible draft.
 * `metadata.alternates.canonical` is "/terms". One h1.
 */

import TermsPage, { metadata } from "./page";

async function renderPage() {
  const ui = await (TermsPage as () => unknown)();
  render(ui as React.ReactElement);
  return (document.body.textContent ?? "").replace(/\s+/g, " ");
}

describe("/terms", () => {
  it("has a single h1 and a canonical URL", async () => {
    await renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(metadata.alternates?.canonical).toBe("/terms");
  });

  it("users agree Shef may feature their remix in a reel with credit", async () => {
    const text = await renderPage();
    expect(text).toMatch(/remix/i);
    expect(text).toMatch(/reel/i);
    expect(text).toMatch(/credit/i);
    expect(text).toMatch(/feature|share|show/i);
  });

  it("outside reels store only recipe facts and the link, never the video", async () => {
    const text = await renderPage();
    expect(text).toMatch(/link/i);
    expect(text).toMatch(/never.{0,60}video|video.{0,60}never|not.{0,30}(store|keep|copy).{0,30}video/i);
  });

  it("explains how takedowns work and links to /contact", async () => {
    const text = await renderPage();
    expect(text).toMatch(/takedown|take (it|them|content) down/i);
    const contact = screen.getAllByRole("link").filter((a) => a.getAttribute("href") === "/contact");
    expect(contact.length).toBeGreaterThan(0);
    expect(text).toMatch(/5 working days|five working days/i);
  });

  it("lists the community rules", async () => {
    await renderPage();
    expect(screen.getByRole("heading", { name: /community rules/i })).toBeInTheDocument();
    const lists = screen.getAllByRole("list");
    const rules = lists.flatMap((l) => Array.from(l.querySelectorAll("li")));
    expect(rules.length).toBeGreaterThanOrEqual(3);
  });

  it("minimum age 16", async () => {
    const text = await renderPage();
    expect(text).toMatch(/16 (years old )?or over|at least 16|aged 16|16 or older/i);
  });

  it("shows the draft note and says it is not legal advice", async () => {
    const text = await renderPage();
    expect(text).toMatch(/Draft, not yet reviewed\. Last updated/);
    expect(text).toMatch(/not legal advice/i);
  });
});
