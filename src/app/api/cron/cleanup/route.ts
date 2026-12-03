// Daily cleanup of unused remix photos, called by .github/workflows/daily.yml after the import.
import { runDailyCleanup } from "@/lib/cron/cleanup-job";
import { handleCronRequest } from "@/lib/cron/route";

export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handleCronRequest(request, runDailyCleanup, ["removed"] as const);
}
