// Client-safe Turnstile names (no secrets, no server imports).

/** The Turnstile action for each protected form. Siteverify checks the token was made for it. */
export type TurnstileAction = "sign-in" | "remix" | "add-reel";

/** The form field the widget fills with its token. */
export const TURNSTILE_FIELD = "cf-turnstile-response";

/** Shown when the server refuses a form because the Turnstile check failed. */
export const BOT_CHECK_FAILED = "We couldn't check you're not a bot. Please try again.";
