import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { StrictMode } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GlobalError from "./global-error";

/*
 * Follow-up contract (website-follow-ups, item 1): src/app/global-error.tsx
 * - A client component ("use client" first) and the default export Next.js uses when the root
 *   layout itself fails: props { error: Error & { digest?: string }, reset: () => void }.
 * - It replaces the root layout, so it renders its own <html lang="en-NZ"> and <body>, and imports
 *   ./globals.css so the brand tokens apply.
 * - Friendly, accessible, in the brand: exactly one h1, a "Try again" <button> (44px: min-h-11)
 *   that calls reset(), and a link home (href "/") with a 44px target. It never shows
 *   error.message, error.digest or a stack.
 * - CHANGED IN FOLLOW-UPS REVIEW: it sets the page title "Something went wrong · ShefMeetsChef"
 *   (a <title> element; the root layout's metadata is not rendered here).
 * - Reports to Sentry only when NEXT_PUBLIC_SENTRY_DSN is set, through a dynamic
 *   import("@sentry/nextjs") (no static import, like src/instrumentation-client.ts), so the SDK is
 *   not in the bundle while Sentry is off. Sentry.captureException(error) is called once per error,
 *   including under React StrictMode (effects run twice in dev) and on re-render.
 */

const { captureException, sentryLoaded } = vi.hoisted(() => ({
  captureException: vi.fn(),
  // Set when the module factory runs, i.e. when anything actually imports @sentry/nextjs.
  sentryLoaded: { count: 0 },
}));
vi.mock("./globals.css", () => ({}));
vi.mock("@sentry/nextjs", () => {
  sentryLoaded.count++;
  return { captureException, init: vi.fn(), captureMessage: vi.fn() };
});

const DSN = "https://abc123@o1.ingest.sentry.io/1";
const SECRET_MESSAGE = "relation profiles_secret_x does not exist at db.internal:5432";

function boom(): Error & { digest?: string } {
  const e = new Error(SECRET_MESSAGE) as Error & { digest?: string };
  e.digest = "digest-4242";
  e.stack = `Error: ${SECRET_MESSAGE}\n    at loadRecipes (/var/task/src/lib/secret-path.ts:12:3)`;
  return e;
}

/** global-error renders <html> and <body>, so it is rendered into the document itself. */
function renderPage(error = boom(), reset = vi.fn(), strict = false) {
  const ui = <GlobalError error={error} reset={reset} />;
  const result = render(strict ? <StrictMode>{ui}</StrictMode> : ui, { container: document });
  return { ...result, error, reset };
}

/** Lets a pending dynamic import (and its .then) settle. */
const settle = () => new Promise((r) => setTimeout(r, 30));

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  captureException.mockClear();
  sentryLoaded.count = 0;
  // React logs nesting warnings for <html> in some environments; keep the output readable.
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  consoleError.mockRestore();
});

describe("global-error page", () => {
  it("renders a friendly full page with html lang, one h1, a 44px Try again button and a 44px link home", () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    renderPage();

    expect(document.documentElement.getAttribute("lang")).toBe("en-NZ");
    const headings = screen.getAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    expect((headings[0].textContent ?? "").trim().length).toBeGreaterThan(0);

    const button = screen.getByRole("button", { name: /try again/i });
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("type")).toBe("button");
    expect(button.className).toContain("min-h-11");

    const home = screen.getAllByRole("link").find((a) => a.getAttribute("href") === "/");
    expect(home).toBeDefined();
    expect((home!.textContent ?? "").trim().length).toBeGreaterThan(0);
    expect(home!.className).toContain("min-h-11");

    // Brand: copper primary action, cocoa text on the page.
    expect(button.className).toMatch(/\bbg-copper\b/);
    expect(document.documentElement.outerHTML).toMatch(/\btext-cocoa\b/);
  });

  it("renders without NEXT_PUBLIC_SENTRY_DSN and never imports Sentry", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    renderPage();
    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
    await settle();
    expect(sentryLoaded.count).toBe(0);
    expect(captureException).not.toHaveBeenCalled();

    // whitespace only counts as unset, like browserOptions()
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "   ");
    renderPage();
    await settle();
    expect(sentryLoaded.count).toBe(0);
    expect(captureException).not.toHaveBeenCalled();
  });

  it("with NEXT_PUBLIC_SENTRY_DSN it captures the error once", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    const { error, rerender } = renderPage();
    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
    await vi.waitFor(() => expect(captureException).toHaveBeenCalledTimes(1));
    expect(captureException.mock.calls[0][0]).toBe(error);

    // a re-render with the same error does not send it again
    rerender(<GlobalError error={error} reset={vi.fn()} />);
    await settle();
    expect(captureException).toHaveBeenCalledTimes(1);
  });

  it("captures once under StrictMode (effects run twice in development)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    const { error } = renderPage(boom(), vi.fn(), true);
    await vi.waitFor(() => expect(captureException).toHaveBeenCalled());
    await settle();
    expect(captureException).toHaveBeenCalledTimes(1);
    expect(captureException.mock.calls[0][0]).toBe(error);
  });

  it("calls reset when Try again is clicked, and works from the keyboard", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    const user = userEvent.setup({ document });
    const { reset } = renderPage();
    await user.click(screen.getByRole("button", { name: /try again/i }));
    expect(reset).toHaveBeenCalledTimes(1);

    screen.getByRole("button", { name: /try again/i }).focus();
    await user.keyboard("{Enter}");
    expect(reset).toHaveBeenCalledTimes(2);
  });

  it("never shows error.message, the digest or the stack", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    renderPage();
    await settle();
    // the page did render something
    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
    const html = document.documentElement.outerHTML;
    expect(html).not.toContain(SECRET_MESSAGE);
    expect(html).not.toContain("profiles_secret_x");
    expect(html).not.toContain("digest-4242");
    expect(html).not.toContain("secret-path.ts");
    expect(within(document.body).queryByText(/does not exist/i)).toBeNull();
  });

  it("is a client component that imports globals.css and loads @sentry/nextjs only dynamically", () => {
    const src = readFileSync(resolve(__dirname, "global-error.tsx"), "utf8");
    expect(src).toMatch(/^\s*(?:\/\/[^\n]*\n\s*)*["']use client["']/);
    expect(src).toMatch(/^\s*import\s+["']\.\/globals\.css["']/m);
    // (an erased `import type` is fine)
    expect(src).not.toMatch(/^\s*import\s+(?!type\b)[^(;]*["']@sentry\/nextjs["']/m);
    expect(src).not.toMatch(/^\s*export\s+[^;]*from\s+["']@sentry\/nextjs["']/m);
    expect(src).toMatch(/import\(\s*["']@sentry\/nextjs["']\s*\)/);
    // the browser DSN only; never a server secret
    expect(src).not.toMatch(/process\.env\.(?:SENTRY_DSN|SENTRY_AUTH_TOKEN|SUPABASE_SERVICE_ROLE_KEY|GEMINI_API_KEY)\b/);
  });
});

// CHANGED IN FOLLOW-UPS REVIEW
describe("global-error page title", () => {
  it('sets the title "Something went wrong · ShefMeetsChef"', () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    expect(document.title).not.toBe("Something went wrong · ShefMeetsChef");
    renderPage();
    expect(document.title).toBe("Something went wrong \u00b7 ShefMeetsChef");
    const titles = document.querySelectorAll("title");
    expect(titles).toHaveLength(1);
    expect(titles[0].textContent).toBe("Something went wrong \u00b7 ShefMeetsChef");
  });
});
