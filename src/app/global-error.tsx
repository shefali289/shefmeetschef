"use client";

// The last-resort error page, used when the root layout itself fails. It replaces that layout,
// so it renders its own <html> and <body>. It never shows the error's message, digest or stack.
// Sentry is loaded with a dynamic import only when NEXT_PUBLIC_SENTRY_DSN is set.
import "./globals.css";
import { useEffect, type CSSProperties } from "react";
import { browserOptions } from "@/lib/monitoring/sentry-options";

export interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

/** Errors already sent, so StrictMode's double effects and re-renders report each one once. */
const reported = new WeakSet<Error>();

function report(error: Error): void {
  if (reported.has(error) || !browserOptions()) return;
  reported.add(error);
  void import("@sentry/nextjs")
    .then((Sentry) => Sentry.captureException(error))
    .catch(() => {});
}

/*
 * The next/font variables live on the root layout's <body>, which is not rendered here. Defining
 * them as local font names keeps the brand font tokens valid, falling back to their system stacks.
 */
const FONT_FALLBACKS = {
  "--font-nunito": '"Nunito"',
  "--font-great-vibes": '"Great Vibes"',
  "--font-caveat": '"Caveat"',
} as CSSProperties;

export default function GlobalError({ error, reset }: GlobalErrorProps) {
  useEffect(() => {
    report(error);
  }, [error]);

  return (
    <html lang="en-NZ" style={FONT_FALLBACKS}>
      <head>
        <title>Something went wrong · ShefMeetsChef</title>
      </head>
      <body className="flex min-h-dvh flex-col bg-cream font-sans text-cocoa antialiased">
        <main id="main" className="mx-auto flex max-w-xl flex-1 flex-col items-center justify-center px-4 py-12 text-center">
          <p className="font-hand text-2xl text-herb">oh no, the kitchen&rsquo;s in a muddle</p>
          <h1 className="mt-1 text-4xl font-extrabold text-cocoa">
            <span className="brush">Something went wrong</span>
          </h1>
          <p className="mt-4 text-lg text-cocoa">
            Sorry, this page could not load. Please try again, or head back to the home page.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-4">
            <button
              type="button"
              onClick={reset}
              className="press inline-flex min-h-11 items-center justify-center rounded-full bg-copper px-6 py-2 font-bold text-white shadow-soft hover:bg-copper-dark focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-cocoa"
            >
              Try again
            </button>
            {/* A full page load, since the app's router may be what failed. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a
              href="/"
              className="inline-flex min-h-11 items-center justify-center rounded-full px-4 py-2 font-bold text-cocoa underline underline-offset-4 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-cocoa"
            >
              Go to the home page
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
