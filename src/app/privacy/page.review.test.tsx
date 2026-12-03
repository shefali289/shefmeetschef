import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Task 4 slice A review (B2, NIT5) for /privacy:
 * - B2: Shef, as the admin, can see your outside reels, remixes and photos, including ones
 *   waiting for a check.
 * - NIT5: mentions your avatar and diet preferences; GitHub stores the encrypted backups (in the
 *   US); data is kept until you delete your account; Gemini checks remix photos.
 */

import PrivacyPage from "./page";

async function text() {
  const ui = await (PrivacyPage as () => unknown)();
  render(ui as React.ReactElement);
  return (document.body.textContent ?? "").replace(/\s+/g, " ");
}

/** The sentence(s) of `t` that match `re`. */
const sentences = (t: string, re: RegExp) => t.split(/(?<=[.!?])\s+/).filter((s) => re.test(s));

describe("/privacy (review)", () => {
  it("says Shef as the admin can see your outside reels, remixes and photos, including ones waiting for a check", async () => {
    const t = await text();
    const admin = sentences(t, /admin/i).join(" ");
    expect(admin).toMatch(/Shef/);
    expect(admin).toMatch(/outside reels/i);
    expect(admin).toMatch(/remixes/i);
    expect(admin).toMatch(/photos/i);
    expect(admin).toMatch(/waiting for (a|the|their) check/i);
  });

  it("mentions the avatar, diet preferences, GitHub backups in the US, keeping data until you delete, and Gemini checking remix photos", async () => {
    const t = await text();
    expect(t).toMatch(/avatar/i);
    expect(t).toMatch(/diet(ary)? preferences/i);
    const backups = sentences(t, /GitHub/).join(" ");
    expect(backups).toMatch(/encrypted/i);
    expect(backups).toMatch(/backups?/i);
    expect(backups).toMatch(/\bUS\b|United States/);
    expect(t).toMatch(/until you delete your account/i);
    const gemini = sentences(t, /Gemini/).join(" ");
    expect(gemini).toMatch(/checks?[^.]{0,60}remix photos|remix photos[^.]{0,60}check/i);
  });
});
