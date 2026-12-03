import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/*
 * Contract: <SaveButton /> calls keepOffline(slug) from @/lib/pwa/register once, after toggleSave
 * returns { ok: true, saved: true } for a save. An unsave, an error (e.g. the 30 saves limit) or a
 * signed-out visitor never asks.
 */

const { toggleSave, keepOffline } = vi.hoisted(() => ({
  toggleSave: vi.fn(),
  keepOffline: vi.fn(async () => undefined),
}));
vi.mock("@/app/cookbook/actions", () => ({
  toggleSave,
  createFolder: vi.fn(),
  renameFolder: vi.fn(),
  deleteFolder: vi.fn(),
  moveSave: vi.fn(),
}));
vi.mock("@/lib/pwa/register", () => ({
  keepOffline,
  clearOfflineCache: vi.fn(async () => undefined),
  registerServiceWorker: vi.fn(async () => undefined),
}));

import SaveButton from "./SaveButton";

const RECIPE = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  toggleSave.mockReset();
  keepOffline.mockClear();
});

describe("SaveButton (offline)", () => {
  it("after a save succeeds it asks to keep the recipe offline", async () => {
    const user = userEvent.setup();

    // A failed save (limit reached) does not ask.
    toggleSave.mockImplementationOnce(async () => ({ saved: false, error: "You've used 30 of 30 saves" }));
    const failed = render(<SaveButton recipeId={RECIPE} slug="masala-chai" saved={false} signedIn />);
    await user.click(screen.getByRole("button", { name: /save to my cookbook/i }));
    await screen.findByRole("alert");
    expect(keepOffline).not.toHaveBeenCalled();
    failed.unmount();

    // An unsave does not ask.
    toggleSave.mockImplementationOnce(async () => ({ saved: false, ok: true }));
    const unsave = render(<SaveButton recipeId={RECIPE} slug="masala-chai" saved signedIn />);
    await user.click(screen.getByRole("button", { name: /save to my cookbook/i }));
    await screen.findByText(/removed from your cookbook/i);
    expect(keepOffline).not.toHaveBeenCalled();
    unsave.unmount();

    // A successful save asks once, for this recipe.
    toggleSave.mockImplementationOnce(async () => ({ saved: true, ok: true }));
    render(<SaveButton recipeId={RECIPE} slug="masala-chai" saved={false} signedIn />);
    await user.click(screen.getByRole("button", { name: /save to my cookbook/i }));
    await waitFor(() => expect(keepOffline).toHaveBeenCalledWith("masala-chai"));
    await new Promise((r) => setTimeout(r, 20));
    expect(keepOffline).toHaveBeenCalledTimes(1);
  });
});
