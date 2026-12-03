import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";

/*
 * Task 4 slice D contract (src/components/turnstile/TurnstileField.tsx, "use client"):
 *   <TurnstileField action="sign-in" | "remix" | "add-reel" />, placed inside a form.
 * - Without NEXT_PUBLIC_TURNSTILE_SITE_KEY it renders nothing and loads nothing.
 * - With it, it renders a widget container carrying data-action="<action>" and a hidden input
 *   named cf-turnstile-response (the server action reads the token from it).
 * - It loads https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit once per page,
 *   however many fields there are, and renders the widget with
 *   window.turnstile.render(container, { sitekey, action, callback, ... }); the callback puts the
 *   token in the hidden input.
 */

import TurnstileField from "./TurnstileField";

const SITE_KEY = "0x4AAAAAAAsite-key";
const scripts = () =>
  Array.from(document.querySelectorAll<HTMLScriptElement>("script")).filter((s) =>
    (s.getAttribute("src") ?? "").startsWith("https://challenges.cloudflare.com/turnstile/"),
  );
const settle = () => new Promise((r) => setTimeout(r, 30));

type TurnstileApi = { render: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn> };
const win = window as unknown as { turnstile?: TurnstileApi };

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", ""));
afterEach(() => {
  cleanup();
  for (const s of scripts()) s.remove();
  delete win.turnstile;
  vi.unstubAllEnvs();
});

describe("TurnstileField", () => {
  it("renders nothing without the site key", async () => {
    const { container } = render(
      <form>
        <TurnstileField action="remix" />
      </form>,
    );
    await settle();
    expect(container.querySelector("form")!.innerHTML).toBe("");
    expect(scripts()).toEqual([]);
  });

  // First test with the key set, so a module-level or next/script load cache cannot hide the script.
  it("loads the Cloudflare script once with render=explicit", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", SITE_KEY);
    render(
      <>
        <form>
          <TurnstileField action="remix" />
        </form>
        <form>
          <TurnstileField action="add-reel" />
        </form>
      </>,
    );
    await waitFor(() => expect(scripts().length).toBeGreaterThan(0));
    await settle();
    expect(scripts()).toHaveLength(1);
    const src = new URL(scripts()[0].getAttribute("src")!);
    expect(`${src.origin}${src.pathname}`).toBe("https://challenges.cloudflare.com/turnstile/v0/api.js");
    expect(src.searchParams.get("render")).toBe("explicit");
  });

  it("renders the widget container with the action and a hidden cf-turnstile-response field", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", SITE_KEY);
    const { container } = render(
      <form>
        <TurnstileField action="add-reel" />
      </form>,
    );
    const form = container.querySelector("form")!;
    expect(form.querySelector('[data-action="add-reel"]')).not.toBeNull();
    const hidden = form.querySelector<HTMLInputElement>('input[name="cf-turnstile-response"]');
    expect(hidden).not.toBeNull();
    expect(hidden!.type).toBe("hidden");
    // the hidden field is part of the form data the server action receives
    expect(new FormData(form).has("cf-turnstile-response")).toBe(true);
  });

  it("fills the hidden field when the widget passes a token", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", SITE_KEY);
    win.turnstile = {
      render: vi.fn((_el: HTMLElement, opts: { callback?: (t: string) => void }) => {
        opts.callback?.("token-from-cloudflare");
        return "widget-1";
      }),
      remove: vi.fn(),
      reset: vi.fn(),
    };
    const { container } = render(
      <form>
        <TurnstileField action="sign-in" />
      </form>,
    );
    await waitFor(() => expect(win.turnstile!.render).toHaveBeenCalled());
    const [, opts] = win.turnstile!.render.mock.calls[0] as [HTMLElement, Record<string, unknown>];
    expect(opts).toMatchObject({ sitekey: SITE_KEY, action: "sign-in" });
    await waitFor(() =>
      expect(new FormData(container.querySelector("form")!).get("cf-turnstile-response")).toBe("token-from-cloudflare"),
    );
  });
});
