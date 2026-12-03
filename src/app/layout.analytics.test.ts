// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Task 4 slice D: the root layout renders <CloudflareAnalytics /> once, so the first page of a
 * visit can load the beacon (the component itself decides whether the page is public). Checked on
 * the source because the layout renders <html>, which Testing Library cannot mount.
 */

const layout = readFileSync(resolve(__dirname, "layout.tsx"), "utf8");

describe("root layout (analytics)", () => {
  it("renders CloudflareAnalytics from the root layout", () => {
    expect(layout).toMatch(/import\s+CloudflareAnalytics\s+from\s+["']@\/components\/analytics\/CloudflareAnalytics["']/);
    expect(layout.match(/<CloudflareAnalytics\s*\/>/g) ?? []).toHaveLength(1);
  });
});
