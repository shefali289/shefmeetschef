// The shared handler for the POST /api/cron/* routes. In order: 503 while CRON_SECRET is unset or
// short, 401 without exactly "Bearer <CRON_SECRET>", 503 without the service role, then the job.
// Every response is no-store JSON holding numbers only, never error text.
import "server-only";
import { cronSecretConfigured, cronServiceConfigured, isCronAuthorized } from "./auth";

const HEADERS = { "Cache-Control": "no-store" };

function reply(body: Record<string, number | boolean>, status: number): Response {
  return Response.json(body, { status, headers: HEADERS });
}

export async function handleCronRequest<K extends string>(
  request: Request,
  run: () => Promise<Record<K, number>>,
  counts: readonly K[],
): Promise<Response> {
  if (!cronSecretConfigured()) return reply({ ok: false }, 503);
  if (!isCronAuthorized(request.headers.get("authorization"))) return reply({ ok: false }, 401);
  if (!cronServiceConfigured()) return reply({ ok: false }, 503);
  try {
    const result = await run();
    const body: Record<string, number | boolean> = { ok: true };
    for (const key of counts) body[key] = Number.isFinite(result[key]) ? result[key] : 0;
    return reply(body, 200);
  } catch {
    // the job recorded a scrubbed error in job_runs; the caller learns only that it failed
    return reply({ ok: false }, 500);
  }
}
