import Link from "next/link";
import AuthButton from "@/components/AuthButton";
import { getCurrentUser } from "@/lib/auth/session";

const accountLink =
  "press inline-flex min-h-11 shrink-0 items-center rounded-full px-3 font-bold sm:px-4 text-cocoa hover:bg-blush-light focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-copper";

/** Server component for the site header: Cookbook and Settings (signed in) and Sign in / Sign out, hidden until Supabase is set up. */
export default async function HeaderAuth() {
  const { configured, user } = await getCurrentUser();
  return (
    <>
      {configured && user && (
        <>
          <Link href="/cookbook" className={accountLink}>
            Cookbook
          </Link>
          {/* A 44x44 gear below sm, where the header has no room for another word. */}
          <Link href="/settings" className={`${accountLink} min-w-11 justify-center gap-2`}>
            <GearIcon />
            <span className="sr-only sm:not-sr-only">Settings</span>
          </Link>
        </>
      )}
      <AuthButton configured={configured} user={user ? { email: user.email ?? null } : null} />
    </>
  );
}

function GearIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-5 w-5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}
