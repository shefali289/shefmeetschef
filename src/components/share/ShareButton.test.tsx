import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ShareButton from "./ShareButton";

/*
 * Contract (task 4 slice B): <ShareButton url title storyUrl /> (client component)
 * - A "Share" button (accessible name starts with "Share"), a 44px target (min-h-11 or larger).
 * - On click:
 *   1. If navigator.canShare accepts { files: [story PNG] } (fetched from storyUrl, same origin),
 *      navigator.share({ files: [File image/png *.png], title, url }).
 *   2. Otherwise, if navigator.share exists, navigator.share({ title, url }) with no files.
 *   3. Otherwise navigator.clipboard.writeText(url) and "Link copied" in a polite live region
 *      (role="status") that is in the page before the click.
 *   The person closing the share sheet (AbortError) is not an error and copies nothing.
 * - Always a "Download story image" link to storyUrl with the download attribute, also 44px.
 */

const URL_ABS = "https://shef.example/recipes/masala-chai";
const STORY = "/recipes/masala-chai/story";
const TITLE = "Masala Chai";
const TARGET_44 = /(^|\s)(min-h|h|size)-(1[1-9]|[2-9]\d|\[(4[4-9]|[5-9]\d)px\])(\s|$)/;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

type Nav = { share?: unknown; canShare?: unknown; clipboard?: unknown };

function setNavigator(values: Nav) {
  for (const [key, value] of Object.entries(values)) {
    Object.defineProperty(navigator, key, { value, configurable: true, writable: true });
  }
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "image/png" }),
    blob: async () => new Blob([PNG], { type: "image/png" }),
    arrayBuffer: async () => PNG.buffer.slice(0),
  }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of ["share", "canShare", "clipboard"]) delete (navigator as unknown as Record<string, unknown>)[key];
});

const renderButton = () => render(<ShareButton url={URL_ABS} title={TITLE} storyUrl={STORY} />);

describe("ShareButton", () => {
  it("shares the story file, title and link when navigator.canShare accepts files", async () => {
    const user = userEvent.setup();
    const share = vi.fn(async () => {});
    const canShare = vi.fn((data?: ShareData) => Boolean(data?.files?.length));
    const writeText = vi.fn(async () => {});
    setNavigator({ share, canShare, clipboard: { writeText } });

    renderButton();
    await user.click(screen.getByRole("button", { name: /^share/i }));

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    // the story was fetched from its own same-origin path
    expect(String(fetchMock.mock.calls[0][0])).toContain(STORY);
    const data = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(data.title).toBe(TITLE);
    expect(data.url).toBe(URL_ABS);
    expect(data.files).toHaveLength(1);
    const file = data.files![0];
    expect(file).toBeInstanceOf(File);
    expect(file.type).toBe("image/png");
    expect(file.name).toMatch(/\.png$/);
    expect(canShare).toHaveBeenCalledWith(expect.objectContaining({ files: [file] }));
    expect(writeText).not.toHaveBeenCalled();
  });

  it("otherwise shares the link", async () => {
    // canShare says no to files
    const user = userEvent.setup();
    const share = vi.fn(async () => {});
    const writeText = vi.fn(async () => {});
    setNavigator({ share, canShare: vi.fn(() => false), clipboard: { writeText } });
    const { unmount } = renderButton();
    await user.click(screen.getByRole("button", { name: /^share/i }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    let data = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(data).toMatchObject({ title: TITLE, url: URL_ABS });
    expect(data.files).toBeUndefined();
    expect(writeText).not.toHaveBeenCalled();
    unmount();

    // no canShare at all (older browsers with share only)
    delete (navigator as unknown as Record<string, unknown>).canShare;
    share.mockClear();
    renderButton();
    await user.click(screen.getByRole("button", { name: /^share/i }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    data = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(data).toMatchObject({ title: TITLE, url: URL_ABS });
    expect(data.files).toBeUndefined();
  });

  it("otherwise copies the link and announces Link copied", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => {});
    setNavigator({ clipboard: { writeText } });
    renderButton();

    // the live region is in the page before anything is announced
    const status = screen.getByRole("status");
    expect(status).not.toHaveTextContent("Link copied");

    await user.click(screen.getByRole("button", { name: /^share/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(URL_ABS));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Link copied"));
    expect(screen.getByRole("status")).toBe(status);
  });

  it("always offers Download story image", () => {
    const envs: Nav[] = [
      { share: vi.fn(), canShare: vi.fn(() => true), clipboard: { writeText: vi.fn() } },
      { share: vi.fn(), clipboard: { writeText: vi.fn() } },
      { clipboard: { writeText: vi.fn() } },
    ];
    for (const env of envs) {
      for (const key of ["share", "canShare", "clipboard"]) delete (navigator as unknown as Record<string, unknown>)[key];
      setNavigator(env);
      const { unmount } = renderButton();
      const link = screen.getByRole("link", { name: /download story image/i });
      expect(link).toHaveAttribute("href", STORY);
      expect(link).toHaveAttribute("download");
      expect(link.className).toMatch(TARGET_44);
      unmount();
    }
  });

  it("labelled button with a 44px target", () => {
    renderButton();
    const button = screen.getByRole("button", { name: /^share/i });
    expect(button.tagName).toBe("BUTTON");
    expect(button).toHaveAttribute("type", "button");
    expect(button.className).toMatch(TARGET_44);
  });

  /* ---------- edge cases ---------- */

  it("edge: closing the share sheet (AbortError) is not an error and copies nothing", async () => {
    const user = userEvent.setup();
    const share = vi.fn(async () => {
      throw new DOMException("Share canceled", "AbortError");
    });
    const writeText = vi.fn(async () => {});
    setNavigator({ share, clipboard: { writeText } });
    renderButton();
    await user.click(screen.getByRole("button", { name: /^share/i }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    // give any fallback a chance to run
    await new Promise((r) => setTimeout(r, 20));
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).not.toHaveTextContent(/link copied/i);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
