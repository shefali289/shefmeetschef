// Refreshes the long-lived Instagram token through graph.instagram.com/refresh_access_token.
// No thrown error ever holds the old or the new token.
import "server-only";
import { InstagramError, InstagramTokenError } from "./instagram";

/** Refresh when the token expires within this many days. */
export const REFRESH_WITHIN_DAYS = 10;

export interface InstagramTokenTimes {
  expires_at: string;
  refreshed_at: string;
}

export interface RefreshedInstagramToken {
  access_token: string;
  /** ISO timestamp. */
  expires_at: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_TOKEN_LENGTH = 1000;
const REFRESH_URL = "https://graph.instagram.com/refresh_access_token";

/** True within REFRESH_WITHIN_DAYS of expiry, and only when the last refresh was over 24 hours ago. */
export function needsRefresh(token: InstagramTokenTimes, now: Date = new Date()): boolean {
  const expires = Date.parse(token.expires_at);
  const refreshed = Date.parse(token.refreshed_at);
  if (Number.isNaN(expires) || Number.isNaN(refreshed)) return false;
  const t = now.getTime();
  return expires - t < REFRESH_WITHIN_DAYS * DAY_MS && t - refreshed > DAY_MS;
}

interface RefreshBody {
  access_token?: unknown;
  expires_in?: unknown;
  error?: { code?: unknown };
}

/** Calls https://graph.instagram.com/refresh_access_token. Code 190 throws InstagramTokenError. */
export async function refreshInstagramToken(opts: {
  accessToken: string;
  fetch: typeof fetch;
  now?: Date;
}): Promise<RefreshedInstagramToken> {
  const url = new URL(REFRESH_URL);
  url.searchParams.set("grant_type", "ig_refresh_token");
  url.searchParams.set("access_token", opts.accessToken);

  let res: Response;
  try {
    res = await opts.fetch(url.href, { method: "GET" });
  } catch {
    // the network error can carry the url (and so the token): never keep it
    throw new InstagramError("Instagram token refresh request failed");
  }
  const body = (await res.json().catch(() => ({}))) as RefreshBody;
  if (!res.ok || body.error) {
    if (body.error?.code === 190) {
      throw new InstagramTokenError("Instagram access token has expired or is invalid", res.status);
    }
    throw new InstagramError(`Instagram token refresh failed with status ${res.status}`, res.status);
  }

  const { access_token, expires_in } = body;
  if (
    typeof access_token !== "string" ||
    access_token.length < 1 ||
    access_token.length > MAX_TOKEN_LENGTH ||
    typeof expires_in !== "number" ||
    !Number.isFinite(expires_in) ||
    expires_in <= 0
  ) {
    throw new InstagramError("Instagram token refresh returned no usable token or expiry", res.status);
  }
  const now = opts.now ?? new Date();
  return { access_token, expires_at: new Date(now.getTime() + expires_in * 1000).toISOString() };
}
