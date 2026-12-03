"use server";
// The email sign-in link, sent from the server so the Turnstile check can run first.
// (Continue with Google still starts in the browser.)
import { safeNext } from "@/lib/auth/safe-redirect";
import { siteUrl } from "@/lib/site";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { BOT_CHECK_FAILED } from "@/lib/turnstile/actions";
import { passesBotCheck } from "@/lib/turnstile/check-form";

export type MagicLinkState =
  | { status: "idle" }
  | { status: "sent" }
  | { status: "invalid"; message: string }
  | { status: "error"; message: string }
  | { status: "not-configured"; message: string }
  | null;

const MAX_EMAIL_LENGTH = 254;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** useActionState action for the email sign-in link. Fields: email, next, cf-turnstile-response. */
export async function sendMagicLink(_prev: MagicLinkState, formData: FormData): Promise<MagicLinkState> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { status: "not-configured", message: "Sorry, sign-in is not set up yet." };
  }

  const raw = formData.get("email");
  const email = typeof raw === "string" ? raw.trim() : "";
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_RE.test(email)) {
    return { status: "invalid", message: "Please enter a valid email address." };
  }

  if (!(await passesBotCheck(formData, "sign-in"))) return { status: "error", message: BOT_CHECK_FAILED };

  const next = formData.get("next");
  const callback = new URL(`${siteUrl()}/auth/callback`);
  callback.searchParams.set("next", safeNext(typeof next === "string" ? next : null));

  const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: callback.href } });
  // Supabase's own text can include the address; never pass it on.
  if (error) return { status: "error", message: "Could not send the link. Check the address and try again." };
  return { status: "sent" };
}
