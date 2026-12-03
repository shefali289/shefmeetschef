import type { Metadata } from "next";
import Link from "next/link";
import ClearOfflineCache from "@/components/pwa/ClearOfflineCache";

export const metadata: Metadata = { title: "Account deleted", robots: { index: false } };

export default function GoodbyePage() {
  return (
    <main id="main" className="mx-auto max-w-xl px-4 pt-12 pb-16 text-cocoa">
      {/* Nothing from the deleted account stays offline on this device. */}
      <ClearOfflineCache />
      <p className="font-hand text-2xl text-herb">thank you for cooking with me</p>
      <h1 className="mt-1 text-4xl font-extrabold">
        <span className="brush">Goodbye for now</span>
      </h1>
      <p className="mt-4 text-lg">
        Your account, your remixes and your photos have been deleted. You can still browse every recipe
        whenever you like.
      </p>
      <Link
        href="/"
        className="press mt-6 inline-flex min-h-11 items-center justify-center rounded-full bg-copper px-5 py-2 font-bold text-white shadow-soft hover:bg-copper-dark focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-cocoa"
      >
        Back to the recipes
      </Link>
    </main>
  );
}
