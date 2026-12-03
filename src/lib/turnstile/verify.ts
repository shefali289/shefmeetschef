// Cloudflare Turnstile, checked on the server. On only when both keys are set; once on, anything
// but a clean pass (wrong action, wrong hostname, network error, timeout) refuses: it fails closed.
import "server-only";
import { siteUrl } from "@/lib/site";
import type { TurnstileAction } from "./actions";

export type { TurnstileAction };

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 5000;
const MAX_TOKEN_LENGTH = 2048;

/** True only when both NEXT_PUBLIC_TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are set. */
export function turnstileEnabled(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() && process.env.TURNSTILE_SECRET_KEY?.trim());
}

/**
 * Checks a Turnstile token on the server. True when the check passed, or when Turnstile is off.
 * Fails closed once it is on.
 */
export async function verifyTurnstile(
  token: unknown,
  opts: { action: TurnstileAction; remoteIp?: string | null },
): Promise<boolean> {
  if (!turnstileEnabled()) return true;
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LENGTH) return false;

  const body = new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY!.trim(), response: token });
  if (opts.remoteIp) body.set("remoteip", opts.remoteIp);

  try {
    const res = await fetch(SITEVERIFY, { method: "POST", body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status !== 200) return false;
    const result = (await res.json()) as { success?: unknown; action?: unknown; hostname?: unknown };
    // The hostname must be the site's own (from NEXT_PUBLIC_SITE_URL), so a token solved on another
    // site cannot be replayed here. Deploy previews need their own site URL or a test key (README).
    return result.success === true && result.action === opts.action && result.hostname === new URL(siteUrl()).hostname;
  } catch {
    return false;
  }
}
