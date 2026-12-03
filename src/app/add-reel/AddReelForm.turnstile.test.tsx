import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AddReelFormState } from "@/lib/outside/types";

/*
 * Task 4 slice D contract (AddReelForm): the form renders <TurnstileField action="add-reel" />
 * inside it, so the action's FormData carries cf-turnstile-response.
 */

const { fieldProps } = vi.hoisted(() => ({ fieldProps: [] as { action: string }[] }));
vi.mock("@/components/turnstile/TurnstileField", () => ({
  default: (props: { action: string }) => {
    fieldProps.push(props);
    return <input type="hidden" name="cf-turnstile-response" value="token-from-widget" data-testid="turnstile-field" readOnly />;
  },
}));

import AddReelForm from "./AddReelForm";

describe("AddReelForm with Turnstile", () => {
  it("the form includes the Turnstile field", async () => {
    const action = vi.fn(async (_p: AddReelFormState, _fd: FormData): Promise<AddReelFormState> => null);
    render(<AddReelForm remaining={3} limit={5} action={action} />);
    const field = screen.getByTestId("turnstile-field");
    const caption = screen.getByLabelText(/caption/i);
    expect(field.closest("form")).not.toBeNull();
    expect(field.closest("form")).toBe(caption.closest("form"));
    expect(fieldProps.at(-1)).toEqual({ action: "add-reel" });

    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/reel link|instagram link|link/i), "https://www.instagram.com/reel/ABC123/");
    await user.type(caption, "Masala chai. 1 cup milk.");
    await user.click(screen.getByRole("button", { name: /make|add|turn/i }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(action.mock.calls[0][1].get("cf-turnstile-response")).toBe("token-from-widget");
  });
});
