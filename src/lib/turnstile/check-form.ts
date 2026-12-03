// The bot check for a server action: the form's Turnstile token, checked with the visitor's IP.
import "server-only";
import { headers } from "next/headers";
import { TURNSTILE_FIELD, type TurnstileAction } from "./actions";
import { clientIp } from "./client-ip";
import { verifyTurnstile } from "./verify";

/** True when the form's Turnstile token passes for `action`, or when Turnstile is off. */
export async function passesBotCheck(formData: FormData, action: TurnstileAction): Promise<boolean> {
  return verifyTurnstile(formData.get(TURNSTILE_FIELD), { action, remoteIp: clientIp(await headers()) });
}
