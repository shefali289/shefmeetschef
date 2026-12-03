import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Contract: /contact (src/app/contact/page.tsx). Takedown and privacy contact.
 * - The address comes from contactEmail() (CONTACT_EMAIL), read when the page renders; it is never
 *   hard-coded. With an address: a mailto: link to it, for takedowns and privacy requests.
 * - Without one: "message @shefmeetschef on Instagram" with a link to INSTAGRAM_URL, and no email
 *   address or mailto: link anywhere on the page.
 * - `metadata.alternates.canonical` is "/contact". One h1.
 */

import ContactPage, { metadata } from "./page";
import { INSTAGRAM_URL } from "@/lib/social";

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;

afterEach(() => vi.unstubAllEnvs());

async function renderPage() {
  const ui = await (ContactPage as () => unknown)();
  render(ui as React.ReactElement);
  return (document.body.textContent ?? "").replace(/\s+/g, " ");
}

describe("/contact", () => {
  it("has a single h1 and a canonical URL", async () => {
    await renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(metadata.alternates?.canonical).toBe("/contact");
  });

  it("shows a mailto link from CONTACT_EMAIL for takedowns and privacy", async () => {
    vi.stubEnv("CONTACT_EMAIL", "takedowns@shef.example.org");
    const text = await renderPage();
    const mail = screen
      .getAllByRole("link")
      .filter((a) => (a.getAttribute("href") ?? "").startsWith("mailto:"));
    expect(mail.length).toBeGreaterThan(0);
    for (const a of mail) expect(a.getAttribute("href")).toBe("mailto:takedowns@shef.example.org");
    expect(text).toContain("takedowns@shef.example.org");
    expect(text).toMatch(/takedown/i);
    expect(text).toMatch(/privacy/i);
  });

  it("without CONTACT_EMAIL shows the Instagram fallback and no email", async () => {
    vi.stubEnv("CONTACT_EMAIL", "");
    const text = await renderPage();
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(text).not.toMatch(EMAIL_RE);
    expect(text).toMatch(/@shefmeetschef/);
    const ig = screen.getAllByRole("link").filter((a) => a.getAttribute("href") === INSTAGRAM_URL);
    expect(ig.length).toBeGreaterThan(0);
  });

  it("an invalid CONTACT_EMAIL is treated as unset", async () => {
    vi.stubEnv("CONTACT_EMAIL", "javascript:alert(1)");
    await renderPage();
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
  });
});
