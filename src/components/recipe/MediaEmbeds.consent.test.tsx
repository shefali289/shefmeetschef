import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import MediaEmbeds from "./MediaEmbeds";

/*
 * Contract (task 4 CI, Lighthouse best-practices on /recipes/masala-chai): embeds are click-to-load.
 * - First render has NO iframe (server HTML included), so no third-party cookies or requests on load.
 * - Each valid embed shows a placeholder box with the embed's own size (no layout shift):
 *   Instagram keeps h-[620px] + max-w-[400px]; YouTube keeps aspect-video.
 *   Inside it: a <button type="button"> with min-h-11 named
 *   "Play the Instagram reel: <title>" / "Play the YouTube video: <title>", and a short note that
 *   playing loads content from Instagram / YouTube, which may set cookies.
 * - Clicking swaps that placeholder for the iframe (same src, sandbox, referrerPolicy, title as before)
 *   and keeps focus inside the embeds (not dropped to <body>). Each embed loads independently.
 * - Invalid URLs render nothing (no button, no iframe).
 */

const REEL = "https://www.instagram.com/reel/ABC123/";
const YT = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const IG_NAME = "Play the Instagram reel: Masala Chai";
const YT_NAME = "Play the YouTube video: Masala Chai";

/** Nearest ancestor (or self) whose class list contains every given class. */
function boxWith(el: HTMLElement, classes: string[]): HTMLElement | null {
  let node: HTMLElement | null = el;
  while (node) {
    const list = (node.getAttribute("class") ?? "").split(/\s+/);
    if (classes.every((c) => list.includes(c))) return node;
    node = node.parentElement;
  }
  return null;
}

