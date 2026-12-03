import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";

vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Contract: /goodbye renders a client helper that calls clearOfflineCache() from
 * @/lib/pwa/register once when the page loads, so a deleted account leaves nothing offline.
 */

const { clearOfflineCache } = vi.hoisted(() => ({ clearOfflineCache: vi.fn(async () => undefined) }));
vi.mock("@/lib/pwa/register", () => ({
  clearOfflineCache,
  keepOffline: vi.fn(async () => undefined),
  registerServiceWorker: vi.fn(async () => undefined),
}));

import GoodbyePage from "./page";

beforeEach(() => clearOfflineCache.mockClear());

describe("/goodbye (offline cache)", () => {
  it("clears the offline cache on load", async () => {
    const ui = await (GoodbyePage as () => unknown)();
    render(ui as React.ReactElement);
    await waitFor(() => expect(clearOfflineCache).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    // Once per load (React strict effects aside, never on every render).
    expect(clearOfflineCache.mock.calls.length).toBeLessThanOrEqual(2);
  });
});
