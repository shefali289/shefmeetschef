// Deletes a signed-in user's account, in an order that never leaves photos or outside recipes
// behind: prepare (user's client) -> remove photos (user's client, storage RLS) -> check the folder
// is empty -> delete the auth user (service role, verified id). Stops at the first failure.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CONFIRM_PHRASE } from "@/lib/account-confirm";
import { isOwnPhotoPath } from "./own-photo";

export { CONFIRM_PHRASE };

export type DeleteAccountDeps = {
  supabase: SupabaseClient;
  user: { id: string };
  deleteAuthUser: (id: string) => Promise<{ ok: true } | { ok: false; reason: string }>;
};

export type DeleteAccountResult =
  | { ok: true }
  | { ok: false; reason: "confirm" | "admin" | "failed"; error: string };

const BATCH = 100;
const BUCKET = "remix-photos";

/** Nothing was deleted yet (prepare had not run). */
const FAILED: DeleteAccountResult = {
  ok: false,
  reason: "failed",
  error: "Something went wrong and your account was not deleted. Please try again.",
};

/** Prepare ran, so outside reels and remixes may already be gone. */
const PARTLY_FAILED: DeleteAccountResult = {
  ok: false,
  reason: "failed",
  error:
    "Something went wrong and your account was not fully deleted. Some remixes or reels may already be removed. Please try again.",
};

export async function deleteAccount(input: { confirmation: unknown }, deps: DeleteAccountDeps): Promise<DeleteAccountResult> {
  if (input.confirmation !== CONFIRM_PHRASE) {
    return { ok: false, reason: "confirm", error: `Type "${CONFIRM_PHRASE}" to confirm.` };
  }
  const { supabase, user } = deps;

  let names: string[];
  try {
    const { data, error } = await supabase.rpc("prepare_account_deletion");
    if (error) {
      if (error.code === "SMA01") {
        return {
          ok: false,
          reason: "admin",
          error: "Admins can't delete their account here. Please get in touch through the contact page.",
        };
      }
      return FAILED;
    }
    names = (Array.isArray(data) ? (data as unknown[]) : []).filter((n) => isOwnPhotoPath(n, user.id));
  } catch {
    return FAILED;
  }

  try {
    const bucket = supabase.storage.from(BUCKET);
    for (let i = 0; i < names.length; i += BATCH) {
      const removed = await bucket.remove(names.slice(i, i + BATCH));
      if (removed.error) return PARTLY_FAILED;
    }

    const left = await bucket.list(user.id, { limit: 1 });
    if (left.error || (left.data ?? []).length > 0) return PARTLY_FAILED;

    const deleted = await deps.deleteAuthUser(user.id);
    return deleted.ok ? { ok: true } : PARTLY_FAILED;
  } catch {
    return PARTLY_FAILED;
  }
}
