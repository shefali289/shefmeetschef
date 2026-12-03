import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/*
 * Contract: when a signed-in user submits the Sign out form, AuthButton calls clearOfflineCache()
 * from @/lib/pwa/register, and the form still posts to /auth/sign-out. Signing out must still happen
 * if clearing fails: either the submit is not prevented, or it is prevented and the form is then
 * submitted (form.submit() or form.requestSubmit()).
 */

const { clearOfflineCache } = vi.hoisted(() => ({ clearOfflineCache: vi.fn(async () => undefined) }));
vi.mock("@/lib/pwa/register", () => ({
  clearOfflineCache,
  keepOffline: vi.fn(async () => undefined),
  registerServiceWorker: vi.fn(async () => undefined),
}));

import AuthButton from "./AuthButton";

let prevented: boolean[] = [];
const recordSubmit = (e: Event) => prevented.push(e.defaultPrevented);
let submitSpy: ReturnType<typeof vi.spyOn>;
let requestSubmitSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  clearOfflineCache.mockReset();
  clearOfflineCache.mockImplementation(async () => undefined);
  prevented = [];
  // Bubble phase on window runs after React's root listener, so it sees preventDefault.
  window.addEventListener("submit", recordSubmit);
  submitSpy = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => undefined);
  requestSubmitSpy = vi.spyOn(HTMLFormElement.prototype, "requestSubmit");
});

afterEach(() => {
  window.removeEventListener("submit", recordSubmit);
  submitSpy.mockRestore();
  requestSubmitSpy.mockRestore();
});

async function signOutGoesAhead() {
  await waitFor(() => {
    const notPrevented = prevented.length > 0 && prevented[prevented.length - 1] === false;
    const resubmitted = submitSpy.mock.calls.length + requestSubmitSpy.mock.calls.length > 0;
    expect(notPrevented || resubmitted, "the sign-out form is still submitted").toBe(true);
  });
}

describe("AuthButton (offline cache)", () => {
  it("sign-out also posts clear-private", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<AuthButton configured user={{ email: "cook@example.com" }} />);
    const button = screen.getByRole("button", { name: /sign out/i });
    const form = button.closest("form")!;
    expect(form.getAttribute("action")).toBe("/auth/sign-out");
    expect(form.getAttribute("method")?.toLowerCase()).toBe("post");

    await user.click(button);
    await waitFor(() => expect(clearOfflineCache).toHaveBeenCalledTimes(1));
    await signOutGoesAhead();
    unmount();

    // Clearing fails: sign-out still goes ahead.
    prevented = [];
    submitSpy.mockClear();
    requestSubmitSpy.mockClear();
    clearOfflineCache.mockImplementation(async () => {
      throw new Error("caches unavailable");
    });
    render(<AuthButton configured user={{ email: "cook@example.com" }} />);
    await user.click(screen.getByRole("button", { name: /sign out/i }));
    await waitFor(() => expect(clearOfflineCache).toHaveBeenCalledTimes(2));
    await signOutGoesAhead();
  });
});
