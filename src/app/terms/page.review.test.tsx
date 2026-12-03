import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Task 4 slice A review (B2, NIT6) for /terms:
 * - B2: outside reels are not described as "private to you". Other cooks can't see them; only you
 *   and Shef (as the site admin) can.
 * - NIT6: if a reel already featured your remix and you delete your account, Shef takes that reel
 *   down when you ask.
 */

import TermsPage from "./page";

async function text() {
  const ui = await (TermsPage as () => unknown)();
  render(ui as React.ReactElement);
  return (document.body.textContent ?? "").replace(/\s+/g, " ");
}

describe("/terms (review)", () => {
  it("says other cooks can't see your outside reels, only you and Shef as the admin", async () => {
    const t = await text();
    expect(t).not.toMatch(/private to you/i);
    expect(t).toMatch(/other cooks (can[’']t|cannot|can not) see/i);
    expect(t).toMatch(/only you and Shef/i);
    expect(t).toMatch(/admin/i);
  });

  it("says Shef takes down a reel that featured your remix on request after you delete your account", async () => {
    const t = await text();
    expect(t).toMatch(/already featured/i);
    expect(t).toMatch(/delete (your|the) account|your account is deleted/i);
    expect(t).toMatch(/take (it|the reel|that reel) down[^.]{0,40}(on request|if you ask|when you ask)|(ask|request)[^.]{0,80}take (it|the reel|that reel) down/i);
  });
});
