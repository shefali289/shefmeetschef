// Daily import, called by .github/workflows/daily.yml with Authorization: Bearer <CRON_SECRET>.
import { runDailyImport } from "@/lib/cron/import-job";
import { handleCronRequest } from "@/lib/cron/route";

export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handleCronRequest(request, runDailyImport, ["imported", "skipped", "remaining", "failed"] as const);
}
