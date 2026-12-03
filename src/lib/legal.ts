// Shared legal settings (safe in the browser: no secrets, no server-only imports).

export type LegalPage = { href: string; title: string };

/** False until Shefali has read the drafts. While false, each legal page shows a draft note. */
export const LEGAL_REVIEWED: boolean = false;
/** Shown as "Last updated <date>" on each legal page. */
export const LEGAL_UPDATED: string = "2026-12-03";

/** The five legal pages, in footer order. */
export const LEGAL_PAGES: readonly LegalPage[] = [
  { href: "/privacy", title: "Privacy policy" },
  { href: "/terms", title: "Terms of use" },
  { href: "/disclaimer", title: "Food and health disclaimer" },
  { href: "/contact", title: "Contact and takedowns" },
  { href: "/data-deletion", title: "Data deletion" },
];

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

/** CONTACT_EMAIL when it is one plain, valid address, else null. Read on every call. */
export function contactEmail(): string | null {
  const value = process.env.CONTACT_EMAIL?.trim();
  if (!value || value.length > 254 || !EMAIL_RE.test(value)) return null;
  return value;
}
