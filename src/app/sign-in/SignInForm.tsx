"use client";

import { useActionState, useState } from "react";
import TurnstileField from "@/components/turnstile/TurnstileField";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { sendMagicLink } from "./actions";

const button =
  "inline-flex min-h-11 w-full items-center justify-center rounded-full px-6 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-shef-orange disabled:opacity-60";

function callbackUrl(next: string): string {
  const url = new URL("/auth/callback", window.location.origin);
  url.searchParams.set("next", next);
  return url.href;
}

/**
 * Google sign-in (from the browser) and the email magic link (sent by the sendMagicLink server
 * action, after the Turnstile check). `next` is already checked by safeNext on the server.
 */
export default function SignInForm({ next }: { next: string }) {
  const [email, setEmail] = useState("");
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [linkState, sendLink, sending] = useActionState(sendMagicLink, null);

  async function google() {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: callbackUrl(next) },
    });
    setGoogleError(error ? "Could not start Google sign-in. Please try again." : null);
  }

  const linkMessage =
    linkState?.status === "sent"
      ? "Check your inbox for the sign-in link."
      : linkState && "message" in linkState
        ? linkState.message
        : null;

  return (
    <div className="mt-6 space-y-6">
      <button type="button" onClick={google} className={`${button} bg-shef-orange text-white hover:bg-shef-orange-dark`}>
        Continue with Google
      </button>

      <form action={sendLink} onSubmit={() => setGoogleError(null)} className="space-y-3">
        <input type="hidden" name="next" value={next} />
        <label htmlFor="sign-in-email" className="block font-semibold">
          Or get a sign-in link by email
        </label>
        <input
          id="sign-in-email"
          type="email"
          name="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="block min-h-11 w-full rounded-lg border border-shef-navy/30 bg-white px-3 focus-visible:outline-2 focus-visible:outline-shef-orange"
        />
        <TurnstileField action="sign-in" />
        <button
          type="submit"
          disabled={sending}
          className={`${button} border-2 border-shef-orange text-shef-orange hover:bg-shef-orange/10`}
        >
          {sending ? "Sending…" : "Email me a link"}
        </button>
      </form>

      <p aria-live="polite" className="min-h-6">
        {googleError ?? linkMessage}
      </p>
    </div>
  );
}
