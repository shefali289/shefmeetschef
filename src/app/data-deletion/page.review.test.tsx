import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

vi.mock("next/image", () => import("@/test/next-image-mock"));

/*
 * Task 4 slice A review (NIT7) for /data-deletion: the email route says "contact me and tell me the
 * email you sign in with" (people may write from another address), not "from the address you sign
 * in with".
 */

import DataDeletionPage from "./page";

describe("/data-deletion (review)", () => {
  it("asks you to tell me the email you sign in with, not to write from it", async () => {
    const ui = await (DataDeletionPage as () => unknown)();
    render(ui as React.ReactElement);
    const t = (document.body.textContent ?? "").replace(/\s+/g, " ");
    expect(t).toMatch(/contact me and tell me the email you sign in with/i);
    expect(t).not.toMatch(/from the address you sign in with/i);
  });
});
