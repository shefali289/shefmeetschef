import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "You're offline", robots: { index: false, follow: false } };

/** Shown by the service worker when there is no signal and the page was never opened. Static. */
export default function OfflinePage() {
  return (
    <main id="main" className="mx-auto max-w-2xl px-4 py-12">
      <p className="font-hand text-2xl text-herb">no signal in the kitchen</p>
      <h1 className="mt-1 text-4xl font-extrabold text-cocoa">
        <span className="brush">You&rsquo;re offline</span>
      </h1>
      <p className="mt-4 text-lg text-cocoa">
        This page needs a connection. Recipes you opened or saved on this device still work, so try one of
        those, or come back when you&rsquo;re online again.
      </p>
      <Link
        href="/recipes"
        className="press mt-6 inline-flex min-h-11 items-center justify-center rounded-full bg-copper px-6 py-2 font-bold text-white shadow-soft hover:bg-copper-dark focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-cocoa"
      >
        Browse recipes when you&rsquo;re back online
      </Link>
    </main>
  );
}
