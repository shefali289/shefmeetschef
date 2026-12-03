import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RemixFormState } from "@/lib/remix/types";

/*
 * Task 4 review (blocking 2): with the real TurnstileField and a fake window.turnstile, the token
 * the widget gave reaches postRemix's FormData, even though RemixForm uploads the photo (async)
 * before calling the action and the widget is reset right after the submit event.
 */

const { upload } = vi.hoisted(() => ({
  upload: vi.fn(async (path: string, _body: unknown, _opts?: unknown) => {
    await new Promise((r) => setTimeout(r, 20));
    return { data: { path }, error: null };
  }),
}));
vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: vi.fn(() => ({ storage: { from: vi.fn(() => ({ upload })) } })),
}));
vi.mock("@/lib/remix/prepare-photo", async (orig) => ({
  ...(await orig<typeof import("@/lib/remix/prepare-photo")>()),
  preparePhoto: vi.fn(async (file: File) => {
    await new Promise((r) => setTimeout(r, 20));
    return file as Blob;
  }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/recipes/masala-chai/remix",
  useSearchParams: () => new URLSearchParams(),
}));

import RemixForm from "./RemixForm";

const USER = "b0000000-0000-4000-8000-000000000002";
const win = window as unknown as { turnstile?: unknown };
const jpeg = () =>
  new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46])], "chai.jpg", { type: "image/jpeg" });

let reset: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "0x4AAAAAAAsite-key");
  reset = vi.fn();
  win.turnstile = {
    render: vi.fn((_el: HTMLElement, opts: { callback?: (t: string) => void }) => {
      opts.callback?.("token-for-remix");
      return "widget-remix";
    }),
    reset,
    remove: vi.fn(),
  };
});
afterEach(() => {
  delete win.turnstile;
  vi.unstubAllEnvs();
});

describe("RemixForm with the real Turnstile field (review)", () => {
  it("the widget's token reaches the action's FormData after the upload", async () => {
    const action = vi.fn(async (_p: RemixFormState, _fd: FormData): Promise<RemixFormState> => null);
    render(<RemixForm slug="masala-chai" userId={USER} remaining={3} limit={5} action={action} />);
    const user = userEvent.setup({ applyAccept: false });
    await user.upload(screen.getByLabelText(/photo/i), jpeg());
    const changes = screen.getByRole("textbox", { name: /what (you|I) changed/i });
    await user.clear(changes);
    await user.type(changes, "Oat milk, less sugar.");
    await user.click(screen.getByRole("button", { name: /post|share/i }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(action.mock.calls[0][1].get("cf-turnstile-response")).toBe("token-for-remix");
    // and the widget was reset for the next try
    await waitFor(() => expect(reset).toHaveBeenCalledWith("widget-remix"));
  });
});
