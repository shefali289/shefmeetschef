import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Contract: /disclaimer (src/app/disclaimer/page.tsx). Allergy and health disclaimer as a visible
 * draft. `metadata.alternates.canonical` is "/disclaimer". One h1.
 */

import DisclaimerPage, { metadata } from "./page";

async function renderPage() {
  const ui = await (DisclaimerPage as () => unknown)();
  render(ui as React.ReactElement);
  return (document.body.textContent ?? "").replace(/\s+/g, " ");
}

describe("/disclaimer", () => {
  it("has a single h1 and a canonical URL", async () => {
    await renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(metadata.alternates?.canonical).toBe("/disclaimer");
  });

  it("allergy and health warning, check labels, AI answers can be wrong", async () => {
    const text = await renderPage();
    expect(text).toMatch(/allerg/i);
    expect(text).toMatch(/health|medical|doctor/i);
    expect(text).toMatch(/check (the |every |all )?(ingredient )?labels?/i);
    expect(text).toMatch(/\bAI\b|Ask Shef/);
    expect(text).toMatch(/can be wrong|may be wrong|might be wrong|make mistakes/i);
    expect(text).toMatch(/Draft, not yet reviewed\. Last updated/);
  });
});
