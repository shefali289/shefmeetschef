// The only module that reads or writes public.instagram_token. RLS keeps everyone else out, so
// it goes through the service-role factory, and the client never leaves this module.
import "server-only";
import { isSystemUserToken } from "@/lib/import/instagram";
import { createServiceClient } from "@/lib/supabase/service-client";
import { envTokenSha256 } from "./token-hash";

export interface StoredInstagramToken {
  access_token: string;
  expires_at: string;
  refreshed_at: string;
  env_token_sha256: string | null;
}

export interface InstagramTokenWrite {
  access_token: string;
  expires_at: string;
  env_token_sha256: string | null;
}

const TABLE = "instagram_token";

/**
 * The stored row, or null when there is none or the service role is not set up. Throws when the
 * read fails, so callers can tell "no row" from "could not read".
 */
export async function readInstagramToken(): Promise<StoredInstagramToken | null> {
  const service = createServiceClient();
  if (!service) return null;
  const { data, error } = await service
    .from(TABLE)
    .select("access_token, expires_at, refreshed_at, env_token_sha256")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw new Error("Instagram token could not be read");
  return (data as StoredInstagramToken | null) ?? null;
}

/** Upserts the single row (id 1) and sets refreshed_at to now. Throws when the write fails. */
export async function saveInstagramToken(token: InstagramTokenWrite): Promise<void> {
  const service = createServiceClient();
  if (!service) throw new Error("Instagram token not saved: the service role is not configured");
  const { error } = await service.from(TABLE).upsert(
    {
      id: 1,
      access_token: token.access_token,
      expires_at: token.expires_at,
      env_token_sha256: token.env_token_sha256,
      refreshed_at: new Date().toISOString(),
    },
    { onConflict: "id" },
  );
  if (error) throw new Error("Instagram token not saved: the write failed");
}

/**
 * The stored (refreshed) token, unless INSTAGRAM_ACCESS_TOKEN is set and is not the one the stored
 * token came from: then the env token. Else the env token, else null. A system-user token (EAA...)
 * never expires, so it is used as is. Never throws.
 */
export async function getInstagramAccessToken(): Promise<string | null> {
  const envToken = process.env.INSTAGRAM_ACCESS_TOKEN?.trim() || null;
  if (envToken && isSystemUserToken(envToken)) return envToken;
  const stored = await readInstagramToken().catch(() => null);
  if (!stored?.access_token) return envToken;
  if (envToken && stored.env_token_sha256 !== envTokenSha256(envToken)) return envToken;
  return stored.access_token;
}
