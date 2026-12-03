import { afterEach, describe, expect, it, vi } from "vitest";
import { LEGAL_PAGES, LEGAL_REVIEWED, LEGAL_UPDATED, contactEmail } from "./legal";

/*
 * Contract (src/lib/legal.ts, shared: no server-only, no secrets):
 *   LEGAL_REVIEWED: boolean  - false until Shefali has read the drafts; the pages show a draft note.
 *   LEGAL_UPDATED: string    - "YYYY-MM-DD", shown as "Last updated <date>".
 *   LEGAL_PAGES: readonly { href: string; title: string }[] - the five legal pages in footer order:
 *     /privacy (Privacy...), /terms (Terms...), /disclaimer (...disclaimer...), /contact (Contact...),
 *     /data-deletion (Data deletion...).
 *   contactEmail(): string | null - process.env.CONTACT_EMAIL, trimmed, read on every call. Only a
 *     plain valid address (local@domain.tld, no spaces, no "mailto:", no display name, no commas or
 *     line breaks, at most 254 characters); anything else, or unset/blank, is null.
 */

afterEach(() => vi.unstubAllEnvs());

describe("legal settings", () => {
  it("contactEmail reads CONTACT_EMAIL and accepts only a valid address", () => {
    vi.stubEnv("CONTACT_EMAIL", "hello@shefmeetschef.nz");
    expect(contactEmail()).toBe("hello@shefmeetschef.nz");
    vi.stubEnv("CONTACT_EMAIL", "  privacy+takedown@mail.example.org \n");
    expect(contactEmail()).toBe("privacy+takedown@mail.example.org");

    for (const bad of [
      "not-an-email",
      "@shefmeetschef",
      "shef@localhost",
      "two words@example.com",
      "mailto:hello@example.com",
      "Shef <hello@example.com>",
      "a@example.com,b@example.com",
      "hello@example.com\nBcc: x@evil.example",
      "javascript:alert(1)//@example.com",
      `${"a".repeat(250)}@example.com`,
    ]) {
      vi.stubEnv("CONTACT_EMAIL", bad);
      expect({ bad, email: contactEmail() }).toEqual({ bad, email: null });
    }
  });

  it("contactEmail is null when unset", () => {
    vi.stubEnv("CONTACT_EMAIL", "");
    expect(contactEmail()).toBeNull();
    vi.stubEnv("CONTACT_EMAIL", "   ");
    expect(contactEmail()).toBeNull();
    vi.stubEnv("CONTACT_EMAIL", undefined as unknown as string);
    delete process.env.CONTACT_EMAIL;
    expect(contactEmail()).toBeNull();
  });

  it("LEGAL_PAGES lists the five paths and titles in footer order", () => {
    expect(LEGAL_PAGES.map((p) => p.href)).toEqual(["/privacy", "/terms", "/disclaimer", "/contact", "/data-deletion"]);
    const titles = LEGAL_PAGES.map((p) => p.title);
    expect(titles[0]).toMatch(/privacy/i);
    expect(titles[1]).toMatch(/terms/i);
    expect(titles[2]).toMatch(/disclaimer/i);
    expect(titles[3]).toMatch(/contact/i);
    expect(titles[4]).toMatch(/data deletion/i);
    for (const t of titles) expect(t.length).toBeGreaterThan(0);
  });

  it("the drafts are not marked reviewed yet and carry a last-updated date", () => {
    expect(LEGAL_REVIEWED).toBe(false);
    expect(LEGAL_UPDATED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
