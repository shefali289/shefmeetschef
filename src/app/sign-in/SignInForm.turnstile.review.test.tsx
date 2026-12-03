import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/*
 * Task 4 review (blocking 2, same bug as RemixForm): with the real TurnstileField and a fake
 * window.turnstile, the widget's token reaches sendMagicLink's FormData after typing the email.
 */

const { sendMagicLink } = vi.hoisted(() => ({
  sendMagicLink: vi.fn(async (_prev: unknown, _fd: FormData) => ({ status: "sent" as const })),
}));
vi.mock("./actions", () => ({ sendMagicLink }));
vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: vi.fn(() => ({ auth: { signInWithOtp: vi.fn(), signInWithOAuth: vi.fn() } })),
}));

import SignInForm from "./SignInForm";

const win = window as unknown as { turnstile?: unknown };
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "0x4AAAAAAAsite-key");
  win.turnstile = {
    render: vi.fn((_el: HTMLElement, opts: { callback?: (t: string) => void }) => {
      opts.callback?.("token-for-sign-in");
      return "widget-sign-in";
    }),
    reset: vi.fn(),
    remove: vi.fn(),
  };
});
afterEach(() => {
  delete win.turnstile;
  vi.unstubAllEnvs();
});

describe("SignInForm with the real Turnstile field (review)", () => {
  it("the widget's token reaches sendMagicLink's FormData", async () => {
    render(<SignInForm next="/cookbook" />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/sign-in link by email/i), "cook@example.com");
    await user.click(screen.getByRole("button", { name: /email me a link/i }));
    await waitFor(() => expect(sendMagicLink).toHaveBeenCalledTimes(1));
    expect(sendMagicLink.mock.calls[0][1].get("cf-turnstile-response")).toBe("token-for-sign-in");
  });
});
