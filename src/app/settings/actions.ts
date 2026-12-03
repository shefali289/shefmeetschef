"use server";
import { redirect } from "next/navigation";
import { deleteAccount } from "@/lib/account/delete-account";
import { NotSignedInError } from "@/lib/auth/require-admin";
import { requireUserClient } from "@/lib/auth/session";
import { accountDeletionConfigured, deleteAuthUser } from "@/lib/supabase/service-account";

export type DeleteAccountState = { error?: string; contact?: boolean };

const SIGN_IN = "/sign-in?next=%2Fsettings";
const NOT_SET_UP = "Account deletion is not set up yet. Please get in touch and I'll delete it for you.";

/** Deletes the signed-in user's account (see deleteAccount), then signs out and goes to /goodbye. */
export async function deleteAccountAction(_prev: DeleteAccountState, formData: FormData): Promise<DeleteAccountState> {
  // Checked first, so nothing is prepared or deleted when the last step could never run.
  if (!accountDeletionConfigured()) return { error: NOT_SET_UP, contact: true };

  let session: Awaited<ReturnType<typeof requireUserClient>>;
  try {
    session = await requireUserClient();
  } catch (e) {
    if (e instanceof NotSignedInError) redirect(SIGN_IN);
    throw e;
  }
  const { supabase, user } = session;

  const result = await deleteAccount(
    { confirmation: formData.get("confirmation") },
    { supabase, user: { id: user.id }, deleteAuthUser },
  );
  if (!result.ok) return result.reason === "admin" ? { error: result.error, contact: true } : { error: result.error };

  try {
    // The auth user is already gone, so only this session's cookies need clearing.
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Still send them to /goodbye: the account is deleted whatever happens here.
  }
  redirect("/goodbye");
}
