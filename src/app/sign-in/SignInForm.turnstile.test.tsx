import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/*
 * Task 4 slice D contract (src/app/sign-in/SignInForm.tsx, "use client"):
 * - The email form posts to the sendMagicLink server action (useActionState) with fields email,
 *   next (the safeNext value from the page) and the Turnstile token, from
 *   <TurnstileField action="sign-in" /> inside the form. The browser never calls signInWithOtp.
 * - "Check your inbox" is announced after { status: "sent" }; error messages are announced.
 * - Continue with Google is unchanged: signInWithOAuth from the browser with redirectTo
 *   <origin>/auth/callback?next=<next>.
 */

const { sendMagicLink, signInWithOtp, signInWithOAuth, fieldProps } = vi.hoisted(() => ({
  sendMagicLink: vi.fn(async (_prev: unknown, _fd: FormData) => ({ status: "sent" as const })),
  signInWithOtp: vi.fn(async () => ({ data: {}, error: null })),
  signInWithOAuth: vi.fn(async () => ({ data: {}, error: null })),
  fieldProps: [] as { action: string }[],
}));
vi.mock("./actions", () => ({ sendMagicLink }));
vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: vi.fn(() => ({ auth: { signInWithOtp, signInWithOAuth } })),
}));
vi.mock("@/components/turnstile/TurnstileField", () => ({
  default: (props: { action: string }) => {
    fieldProps.push(props);
    return <input type="hidden" name="cf-turnstile-response" value="token-from-widget" data-testid="turnstile-field" readOnly />;
  },
}));

import SignInForm from "./SignInForm";

describe("SignInForm with Turnstile", () => {
  it("the email form uses the server action and includes the Turnstile field", async () => {
    const user = userEvent.setup();
    render(<SignInForm next="/cookbook" />);
    const field = screen.getByTestId("turnstile-field");
    const emailBox = screen.getByLabelText(/sign-in link by email/i);
    expect(field.closest("form")).toBe(emailBox.closest("form"));
    expect(fieldProps.at(-1)).toEqual({ action: "sign-in" });

    await user.type(emailBox, "cook@example.com");
    await user.click(screen.getByRole("button", { name: /email me a link/i }));
    await waitFor(() => expect(sendMagicLink).toHaveBeenCalledTimes(1));
    const fd = sendMagicLink.mock.calls[0][1];
    expect(fd.get("email")).toBe("cook@example.com");
    expect(fd.get("next")).toBe("/cookbook");
    expect(fd.get("cf-turnstile-response")).toBe("token-from-widget");
    expect(signInWithOtp).not.toHaveBeenCalled();
    expect(await screen.findByText(/check your inbox/i)).toBeInTheDocument();
  });

  it("announces the server's error message", async () => {
    sendMagicLink.mockResolvedValueOnce({ status: "error", message: "We couldn't check you're not a bot. Please try again." } as never);
    const user = userEvent.setup();
    render(<SignInForm next="/" />);
    await user.type(screen.getByLabelText(/sign-in link by email/i), "cook@example.com");
    await user.click(screen.getByRole("button", { name: /email me a link/i }));
    await waitFor(() => expect(screen.getByText(/please try again/i)).toBeInTheDocument());
    expect(screen.getByText(/please try again/i).closest("[aria-live], [role=alert], [role=status]")).not.toBeNull();
  });

  it("Continue with Google is unchanged", async () => {
    sendMagicLink.mockClear();
    const user = userEvent.setup();
    render(<SignInForm next="/cookbook" />);
    await user.click(screen.getByRole("button", { name: /continue with google/i }));
    await waitFor(() => expect(signInWithOAuth).toHaveBeenCalledTimes(1));
    expect(signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback?next=%2Fcookbook` },
    });
    expect(sendMagicLink).not.toHaveBeenCalled();
  });
});
