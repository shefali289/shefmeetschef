import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Contract (task 4 CI): recipe embeds are click-to-load. The privacy page keeps its "cookieless, no
 * cookie banner" promise honest by saying, in one sentence, that playing an embedded reel or video
 * loads content from Instagram or YouTube, which may set their own cookies.
 */

import PrivacyPage from "./page";

async function pageText() {
  const ui = await (PrivacyPage as () => unknown)();
  render(ui as React.ReactElement);
  return (document.body.textContent ?? "").replace(/\s+/g, " ");
}

describe("/privacy embeds", () => {
  it("says playing an embedded reel or video loads content from Instagram or YouTube, which may set cookies", async () => {
    const text = await pageText();
    const sentences = text.split(/(?<=[.!?])\s+/);
    const match = sentences.find(
      (s) =>
        /\bplay(ing|s)?\b/i.test(s) &&
        /\b(reel|video)s?\b/i.test(s) &&
        /Instagram/.test(s) &&
        /YouTube/.test(s) &&
        /cookies?/i.test(s),
    );
    expect({ found: Boolean(match), sentences }).toMatchObject({ found: true });
  });

  it("makes clear nothing loads from Instagram or YouTube until you press play", async () => {
    const text = await pageText();
    expect(text).toMatch(/(until|only (when|if|after)|unless)[^.]*\bplay/i);
  });
});
