// The AI verdict's one service-role call: apply_ai_verdict. The client comes from the
// service-role factory and bypasses RLS, so it never leaves this module.
import "server-only";
import { createServiceClient } from "./service-client";
import type { ModerationVerdict, RemixStatus } from "@/lib/remix/types";
import { UUID_RE } from "@/lib/uuid";

const VERDICTS = new Set(["approve", "review", "reject"]);
const STATUSES = new Set<RemixStatus>(["approved", "pending", "hidden"]);
/** The verdict call runs after Gemini inside one server action, so it gets a short timeout. */
const SERVICE_TIMEOUT_MS = 3000;

/**
 * Applies the AI verdict to a pending, unchecked remix. The status after it, or null when the
 * service key is missing, the input is bad, the call failed or the database did nothing.
 */
export async function applyAiVerdict(remixId: string, verdict: ModerationVerdict): Promise<RemixStatus | null> {
  if (!UUID_RE.test(remixId) || !VERDICTS.has(verdict.verdict)) return null;

  try {
    const service = createServiceClient({ timeoutMs: SERVICE_TIMEOUT_MS });
    if (!service) return null;
    const { data, error } = await service.rpc("apply_ai_verdict", {
      p_remix_id: remixId,
      p_verdict: verdict.verdict,
      p_reason: verdict.reason,
    });
    return !error && STATUSES.has(data as RemixStatus) ? (data as RemixStatus) : null;
  } catch {
    return null;
  }
}
