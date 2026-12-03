import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import SiteFooter from "./SiteFooter";

vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Contract (task 4 slice A): the footer links to the five legal pages, in LEGAL_PAGES order
 * (privacy, terms, disclaimer, contact, data deletion), each a 44px target (min-h-11 or larger).
 * The existing footer behaviour is covered by SiteFooter.test.tsx and is unchanged.
 */

const TARGET_44 = /(^|\s)(min-h|h)-(1[1-9]|[2-9]\d)(\s|$)/;

describe("SiteFooter legal links", () => {
  it("links to privacy, terms, disclaimer, contact and data deletion with 44px targets", () => {
    render(<SiteFooter />);
    const footer = within(screen.getByRole("contentinfo"));
    const cases: [RegExp, string][] = [
      [/privacy/i, "/privacy"],
      [/terms/i, "/terms"],
      [/disclaimer/i, "/disclaimer"],
      [/contact/i, "/contact"],
      [/data deletion/i, "/data-deletion"],
    ];
    const found = cases.map(([name, href]) => {
      const link = footer.getAllByRole("link", { name }).find((a) => a.getAttribute("href") === href);
      expect({ href, found: Boolean(link) }).toEqual({ href, found: true });
      expect(link!.className).toMatch(TARGET_44);
      // same tab, internal page
      expect(link!.getAttribute("target")).toBeNull();
      return link!;
    });
    // in footer order
    const all = footer.getAllByRole("link");
    const positions = found.map((l) => all.indexOf(l));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });
});
