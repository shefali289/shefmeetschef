"use client";
import Link from "next/link";
import type { FormEvent } from "react";
import { clearOfflineCache } from "@/lib/pwa/register";

export interface AuthButtonProps {
  configured: boolean;
  user: { email: string | null } | null;
}

const control =
  "inline-flex min-h-11 items-center rounded-full px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-shef-orange";

/**
 * Empties the offline cache (waiting at most 1 second), then signs out whatever happened. This
 * client-side clear is what removes saved pages from CacheStorage; the Clear-Site-Data "cache"
 * header on the sign-out response only covers the browser's HTTP cache.
 */
async function signOut(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    await Promise.race([clearOfflineCache(), new Promise((resolve) => setTimeout(resolve, 1000))]);
  } catch {
    // Signing out matters more than clearing: carry on.
  }
  form.submit();
}

/** Sign in link or sign out button. Renders nothing until Supabase is set up. */
export default function AuthButton({ configured, user }: AuthButtonProps) {
  if (!configured) return null;
  if (!user) {
    return (
      <Link href="/sign-in" className={`${control} bg-shef-orange text-white hover:bg-shef-orange-dark`}>
        Sign in
      </Link>
    );
  }
  return (
    <form action="/auth/sign-out" method="post" onSubmit={signOut}>
      <button
        type="submit"
        className={`${control} border border-shef-navy/30 text-shef-navy hover:bg-shef-navy/5`}
        title={user.email ? `Signed in as ${user.email}` : undefined}
      >
        Sign out
      </button>
    </form>
  );
}
