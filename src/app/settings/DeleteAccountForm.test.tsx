import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/*
 * Contract: <DeleteAccountForm /> (src/app/settings/DeleteAccountForm.tsx, "use client", no props).
 * Posts to deleteAccountAction from ./actions with useActionState.
 * - A "Delete my account" button opens an inline confirmation (no browser dialog) with a heading
 *   (tabIndex -1, focused when it opens) that says what will be deleted, a text field named
 *   "confirmation" whose label includes "delete my account", a "Permanently delete my account"
 *   submit button and a "Cancel" button.
 * - The submit button is disabled until the field equals "delete my account" exactly.
 * - Cancel closes the confirmation and returns focus to "Delete my account".
 * - state.error is shown with role="alert"; state.contact adds a link to /contact.
 * - Buttons and the field are 44px targets.
 */

const { deleteAccountAction } = vi.hoisted(() => ({
  deleteAccountAction: vi.fn(async (_prev: unknown, _fd: FormData) => ({}) as { error?: string; contact?: boolean }),
}));
vi.mock("./actions", () => ({ deleteAccountAction }));

import DeleteAccountForm from "./DeleteAccountForm";

const TARGET_44 = /(^|\s)(min-h|h|size)-(1[1-9]|[2-9]\d)(\s|$)/;

beforeEach(() => {
  deleteAccountAction.mockReset();
  deleteAccountAction.mockImplementation(async () => ({}));
});

async function open() {
  const user = userEvent.setup();
  render(<DeleteAccountForm />);
  await user.click(screen.getByRole("button", { name: /^delete my account$/i }));
  return user;
}

describe("DeleteAccountForm", () => {
  it("Delete my account opens an inline confirmation with a labelled text field", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    render(<DeleteAccountForm />);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^delete my account$/i }));

    const field = screen.getByRole("textbox", { name: /delete my account/i });
    expect(field).toHaveAttribute("name", "confirmation");
    expect(screen.getByRole("button", { name: /permanently delete my account/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /cancel/i })).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(deleteAccountAction).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it("the confirm button stays disabled until the phrase is typed", async () => {
    const user = await open();
    const field = screen.getByRole("textbox", { name: /delete my account/i });
    const confirm = screen.getByRole("button", { name: /permanently delete my account/i });
    expect(confirm).toBeDisabled();
    await user.type(field, "delete my");
    expect(confirm).toBeDisabled();
    await user.clear(field);
    await user.type(field, "Delete My Account");
    expect(confirm).toBeDisabled();
    await user.clear(field);
    await user.type(field, "delete my account");
    expect(confirm).toBeEnabled();

    await user.click(confirm);
    await waitFor(() => expect(deleteAccountAction).toHaveBeenCalledTimes(1));
    const fd = deleteAccountAction.mock.calls[0][1];
    expect(fd.get("confirmation")).toBe("delete my account");
  });

  it("focus moves to the confirmation heading and Cancel returns it", async () => {
    const user = await open();
    const heading = screen.getByRole("heading", { name: /delet/i });
    expect(heading).toHaveAttribute("tabindex", "-1");
    expect(heading).toHaveFocus();

    await user.click(screen.getByRole("button", { name: /cancel/i }));
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(deleteAccountAction).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^delete my account$/i })).toHaveFocus();
  });

  it("errors are announced (role=alert)", async () => {
    deleteAccountAction.mockImplementation(async () => ({ error: "Something went wrong. Please try again." }));
    const user = await open();
    await user.type(screen.getByRole("textbox", { name: /delete my account/i }), "delete my account");
    await user.click(screen.getByRole("button", { name: /permanently delete my account/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong. Please try again.");
  });

  it("a not-set-up or admin answer links to /contact", async () => {
    deleteAccountAction.mockImplementation(async () => ({ error: "Account deletion is not set up yet.", contact: true }));
    const user = await open();
    await user.type(screen.getByRole("textbox", { name: /delete my account/i }), "delete my account");
    await user.click(screen.getByRole("button", { name: /permanently delete my account/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/not set up yet/);
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toContain("/contact");
  });

  it("44px targets", async () => {
    render(<DeleteAccountForm />);
    expect(screen.getByRole("button", { name: /^delete my account$/i }).className).toMatch(TARGET_44);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^delete my account$/i }));
    for (const b of screen.getAllByRole("button")) expect(b.className).toMatch(TARGET_44);
    expect(screen.getByRole("textbox", { name: /delete my account/i }).className).toMatch(TARGET_44);
  });
});
