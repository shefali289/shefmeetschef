// Account deletion's one service-role call: auth.admin.deleteUser. The id always comes from the
// verified session (see src/lib/account/delete-account.ts), never from a form.
import "server-only";
import { createServiceClient, serviceRoleConfigured } from "./service-client";
import { UUID_RE } from "@/lib/uuid";

/** A hung Auth call must not hold the delete action open. */
const AUTH_TIMEOUT_MS = 5000;

/** True when the server can delete auth users (the URL and the service key are set). */
export function accountDeletionConfigured(): boolean {
  return serviceRoleConfigured();
}

/** Hard-deletes the auth user; the database cascade removes the rest. Never throws. */
export async function deleteAuthUser(
  userId: string,
): Promise<{ ok: true } | { ok: false; reason: "not-configured" | "invalid" | "failed" }> {
  if (!accountDeletionConfigured()) return { ok: false, reason: "not-configured" };
  if (!UUID_RE.test(userId)) return { ok: false, reason: "invalid" };
  try {
    const service = createServiceClient({ timeoutMs: AUTH_TIMEOUT_MS });
    if (!service) return { ok: false, reason: "not-configured" };
    const { error } = await service.auth.admin.deleteUser(userId);
    return error ? { ok: false, reason: "failed" } : { ok: true };
  } catch {
    return { ok: false, reason: "failed" };
  }
}
