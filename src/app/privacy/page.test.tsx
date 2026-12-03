import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Contract: /privacy (src/app/privacy/page.tsx). Default export renders the page (sync or async,
 * no props). `metadata` has a title and alternates.canonical "/privacy". One h1.
 * Plain, short draft privacy policy (NZ Privacy Act 2020 and GDPR). While LEGAL_REVIEWED is false
 * it shows "Draft, not yet reviewed. Last updated <date>." and says it is not legal advice.
 */

import PrivacyPage, { metadata } from "./page";

afterEach(() => vi.unstubAllEnvs());

async function renderPage() {
  const ui = await (PrivacyPage as () => unknown)();
  render(ui as React.ReactElement);
  return (document.body.textContent ?? "").replace(/\s+/g, " ");
}

describe("/privacy", () => {
  it("has a single h1 and a canonical URL", async () => {
    await renderPage();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(metadata.alternates?.canonical).toBe("/privacy");
    expect(metadata.title).toBeTruthy();
  });

  it("names what is stored, where (Supabase in Sydney, Gemini in the US, Netlify, Cloudflare, Sentry) and why", async () => {
    const text = await renderPage();
    for (const word of [/Supabase/, /Sydney/, /Gemini/, /(United States|\bUS\b|\bUSA\b)/, /Netlify/, /Cloudflare/, /Sentry/]) {
      expect({ word: String(word), found: word.test(text) }).toEqual({ word: String(word), found: true });
    }
    // what is stored
    for (const thing of [/email/i, /saves?|saved recipes/i, /remix/i, /photo/i]) {
      expect({ thing: String(thing), found: thing.test(text) }).toEqual({ thing: String(thing), found: true });
    }
    // and why (purpose is explained)
    expect(text).toMatch(/\b(so (that )?|to )\w+/i);
  });

  it("says analytics are cookieless, so there is no cookie banner, and the only cookies are for sign-in", async () => {
    const text = await renderPage();
    expect(text).toMatch(/cookieless|without cookies|no cookies/i);
    expect(text).toMatch(/no cookie banner|don[’']t (need|show) a cookie banner|no need for a cookie banner/i);
    expect(text).toMatch(/only cookies?.{0,80}sign(ing)?[ -]in|sign(ing)?[ -]in.{0,80}only cookies?/i);
  });

  it("says the minimum age is 16", async () => {
    const text = await renderPage();
    expect(text).toMatch(/\b16\b/);
    expect(text).toMatch(/16 (years old )?or over|at least 16|aged 16|16 or older/i);
  });

  it("explains download and delete in Settings, and that backups are kept for 30 days", async () => {
    const text = await renderPage();
    expect(text).toMatch(/download/i);
    expect(text).toMatch(/delete/i);
    const settings = screen.getAllByRole("link").filter((a) => a.getAttribute("href") === "/settings");
    expect(settings.length).toBeGreaterThan(0);
    expect(text).toMatch(/backups?.{0,120}30 days|30 days.{0,120}backups?/i);
  });

  it("says Google may use Gemini free-tier content to improve its products", async () => {
    const text = await renderPage();
    expect(text).toMatch(/Google/);
    expect(text).toMatch(/free tier/i);
    expect(text).toMatch(/improve (its|their|Google[’']s) (products|services)/i);
  });

  it("names the NZ Privacy Commissioner and GDPR rights", async () => {
    const text = await renderPage();
    expect(text).toMatch(/Privacy Commissioner/);
    expect(text).toMatch(/Privacy Act 2020/);
    expect(text).toMatch(/GDPR/);
    // a way to make a request
    const contact = screen.getAllByRole("link").filter((a) => a.getAttribute("href") === "/contact");
    expect(contact.length).toBeGreaterThan(0);
  });

  it("shows the draft note while LEGAL_REVIEWED is false", async () => {
    const text = await renderPage();
    expect(text).toMatch(/Draft, not yet reviewed\. Last updated/);
    expect(text).toMatch(/not legal advice/i);
  });

  it("never shows an email address when CONTACT_EMAIL is unset", async () => {
    vi.stubEnv("CONTACT_EMAIL", "");
    await renderPage();
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
  });
});
