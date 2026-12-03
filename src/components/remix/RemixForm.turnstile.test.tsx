import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RemixFormState } from "@/lib/remix/types";

/*
 * Task 4 slice D contract (RemixForm): the form renders <TurnstileField action="remix" /> inside
 * it, and the FormData sent to the action carries the widget's token as cf-turnstile-response
 * (RemixForm builds its own FormData after the upload, so it must copy the field across).
 */

const { upload, fieldProps } = vi.hoisted(() => ({
  upload: vi.fn(async (path: string, _body: unknown, _opts?: unknown) => ({ data: { path }, error: null })),
  fieldProps: [] as { action: string }[],
}));
vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: vi.fn(() => ({ storage: { from: vi.fn(() => ({ upload })) } })),
}));
vi.mock("@/lib/remix/prepare-photo", async (orig) => ({
  ...(await orig<typeof import("@/lib/remix/prepare-photo")>()),
  preparePhoto: vi.fn(async (file: File) => file as Blob),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/recipes/masala-chai/remix",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/turnstile/TurnstileField", () => ({
  default: (props: { action: string }) => {
    fieldProps.push(props);
    return <input type="hidden" name="cf-turnstile-response" value="token-from-widget" data-testid="turnstile-field" readOnly />;
  },
}));

import RemixForm from "./RemixForm";

const USER = "b0000000-0000-4000-8000-000000000002";
const jpeg = () =>
  new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46])], "chai.jpg", { type: "image/jpeg" });

beforeEach(() => {
  fieldProps.length = 0;
  upload.mockClear();
});

describe("RemixForm with Turnstile", () => {
  it("the form includes the Turnstile field", async () => {
    const action = vi.fn(async (_p: RemixFormState, _fd: FormData): Promise<RemixFormState> => null);
    render(<RemixForm slug="masala-chai" userId={USER} remaining={3} limit={5} action={action} />);
    const field = screen.getByTestId("turnstile-field");
    const changes = screen.getByRole("textbox", { name: /what (you|I) changed/i });
    expect(field.closest("form")).not.toBeNull();
    expect(field.closest("form")).toBe(changes.closest("form"));
    expect(fieldProps.at(-1)).toEqual({ action: "remix" });

    const user = userEvent.setup({ applyAccept: false });
    await user.upload(screen.getByLabelText(/photo/i), jpeg());
    await user.clear(changes);
    await user.type(changes, "Oat milk, less sugar.");
    await user.click(screen.getByRole("button", { name: /post|share/i }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(action.mock.calls[0][1].get("cf-turnstile-response")).toBe("token-from-widget");
  });
});
