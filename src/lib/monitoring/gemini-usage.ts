// Counts Gemini calls per NZ day (task 4 slice D). geminiFetch is passed as the `fetch` option to
// the Gemini modules. Each call to Gemini is recorded through record_gemini_call (service role
// only), and the one call a day that reaches 80% of GEMINI_DAILY_BUDGET logs a Sentry warning.
// Recording never fails the Gemini call and never holds it up for more than RECORD_WAIT_MS.
import "server-only";
import * as Sentry from "@sentry/nextjs";
import { createServiceClient, serviceRoleConfigured } from "@/lib/supabase/service-client";
import { geminiDailyBudget } from "./gemini-budget";

const GEMINI_HOST = "generativelanguage.googleapis.com";
const RECORD_WAIT_MS = 1500;

/** The record_gemini_call row: whether this call sent the day's alert, the NZ day and its count. */
interface GeminiCallRecord {
  alert: boolean;
  day: string;
  calls: number;
}

/** True when calls are counted (the service-role key is set), so /admin can say when they are not. */
export function geminiCountingEnabled(): boolean {
  return serviceRoleConfigured();
}

function isGeminiRequest(input: RequestInfo | URL): boolean {
  try {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return new URL(url).hostname === GEMINI_HOST;
  } catch {
    return false;
  }
}

/** Records one call; logs the day's budget warning when the database says this call reached 80%. */
async function recordCall(): Promise<void> {
  try {
    const service = createServiceClient({ timeoutMs: RECORD_WAIT_MS });
    if (!service) return;
    const budget = geminiDailyBudget();
    const { data, error } = await service.rpc("record_gemini_call", { p_budget: budget });
    // PostgREST returns the function's one row as an array.
    const row = (Array.isArray(data) ? data[0] : data) as GeminiCallRecord | null | undefined;
    if (error || row?.alert !== true) return;
    // The day and count the database used, never the request URL or the key.
    const { day, calls } = row;
    Sentry.captureMessage(`Gemini usage passed 80% of the daily budget: ${calls} of ${budget} calls on ${day} (NZ)`, {
      level: "warning",
      extra: { day, calls, budget },
    });
  } catch {
    // counting is best effort; the Gemini call goes ahead either way
  }
}

/** Resolves when `promise` settles or after `ms`, whichever comes first. Never rejects. */
function settleWithin(promise: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** A fetch for the Gemini modules that also counts calls to generativelanguage.googleapis.com. */
export const geminiFetch: typeof fetch = async (input, init) => {
  const response = fetch(input, init);
  if (!isGeminiRequest(input)) return response;
  // Wait (briefly) for the record too, so a serverless function does not stop before it is written.
  const [res] = await Promise.all([response, settleWithin(recordCall(), RECORD_WAIT_MS)]);
  return res;
};
