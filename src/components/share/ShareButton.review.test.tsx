import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ShareButton from "./ShareButton";

/*
 * Task 4 review (blocking 2, nit 9): ShareButton on iPhone.
 * Safari only lets navigator.share run inside the tap's user activation, so nothing may be awaited
 * between the tap and navigator.share().
 * - Preload: where navigator.canShare exists, the story PNG is fetched BEFORE the tap.
 *   preload="mount" (the default, single recipe or remix page): on mount.
 *   preload="intent" (lists such as RemixCard): on pointerenter or focus of the Share button, not on
 *   mount. Without navigator.canShare nothing is preloaded.
 * - On tap, navigator.share is called synchronously in the click handler: with files when the
 *   preloaded file is ready and canShare accepts it, otherwise { title, url }.
 * - A NotAllowedError (or any non-abort error) from share falls back to copying the link and
 *   announces it in the status region. If the clipboard also fails, the link itself is shown as
 *   text so it can be copied by hand.
 * - The status text uses font-sans, never the handwritten font-hand.
 */

const URL_ABS = "https://shef.example/recipes/masala-chai";
const STORY = "/recipes/masala-chai/story";
const TITLE = "Masala Chai";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

const pngResponse = () => ({
  ok: true,
  status: 200,
  headers: new Headers({ "content-type": "image/png" }),
  blob: async () => new Blob([PNG], { type: "image/png" }),
  arrayBuffer: async () => PNG.buffer.slice(0),
});

type Nav = { share?: unknown; canShare?: unknown; clipboard?: unknown };
const KEYS = ["share", "canShare", "clipboard"];
function setNavigator(values: Nav) {
  for (const [key, value] of Object.entries(values)) {
    Object.defineProperty(navigator, key, { value, configurable: true, writable: true });
  }
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => pngResponse());
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of KEYS) delete (navigator as unknown as Record<string, unknown>)[key];
});

const storyFetches = () => fetchMock.mock.calls.filter(([u]) => String(u).includes(STORY)).length;
const flush = () => act(async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
});

describe("ShareButton (review: iPhone share)", () => {
  it("preloads the story file on mount when canShare exists, before any tap", async () => {
    setNavigator({ share: vi.fn(async () => {}), canShare: vi.fn(() => true), clipboard: { writeText: vi.fn() } });
    render(<ShareButton url={URL_ABS} title={TITLE} storyUrl={STORY} />);
    await flush();
    expect(storyFetches()).toBe(1);
  });

  it("does not preload without navigator.canShare", async () => {
    setNavigator({ share: vi.fn(async () => {}), clipboard: { writeText: vi.fn() } });
    render(<ShareButton url={URL_ABS} title={TITLE} storyUrl={STORY} />);
    await flush();
    expect(storyFetches()).toBe(0);
  });

  it('preload="intent" waits for pointerenter or focus, not mount', async () => {
    setNavigator({ share: vi.fn(async () => {}), canShare: vi.fn(() => true), clipboard: { writeText: vi.fn() } });
    const { unmount } = render(<ShareButton url={URL_ABS} title={TITLE} storyUrl={STORY} preload="intent" />);
    await flush();
    expect(storyFetches()).toBe(0);
    fireEvent.pointerEnter(screen.getByRole("button", { name: /^share/i }));
    await flush();
    expect(storyFetches()).toBe(1);
    unmount();

    fetchMock.mockClear();
    render(<ShareButton url={URL_ABS} title={TITLE} storyUrl={STORY} preload="intent" />);
    await flush();
    expect(storyFetches()).toBe(0);
    act(() => screen.getByRole("button", { name: /^share/i }).focus());
    await flush();
    expect(storyFetches()).toBe(1);
  });

  it("calls navigator.share synchronously on tap with the preloaded file", async () => {
    const share = vi.fn(async () => {});
    const canShare = vi.fn((data?: ShareData) => Boolean(data?.files?.length));
    setNavigator({ share, canShare, clipboard: { writeText: vi.fn() } });
    render(<ShareButton url={URL_ABS} title={TITLE} storyUrl={STORY} />);
    await flush(); // the preload finishes before the tap

    fireEvent.click(screen.getByRole("button", { name: /^share/i }));
    // no await between the tap and share
    expect(share).toHaveBeenCalledTimes(1);
    const data = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(data).toMatchObject({ title: TITLE, url: URL_ABS });
    expect(data.files).toHaveLength(1);
    expect(data.files![0].type).toBe("image/png");
    // the tap itself does not fetch again
    expect(storyFetches()).toBe(1);
  });

  it("a tap before the file is ready shares the link at once, never waiting for the fetch", async () => {
    fetchMock.mockImplementation(() => new Promise(() => {})); // the story never arrives
    const share = vi.fn(async () => {});
    setNavigator({ share, canShare: vi.fn(() => true), clipboard: { writeText: vi.fn() } });
    render(<ShareButton url={URL_ABS} title={TITLE} storyUrl={STORY} />);

    fireEvent.click(screen.getByRole("button", { name: /^share/i }));
    expect(share).toHaveBeenCalledTimes(1);
    const data = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(data).toMatchObject({ title: TITLE, url: URL_ABS });
    expect(data.files).toBeUndefined();
  });

  it("NotAllowedError from share falls back to copying the link and announces it", async () => {
    const share = vi.fn(async () => {
      throw new DOMException("Must be handling a user gesture", "NotAllowedError");
    });
    const writeText = vi.fn(async () => {});
    setNavigator({ share, canShare: vi.fn(() => true), clipboard: { writeText } });
    render(<ShareButton url={URL_ABS} title={TITLE} storyUrl={STORY} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /^share/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(URL_ABS));
    await waitFor(() => expect(screen.getByRole("status").textContent?.trim()).not.toBe(""));
  });

  it("if the clipboard also fails, the link is shown as text to copy by hand", async () => {
    const share = vi.fn(async () => {
      throw new DOMException("Must be handling a user gesture", "NotAllowedError");
    });
    const writeText = vi.fn(async () => {
      throw new DOMException("Write permission denied", "NotAllowedError");
    });
    setNavigator({ share, canShare: vi.fn(() => true), clipboard: { writeText } });
    render(<ShareButton url={URL_ABS} title={TITLE} storyUrl={STORY} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /^share/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    await waitFor(() => {
      const shownAsText = (document.body.textContent ?? "").includes(URL_ABS);
      const shownInField = [...document.querySelectorAll("input, textarea")].some((el) => (el as HTMLInputElement).value === URL_ABS);
      expect(shownAsText || shownInField).toBe(true);
    });
    expect(screen.getByRole("status").textContent?.trim()).not.toBe("");
  });

  it("the status text uses font-sans, not font-hand", () => {
    render(<ShareButton url={URL_ABS} title={TITLE} storyUrl={STORY} />);
    const status = screen.getByRole("status");
    expect(status.className).not.toMatch(/(^|\s)font-hand(\s|$)/);
    expect(status.className).toMatch(/(^|\s)font-sans(\s|$)/);
  });
});
