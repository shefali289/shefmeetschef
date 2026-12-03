// The service-role client factory, and the only place SUPABASE_SERVICE_ROLE_KEY is read.
// The client bypasses RLS, so only a short allow-list of server modules may import this (see
// src/lib/env.task4.test.ts), and each of them exports narrow functions, never the client.
import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** True when both the project URL and the service key are set. */
export function serviceRoleConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/**
 * A service-role client with no session persistence, or null when the URL or key is missing.
 * `timeoutMs` aborts each request after that many milliseconds.
 */
export function createServiceClient(opts: { timeoutMs?: number } = {}): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const { timeoutMs } = opts;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(timeoutMs
      ? { global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(timeoutMs) }) } }
      : {}),
  });
}