describe("MediaEmbeds click-to-load", () => {
  it("renders no iframe on first render, only play buttons", () => {
    const { container } = render(<MediaEmbeds title="Masala Chai" reelUrl={REEL} youtubeUrl={YT} />);
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.queryByTitle("Instagram reel: Masala Chai")).toBeNull();
    expect(screen.queryByTitle("YouTube video: Masala Chai")).toBeNull();
    expect(screen.getByRole("button", { name: IG_NAME })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: YT_NAME })).toBeInTheDocument();
  });

  it("server HTML has no iframe and no embed URL, so nothing third-party loads with the page", () => {
    const html = renderToStaticMarkup(<MediaEmbeds title="Masala Chai" reelUrl={REEL} youtubeUrl={YT} />);
    expect(html).not.toMatch(/<iframe/i);
    expect(html).not.toContain("instagram.com/reel/ABC123/embed");
    expect(html).not.toContain("youtube-nocookie.com/embed");
    expect(html).toContain("Play the Instagram reel: Masala Chai");
  });

  it("play buttons are type=button with a 44px minimum tap height", () => {
    render(<MediaEmbeds title="Masala Chai" reelUrl={REEL} youtubeUrl={YT} />);
    for (const name of [IG_NAME, YT_NAME]) {
      const b = screen.getByRole("button", { name });
      expect(b).toHaveAttribute("type", "button");
      expect((b.getAttribute("class") ?? "").split(/\s+/)).toContain("min-h-11");
    }
  });

  it("placeholders keep the embed size so there is no layout shift", () => {
    render(<MediaEmbeds title="Masala Chai" reelUrl={REEL} youtubeUrl={YT} />);
    const ig = screen.getByRole("button", { name: IG_NAME });
    const yt = screen.getByRole("button", { name: YT_NAME });
    expect(boxWith(ig, ["h-[620px]", "max-w-[400px]", "w-full"])).not.toBeNull();
    expect(boxWith(yt, ["aspect-video", "w-full"])).not.toBeNull();
  });

  it("each placeholder says playing loads content from Instagram / YouTube, which may set cookies", () => {
    render(<MediaEmbeds title="Masala Chai" reelUrl={REEL} youtubeUrl={YT} />);
    const igBox = boxWith(screen.getByRole("button", { name: IG_NAME }), ["h-[620px]"])!;
    const ytBox = boxWith(screen.getByRole("button", { name: YT_NAME }), ["aspect-video"])!;
    expect(igBox).not.toBeNull();
    expect(ytBox).not.toBeNull();
    const igText = (igBox.textContent ?? "").replace(/\s+/g, " ");
    const ytText = (ytBox.textContent ?? "").replace(/\s+/g, " ");
    expect(igText).toMatch(/loads? content from Instagram/i);
    expect(igText).toMatch(/cookies/i);
    expect(ytText).toMatch(/loads? content from YouTube/i);
    expect(ytText).toMatch(/cookies/i);
  });

  it("clicking play swaps the Instagram placeholder for the same safe iframe", async () => {
    const user = userEvent.setup();
    render(<MediaEmbeds title="Masala Chai" reelUrl={REEL} youtubeUrl={null} />);
    await user.click(screen.getByRole("button", { name: IG_NAME }));
    const frame = screen.getByTitle("Instagram reel: Masala Chai");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame).toHaveAttribute("src", "https://www.instagram.com/reel/ABC123/embed");
    expect(frame).toHaveAttribute("referrerpolicy", "strict-origin-when-cross-origin");
    const tokens = (frame.getAttribute("sandbox") ?? "").split(/\s+/);
    expect(tokens).toContain("allow-scripts");
    expect(tokens).not.toContain("allow-top-navigation");
    // placeholder is gone
    expect(screen.queryByRole("button", { name: IG_NAME })).toBeNull();
  });

  it("clicking play swaps the YouTube placeholder for the same safe nocookie iframe", async () => {
    const user = userEvent.setup();
    render(<MediaEmbeds title="Masala Chai" reelUrl={null} youtubeUrl={YT} />);
    await user.click(screen.getByRole("button", { name: YT_NAME }));
    const frame = screen.getByTitle("YouTube video: Masala Chai");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame).toHaveAttribute("src", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(frame).toHaveAttribute("referrerpolicy", "strict-origin-when-cross-origin");
    const tokens = (frame.getAttribute("sandbox") ?? "").split(/\s+/);
    expect(tokens).toContain("allow-scripts");
    expect(tokens).not.toContain("allow-top-navigation");
    expect(screen.queryByRole("button", { name: YT_NAME })).toBeNull();
  });

  it("each embed loads independently", async () => {
    const user = userEvent.setup();
    const { container } = render(<MediaEmbeds title="Masala Chai" reelUrl={REEL} youtubeUrl={YT} />);
    await user.click(screen.getByRole("button", { name: IG_NAME }));
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
    expect(screen.getByTitle("Instagram reel: Masala Chai")).toBeInTheDocument();
    expect(screen.queryByTitle("YouTube video: Masala Chai")).toBeNull();
    expect(screen.getByRole("button", { name: YT_NAME })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: YT_NAME }));
    expect(container.querySelectorAll("iframe")).toHaveLength(2);
  });

  it("keyboard: Enter on the play button loads the embed and keeps focus in the embeds, not <body>", async () => {
    const user = userEvent.setup();
    const { container } = render(<MediaEmbeds title="Masala Chai" reelUrl={REEL} youtubeUrl={null} />);
    const button = screen.getByRole("button", { name: IG_NAME });
    button.focus();
    expect(button).toHaveFocus();
    await user.keyboard("{Enter}");
    const frame = screen.getByTitle("Instagram reel: Masala Chai");
    expect(document.activeElement).not.toBe(document.body);
    expect(container.contains(document.activeElement)).toBe(true);
    // Focus is on the iframe itself or on a wrapper that contains it.
    const active = document.activeElement as HTMLElement;
    expect(active === frame || active.contains(frame)).toBe(true);
  });

  it("invalid URLs render no button and no iframe", () => {
    const { container } = render(
      <MediaEmbeds
        title="T"
        reelUrl="javascript:alert(1)//www.instagram.com/reel/ABC123/"
        youtubeUrl="https://www.youtube.com.evil.io/watch?v=dQw4w9WgXcQ"
      />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("an invalid URL next to a valid one shows only the valid embed's button", () => {
    render(
      <MediaEmbeds title="T" reelUrl={REEL} youtubeUrl="https://www.youtube.com.evil.io/watch?v=dQw4w9WgXcQ" />,
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveAccessibleName("Play the Instagram reel: T");
  });

  it("the recipe title is shown as text, never as HTML, in the button name", () => {
    const { container } = render(
      <MediaEmbeds title={'<img src=x onerror="alert(1)">'} reelUrl={REEL} youtubeUrl={null} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(
      within(container).getByRole("button", { name: 'Play the Instagram reel: <img src=x onerror="alert(1)">' }),
    ).toBeInTheDocument();
  });
});
