// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

/*
 * Task 4 review (nit 5): story-card font loading. A failed font read is not remembered: the next
 * story request reads the fonts again and succeeds. A successful read is kept (not re-read).
 */

vi.mock("server-only", () => ({}));
const { state } = vi.hoisted(() => ({ state: { failNext: 0, reads: 0 } }));
vi.mock("node:fs/promises", async (orig) => {
  const actual = await orig<typeof import("node:fs/promises")>();
  const readFile = vi.fn(async (...args: Parameters<typeof actual.readFile>) => {
    state.reads++;
    if (state.failNext > 0) {
      state.failNext--;
      throw Object.assign(new Error("EMFILE: too many open files"), { code: "EMFILE" });
    }
    return actual.readFile(...args);
  });
  return { ...actual, default: { ...actual, readFile }, readFile };
});

import { storyImageResponse } from "./story-card";
import { recipeStoryText } from "./story";

const text = recipeStoryText({ title: "Masala Chai" });
const CC = "public, s-maxage=3600";

describe("story-card fonts (review)", () => {
  it("a failed font read is not remembered; the next call retries and succeeds", async () => {
    state.failNext = 1;
    // the first call may fail (or draw without fonts); either way it must not poison later calls
    await storyImageResponse(text, null, CC).then(
      (r) => r.arrayBuffer(),
      () => null,
    );
    const readsAfterFailure = state.reads;
    expect(readsAfterFailure).toBeGreaterThan(0);

    const res = await storyImageResponse(text, null, CC);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^image\/png/);
    await res.arrayBuffer();
    expect(state.reads).toBeGreaterThan(readsAfterFailure);

    // once read, the fonts are kept
    const readsAfterSuccess = state.reads;
    const again = await storyImageResponse(text, null, CC);
    await again.arrayBuffer();
    expect(state.reads).toBe(readsAfterSuccess);
  });
});
