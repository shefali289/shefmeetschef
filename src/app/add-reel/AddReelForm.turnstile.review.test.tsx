import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AddReelFormState } from "@/lib/outside/types";

/*
 * Task 4 review (blocking 2, same bug as RemixForm): with the real TurnstileField and a fake
 * window.turnstile, the widget's token reaches the action's FormData even though typing in the
 * controlled fields re-renders the form before it is sent.
 */

import AddReelForm from "./AddReelForm";

const win = window as unknown as { turnstile?: unknown };
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "0x4AAAAAAAsite-key");
  win.turnstile = {
    render: vi.fn((_el: HTMLElement, opts: { callback?: (t: string) => void }) => {
      opts.callback?.("token-for-reel");
      return "widget-reel";
    }),
    reset: vi.fn(),
    remove: vi.fn(),
  };
});
afterEach(() => {
  delete win.turnstile;
  vi.unstubAllEnvs();
});

describe("AddReelForm with the real Turnstile field (review)", () => {
  it("the widget's token reaches the action's FormData", async () => {
    const action = vi.fn(async (_p: AddReelFormState, _fd: FormData): Promise<AddReelFormState> => null);
    render(<AddReelForm remaining={3} limit={5} action={action} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/reel link|instagram link|link/i), "https://www.instagram.com/reel/ABC123/");
    await user.type(screen.getByLabelText(/caption/i), "Masala chai. 1 cup milk.");
    await user.click(screen.getByRole("button", { name: /make|add|turn/i }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(action.mock.calls[0][1].get("cf-turnstile-response")).toBe("token-for-reel");
  });
});
