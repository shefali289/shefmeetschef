import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType } from "react";

/*
 * Task 4 review (nit 4): src/app/admin/SentryTestButton.tsx, "use client", default export
 *   <SentryTestButton action={sendSentryTest} />, where
 *   action(prev: "sent" | "off" | null, formData) -> Promise<"sent" | "off">  (useActionState).
 * - While the action runs the button is disabled (pending state).
 * - The result is shown in a line with aria-live="polite" that is always rendered:
 *   "sent" -> a message saying the test error was sent to Sentry;
 *   "off"  -> a message saying Sentry is not set up (no SENTRY_DSN).
 */

type State = "sent" | "off" | null;
type Props = { action: (prev: State, formData: FormData) => Promise<State> };

// Loaded at run time so this file still compiles before the component exists.
async function load(): Promise<ComponentType<Props>> {
  const path = "./SentryTestButton";
  return ((await import(/* @vite-ignore */ path)) as { default: ComponentType<Props> }).default;
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("SentryTestButton (review)", () => {
  it("shows a pending state, then announces that the test error was sent", async () => {
    const SentryTestButton = await load();
    const gate = deferred<State>();
    const action = vi.fn(async (_p: State, _fd: FormData) => gate.promise);
    const { container } = render(<SentryTestButton action={action} />);
    const live = container.querySelector('[aria-live="polite"]');
    expect(live).not.toBeNull();
    expect(live!.textContent).toBe("");

    const button = screen.getByRole("button", { name: /send a test error/i });
    expect(button.className).toMatch(/(^|\s)(min-h|h|size)-(1[1-9]|[2-9]\d)(\s|$)/);
    await userEvent.setup().click(button);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button")).toBeDisabled());

    gate.resolve("sent");
    await waitFor(() => expect(live!.textContent).toMatch(/sent/i));
    expect(live!.textContent).toMatch(/sentry/i);
    expect(screen.getByRole("button")).toBeEnabled();
  });

  it("says Sentry is not set up when the action returns off", async () => {
    const SentryTestButton = await load();
    const action = vi.fn(async (): Promise<State> => "off");
    const { container } = render(<SentryTestButton action={action} />);
    await userEvent.setup().click(screen.getByRole("button", { name: /send a test error/i }));
    const live = container.querySelector('[aria-live="polite"]')!;
    await waitFor(() => expect(live.textContent).toMatch(/not set up/i));
    expect(live.textContent).not.toMatch(/\bsent\b/i);
  });
});
