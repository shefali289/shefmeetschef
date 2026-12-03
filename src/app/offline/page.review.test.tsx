import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Review follow-up (task 4 slice C): the /offline link to /recipes must not suggest the list works
 * offline (it is never cached). Its text says to browse recipes once you're back online, e.g.
 * "Browse recipes when you're back online".
 */

import OfflinePage from "./page";

describe("/offline (review follow-ups)", () => {
  it("the /recipes link says to browse recipes when you're back online", () => {
    render(<OfflinePage />);
    const link = screen.getAllByRole("link").find((a) => a.getAttribute("href") === "/recipes");
    expect(link).toBeDefined();
    const text = (link!.textContent ?? "").replace(/\s+/g, " ").replace(/’/g, "'").trim();
    expect(text).toMatch(/browse recipes/i);
    expect(text).toMatch(/(back )?online|connection|signal/i);
  });
});
