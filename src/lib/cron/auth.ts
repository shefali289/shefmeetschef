// The bearer check for the cron routes. The presented token and CRON_SECRET are hashed with
// SHA-256 and the two 32-byte digests are compared with timingSafeEqual, so the comparison takes
// the same time whatever the token's length or content.
import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { serviceRoleConfigured } from "@/lib/supabase/service-client";

const MIN_SECRET_LENGTH = 32;
/** Exactly "Bearer <token>": one space and one token with no whitespace or comma in it. */
const BEARER_RE = /^Bearer ([^\s,]+)$/;

function cronSecret(): string | null {
  const value = process.env.CRON_SECRET ?? "";
  return value.length >= MIN_SECRET_LENGTH ? value : null;
}

const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();

/** True when CRON_SECRET is set and at least 32 characters long (otherwise the cron routes are off). */
export function cronSecretConfigured(): boolean {
  return cronSecret() !== null;
}

/** True only for exactly `Bearer <CRON_SECRET>` when the secret is configured. */
export function isCronAuthorized(authorization: string | null): boolean {
  const expected = cronSecret();
  if (expected === null || authorization === null) return false;
  const match = BEARER_RE.exec(authorization);
  if (!match) return false;
  return timingSafeEqual(digest(match[1]), digest(expected));
}

/** True when the service role is configured (the jobs need it). Never exposes the key or a client. */
export function cronServiceConfigured(): boolean {
  return serviceRoleConfigured();
}
