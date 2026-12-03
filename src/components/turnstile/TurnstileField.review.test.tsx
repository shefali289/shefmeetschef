import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

/*
 * Task 4 review:
 * - Blocking 2: a token is single-use. Inside a form, once the widget's callback has given a
 *   token, the form's FormData read during the submit event holds it. After that event (once
 *   timers run) the hidden field is emptied and turnstile.reset(widgetId) is called exactly once,
 *   so a second try gets a fresh token.
 *   The token also survives a re-render of the parent form (a hidden input's value IS its
 *   default value, so React re-applying defaultValue="" would wipe it).
 * - Nit 3: turnstile.render options include "response-field": false (the component's own hidden
 *   field is the only cf-turnstile-response in the form) and size "flexible" (fits small phones).
 */

import TurnstileField from "./TurnstileField";

const SITE_KEY = "0x4AAAAAAAsite-key";
type Api = { render: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> };
const win = window as unknown as { turnstile?: Api };

function fakeTurnstile(): Api {
  const api: Api = {
    render: vi.fn((_el: HTMLElement, opts: { callback?: (t: string) => void }) => {
      opts.callback?.("token-1");
      return "widget-1";
    }),
    reset: vi.fn(),
    remove: vi.fn(),
  };
  win.turnstile = api;
  return api;
}

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", SITE_KEY));
afterEach(() => {
  cleanup();
  delete win.turnstile;
  vi.unstubAllEnvs();
});

describe("TurnstileField (review)", () => {
  it("the token is in the form data during submit, then the field is emptied and the widget reset once", async () => {
    const api = fakeTurnstile();
    const seen: (string | null)[] = [];
    const { container } = render(
      <form
        onSubmit={(e) => {
          e.preventDefault();
          seen.push(new FormData(e.currentTarget).get("cf-turnstile-response") as string | null);
        }}
      >
        <TurnstileField action="remix" />
        <button type="submit">Post</button>
      </form>,
    );
    const form = container.querySelector("form")!;
    await waitFor(() => expect(new FormData(form).get("cf-turnstile-response")).toBe("token-1"));

    fireEvent.submit(form);
    expect(seen).toEqual(["token-1"]);

    await waitFor(() => expect(api.reset).toHaveBeenCalledTimes(1));
    expect(api.reset).toHaveBeenCalledWith("widget-1");
    expect(new FormData(form).get("cf-turnstile-response")).toBe("");
    // only one field carries the token
    expect(form.querySelectorAll('[name="cf-turnstile-response"]')).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 30));
    expect(api.reset).toHaveBeenCalledTimes(1);
  });

  it("keeps the token when the parent form re-renders", async () => {
    fakeTurnstile();
    function Parent({ label }: { label: string }) {
      return (
        <form>
          <p>{label}</p>
          <TurnstileField action="remix" />
        </form>
      );
    }
    const { container, rerender } = render(<Parent label="one" />);
    const form = container.querySelector("form")!;
    await waitFor(() => expect(new FormData(form).get("cf-turnstile-response")).toBe("token-1"));
    rerender(<Parent label="two" />);
    rerender(<Parent label="three" />);
    expect(new FormData(form).get("cf-turnstile-response")).toBe("token-1");
  });

  it('renders the widget with "response-field": false and size "flexible"', async () => {
    const api = fakeTurnstile();
    render(
      <form>
        <TurnstileField action="add-reel" />
      </form>,
    );
    await waitFor(() => expect(api.render).toHaveBeenCalledTimes(1));
    const opts = api.render.mock.calls[0][1] as Record<string, unknown>;
    expect(opts).toMatchObject({ sitekey: SITE_KEY, action: "add-reel", "response-field": false, size: "flexible" });
  });
});
